import type { Request, Response } from "express";
import { createQuickDeployment } from "../services/deploymentService.js";
import * as deploymentQueryService from "../services/deploymentQueryService.js";
import type { ServiceType } from "../types/db.js";
import { parseQuickDeployment } from "../validation/requestValidation.js";
import { requireString, requireUserId } from "./controllerUtils.js";

export function startDeployment(kind: ServiceType) {
  return async (req: Request, res: Response) => {
    const input = parseQuickDeployment(kind, req.body);
    const ids = await createQuickDeployment({ userId: requireUserId(req), kind, ...input });
    return res.status(202).json(kind === "static_site" ? ids : { data: ids });
  };
}

export async function getStaticDeploymentStatus(req: Request, res: Response) {
  const status = await deploymentQueryService.getStaticDeploymentStatus(
    requireUserId(req),
    requireString(req.query.ProjectID),
    requireString(req.query.DeploymentID),
  );
  return res.json({ status });
}

export async function getBackendDeploymentStatus(req: Request, res: Response) {
  const data = req.body?.data;
  const result = await deploymentQueryService.waitForBackendDeployment(
    requireUserId(req),
    requireString(data?.ProjectID),
    requireString(data?.DeploymentID),
    () => res.destroyed,
  );
  if (res.destroyed || !result) return;
  return res.json({ data: result });
}

export async function listServiceDeployments(req: Request<{ serviceId: string }>, res: Response) {
  const deployments = await deploymentQueryService.listServiceDeployments(requireUserId(req), req.params.serviceId);
  return res.json(deployments);
}

export async function getDeploymentDetails(req: Request<{ deploymentId: string }>, res: Response) {
  const deployment = await deploymentQueryService.getDeploymentDetails(requireUserId(req), req.params.deploymentId);
  return res.json(deployment);
}
