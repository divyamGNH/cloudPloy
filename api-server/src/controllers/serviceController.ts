import type { Request, Response } from "express";
import { appError } from "../errors/appError.js";
import {
  createServiceAndDeploy,
  deployExistingService,
  saveServiceBuildSettings,
  stopWebRelease,
} from "../services/deploymentService.js";
import * as serviceService from "../services/serviceService.js";
import type { ServiceType } from "../types/db.js";
import { parseBuildSettings, parseCreateServiceDeployment, record, string } from "../validation/requestValidation.js";
import { requireUserId } from "./controllerUtils.js";

export async function moveProjectService(req: Request<{ projectId: string; serviceId: string }>, res: Response) {
  const userId = requireUserId(req);
  const input = record(req.body);
  const targetProjectId = string(input.projectId);
  if (!targetProjectId || targetProjectId === req.params.projectId) throw appError("INVALID_REQUEST");
  const result = await serviceService.moveProjectService({
    userId,
    projectId: req.params.projectId,
    serviceId: req.params.serviceId,
    targetProjectId,
  });
  return res.json(result);
}

export async function getProjectServices(req: Request<{ projectId: string }>, res: Response) {
  const services = await serviceService.getProjectServices(requireUserId(req), req.params.projectId);
  return res.json(services);
}

export async function getProjectActivity(req: Request<{ projectId: string }>, res: Response) {
  const activity = await serviceService.getProjectActivity(requireUserId(req), req.params.projectId);
  return res.json(activity);
}

export async function getProjectService(req: Request<{ projectId: string; serviceId: string }>, res: Response) {
  const result = await serviceService.getProjectService(requireUserId(req), req.params.projectId, req.params.serviceId);
  return res.json(result);
}

export function createAndDeploy(kind: ServiceType) {
  return async (req: Request, res: Response) => {
    const input = parseCreateServiceDeployment(kind, req.body);
    const result = await createServiceAndDeploy({ userId: requireUserId(req), kind, ...input });
    return res.status(201).json(result);
  };
}

export async function deployProjectService(req: Request<{ projectId: string; serviceId: string }>, res: Response) {
  const result = await deployExistingService({
    userId: requireUserId(req),
    projectId: req.params.projectId,
    serviceId: req.params.serviceId,
  });
  return res.status(202).json(result);
}

export async function updateProjectServiceSettings(req: Request<{ projectId: string; serviceId: string }>, res: Response) {
  const userId = requireUserId(req);
  const kind = await serviceService.getProjectServiceType(userId, req.params.projectId, req.params.serviceId);
  const input = parseBuildSettings(kind, req.body);
  await saveServiceBuildSettings({
    userId,
    projectId: req.params.projectId,
    serviceId: req.params.serviceId,
    config: input.config,
    ...(input.variables === undefined ? {} : { variables: input.variables }),
  });
  return res.json({ saved: true });
}

export async function getProjectServiceBuildVariables(req: Request<{ projectId: string; serviceId: string }>, res: Response) {
  const variables = await serviceService.getProjectServiceBuildVariables(
    requireUserId(req), req.params.projectId, req.params.serviceId,
  );
  res.set("Cache-Control", "no-store");
  return res.json(variables);
}

export async function stopProjectWebService(req: Request<{ projectId: string; serviceId: string }>, res: Response) {
  await stopWebRelease({
    userId: requireUserId(req),
    projectId: req.params.projectId,
    serviceId: req.params.serviceId,
  });
  return res.status(202).json({ stopping: true });
}
