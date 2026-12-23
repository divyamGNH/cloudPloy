import { setTimeout } from "node:timers/promises";
import { db } from "../db/db.js";
import { appError } from "../errors/appError.js";
import { getAllDeployments, getOwnedDeployment } from "../repositories/deployementsRepo.js";
import { getOwnedService } from "../repositories/serviceRepo.js";
import type { ServiceType } from "../types/db.js";
import { reconcileDeployment, staticUrl } from "./deploymentReconciliationService.js";

async function getRun(userId: string, projectId: string, deploymentId: string, kind: ServiceType) {
  const deployment = await getOwnedDeployment(db, deploymentId, userId);
  if (!deployment || deployment.project_id !== projectId || deployment.service_type !== kind) {
    throw appError("DEPLOYMENT_NOT_FOUND");
  }
  return deployment;
}

export async function getStaticDeploymentStatus(userId: string, projectId: string, deploymentId: string) {
  const deployment = await getRun(userId, projectId, deploymentId, "static_site");
  const run = await reconcileDeployment(deployment);
  return run.deployment_status === "live" ? "Success"
    : run.deployment_status === "failed" || run.deployment_status === "cancelled" ? "Failed" : "Building";
}

// Keep the legacy long-poll endpoint while deployment status is stored in PostgreSQL.
export async function waitForBackendDeployment(
  userId: string,
  projectId: string,
  deploymentId: string,
  cancelled: () => boolean = () => false,
) {
  let run = await getRun(userId, projectId, deploymentId, "web_service");
  const deadline = Date.now() + 15 * 60 * 1000;
  while (Date.now() < deadline && !cancelled()) {
    run = await reconcileDeployment(run);
    if (run.finished_at || run.deployment_status === "cancelled") {
      return {
        success: run.deployment_status === "built" || run.deployment_status === "live",
        exitCode: run.build_exit_code ?? undefined,
        reason: run.error_message ?? undefined,
      };
    }
    await setTimeout(2_000);
    const latest = await getOwnedDeployment(db, run.deployment_id, userId);
    if (!latest) throw appError("DEPLOYMENT_NOT_FOUND");
    run = latest;
  }
  if (!cancelled()) throw appError("DEPLOYMENT_TIMEOUT");
  return undefined;
}

export async function listServiceDeployments(userId: string, serviceId: string) {
  const service = await getOwnedService(db, serviceId, userId);
  if (!service) throw appError("SERVICE_NOT_FOUND");
  return getAllDeployments(db, service.service_id);
}

export async function getDeploymentDetails(userId: string, deploymentId: string) {
  const run = await getOwnedDeployment(db, deploymentId, userId);
  if (!run) throw appError("DEPLOYMENT_NOT_FOUND");
  const latest = await reconcileDeployment(run);
  return {
    ...latest,
    live_url: latest.deployment_status !== "live" ? null
      : latest.service_type === "static_site" ? staticUrl(latest) : latest.runtime_url,
  };
}
