import type { Request, Response } from "express";
import { appError } from "../errors/appError.js";
import * as githubPushService from "../services/githubPushService.js";
import { record } from "../validation/requestValidation.js";
import { requireUserId } from "./controllerUtils.js";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function githubHookSettings(req: Request<{ projectId: string; serviceId: string }>, res: Response) {
  const userId = requireUserId(req);
  const { projectId, serviceId } = req.params;
  const settings = req.method === "PUT"
    ? await githubPushService.updateGithubHookSettings(userId, projectId, serviceId, enabledValue(req.body))
    : await githubPushService.getGithubHookSettings(userId, projectId, serviceId);
  res.set("Cache-Control", "no-store");
  return res.json(settings);
}

function enabledValue(body: unknown) {
  const input = record(body);
  if (typeof input.enabled !== "boolean") throw appError("INVALID_REQUEST");
  return input.enabled;
}

export async function githubPush(req: Request<{ serviceId: string }>, res: Response) {
  const deliveryId = req.get("X-GitHub-Delivery");
  const signature = req.get("X-Hub-Signature-256");
  if (!uuid.test(req.params.serviceId) || !deliveryId || !uuid.test(deliveryId) ||
      !signature || !/^sha256=[0-9a-f]{64}$/.test(signature) || !Buffer.isBuffer(req.body)) {
    throw appError("INVALID_REQUEST");
  }
  const accepted = await githubPushService.receiveGithubPush({
    serviceId: req.params.serviceId,
    deliveryId,
    signature,
    event: req.get("X-GitHub-Event"),
    body: req.body,
  });
  return res.sendStatus(accepted ? 202 : 204);
}
