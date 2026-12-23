import { createHmac, timingSafeEqual } from "node:crypto";
import { cfg } from "../config/config.js";
import { db } from "../db/db.js";
import { appError } from "../errors/appError.js";
import {
  createGithubPushDelivery,
  getGithubHookEnabled,
  getGithubPushTarget,
  setGithubHookEnabled,
} from "../repositories/githubPushRepo.js";
import { requireOwnedService } from "./serviceService.js";

function webhookSecret(serviceId: string) {
  const secret = cfg.github.webhookSecret;
  return secret ? createHmac("sha256", secret).update(`cloudploy-webhook:${serviceId}`).digest("hex") : null;
}

export async function getGithubHookSettings(userId: string, projectId: string, serviceId: string) {
  await requireOwnedService(userId, serviceId, projectId);
  const secret = webhookSecret(serviceId);
  const origin = cfg.github.webhookOrigin;
  const configured = Boolean(secret && origin);
  return {
    configured,
    enabled: await getGithubHookEnabled(db, serviceId),
    url: configured ? `${origin?.replace(/\/$/, "")}/webhooks/github/${serviceId}` : null,
    secret: configured ? secret : null,
  };
}

export async function updateGithubHookSettings(userId: string, projectId: string, serviceId: string, enabled: boolean) {
  await requireOwnedService(userId, serviceId, projectId);
  if (!webhookSecret(serviceId) || !cfg.github.webhookOrigin) throw appError("WEBHOOK_UNAVAILABLE");
  await setGithubHookEnabled(db, serviceId, enabled);
  return getGithubHookSettings(userId, projectId, serviceId);
}

// Verify the GitHub request before adding its commit to the delivery queue.
export async function receiveGithubPush(input: {
  serviceId: string;
  deliveryId: string;
  signature: string;
  event: string | undefined;
  body: Buffer;
}) {
  const secret = webhookSecret(input.serviceId);
  if (!secret || !cfg.github.webhookOrigin) throw appError("WEBHOOK_UNAVAILABLE");
  const expected = createHmac("sha256", secret).update(input.body).digest();
  if (!timingSafeEqual(expected, Buffer.from(input.signature.slice(7), "hex"))) throw appError("WEBHOOK_UNAUTHORIZED");
  if (input.event !== "push") return false;

  let parsed: unknown;
  try {
    parsed = JSON.parse(input.body.toString("utf8"));
  } catch (error) {
    throw appError("INVALID_REQUEST", error);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw appError("INVALID_REQUEST");
  const push = parsed as {
    deleted?: unknown;
    after?: unknown;
    ref?: unknown;
    repository?: { default_branch?: unknown; html_url?: unknown };
  };
  if (!push || push.deleted || typeof push.after !== "string" || !/^(?!0{40}$)[a-f0-9]{40}$/.test(push.after)) return false;
  const service = await getGithubPushTarget(db, input.serviceId);
  const branch = service?.branch === "HEAD" ? push.repository?.default_branch : service?.branch;
  const normalize = (url: string) => url.trim().replace(/\/$/, "").replace(/\.git$/i, "").toLowerCase();
  if (!service?.repository || typeof branch !== "string" || push.ref !== `refs/heads/${branch}` ||
      typeof push.repository?.html_url !== "string" || normalize(service.repository) !== normalize(push.repository.html_url)) {
    return false;
  }
  await createGithubPushDelivery(db, input.serviceId, input.deliveryId, push.after);
  return true;
}
