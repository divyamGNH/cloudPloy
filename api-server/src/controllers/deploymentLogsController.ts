import type { Request, Response } from "express";
import * as deploymentLogsService from "../services/deploymentLogsService.js";
import { requireUserId } from "./controllerUtils.js";

export async function getDeploymentLogs(req: Request<{ deploymentId: string }>, res: Response) {
  const phase = req.query.phase === "runtime" ? "runtime" : "build";
  const cursor = typeof req.query.cursor === "string" && req.query.cursor.length <= 4096
    ? req.query.cursor : undefined;
  const logs = await deploymentLogsService.getDeploymentLogs(
    requireUserId(req),
    req.params.deploymentId,
    phase,
    cursor,
  );
  return res.json(logs);
}
