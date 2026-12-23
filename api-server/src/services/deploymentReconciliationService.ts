import { DescribeTasksCommand } from "@aws-sdk/client-ecs";
import { cfg } from "../config/config.js";
import { createECSClient } from "../config/ecsClient.js";
import { db } from "../db/db.js";
import { withTransaction } from "../db/query.js";
import { appError } from "../errors/appError.js";
import { builderRegion, staticBuilderContainer } from "../infrastructure/ecs/builderTask.js";
import { createOrUpdateCurrentDeployment, hasNewerCurrentDeployment } from "../repositories/currentDeployemntRepo.js";
import * as runs from "../repositories/deployementsRepo.js";
import { lockService, updateDeploymentUrl } from "../repositories/serviceRepo.js";
import type { Deployment } from "../types/db.js";
import { advanceWebRuntime } from "./webRuntime.js";

export function staticUrl(deployment: runs.OwnedDeployment) {
  const template = cfg.staticBuilder.deploymentUrlTemplate ?? "http://{project}.{deployment}.localhost:8000";
  const publishedProject = deployment.s3_artifact_uri?.match(/\/outputs\/Project:([^/]+)\/Deployment:/)?.[1];
  return template.replaceAll("{project}", publishedProject ?? deployment.project_id)
    .replaceAll("{deployment}", deployment.deployment_id);
}

// Promote a static deployment only when a newer release is not already live.
async function publishStatic(deployment: runs.OwnedDeployment) {
  await withTransaction(db, async (client) => {
    await lockService(client, deployment.service_id);
    const finished = await runs.finishDeploymentBuild(client, deployment.deployment_id, "live", deployment.s3_artifact_uri, 0, null);
    if (finished && !await hasNewerCurrentDeployment(client, deployment.service_id, deployment.deployment_id)) {
      await createOrUpdateCurrentDeployment(client, deployment.service_id, deployment.deployment_id);
      await updateDeploymentUrl(client, deployment.service_id, staticUrl(deployment));
    }
  });
}

async function readLatest(deployment: runs.OwnedDeployment) {
  const saved: Deployment | undefined = await runs.getDeployment(db, deployment.deployment_id);
  return saved ? { ...deployment, ...saved } : deployment;
}

async function verifyStatic(deployment: runs.OwnedDeployment) {
  if (!cfg.staticBuilder.deploymentUrlTemplate) return true;
  try {
    const response = await fetch(staticUrl(deployment), { redirect: "manual", signal: AbortSignal.timeout(5_000) });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

async function reconcileStaticPublication(deployment: runs.OwnedDeployment) {
  if (await verifyStatic(deployment)) {
    await publishStatic(deployment);
  } else if (Date.now() - deployment.updated_at.getTime() > 10 * 60 * 1000) {
    await runs.finishDeploymentBuild(db, deployment.deployment_id, "failed", null, 0, "The uploaded site did not pass its URL check");
  }
  return readLatest(deployment);
}

// Advance one deployment from its persisted state using the latest ECS state.
export async function reconcileDeployment(deployment: runs.OwnedDeployment) {
  if (deployment.deployment_status === "queued" && Date.now() - deployment.created_at.getTime() > 5 * 60 * 1000) {
    await runs.expireUnconfirmedDeployment(db, deployment.deployment_id);
    return readLatest(deployment);
  }
  if (deployment.service_type === "static_site" && deployment.deployment_status === "deploying" && deployment.s3_artifact_uri) {
    return reconcileStaticPublication(deployment);
  }
  if (deployment.service_type === "web_service" && deployment.deployment_status === "deploying") {
    return advanceWebRuntime(deployment);
  }
  if (deployment.deployment_status !== "building" || !deployment.ecs_task_arn || !deployment.ecs_cluster_arn) return deployment;

  const region = deployment.ecs_cluster_arn.split(":")[3] || builderRegion(deployment.service_type);
  const result = await createECSClient(region).send(new DescribeTasksCommand({
    cluster: deployment.ecs_cluster_arn,
    tasks: [deployment.ecs_task_arn],
  }));
  const task = result.tasks?.[0];
  if (result.failures?.length && !task) throw appError("DEPLOYMENT_STATUS_UNAVAILABLE");
  if (task?.lastStatus !== "STOPPED") return deployment;

  const staticSite = deployment.service_type === "static_site";
  const container = task.containers?.find((item) => item.name === (staticSite ? staticBuilderContainer : "backend-builder"));
  const exitCode = container?.exitCode ?? null;
  if (exitCode !== 0) {
    await runs.finishDeploymentBuild(db, deployment.deployment_id, "failed", null, exitCode,
      container?.reason || task.stoppedReason || "Builder exited unsuccessfully");
  } else if (staticSite) {
    const prefix = `s3://${cfg.staticBuilder.bucket}/outputs/Project:${deployment.project_id}/Deployment:${deployment.deployment_id}/`;
    const uploaded = await runs.markStaticArtifactUploaded(db, deployment.deployment_id, prefix);
    if (uploaded) return reconcileStaticPublication({ ...deployment, ...uploaded });
  } else {
    const uri = `${cfg.webBuilder.imageRepository}:${deployment.project_id}-${deployment.deployment_id}`;
    await runs.markImageReadyForDeployment(db, deployment.deployment_id, uri);
  }
  return readLatest(deployment);
}
