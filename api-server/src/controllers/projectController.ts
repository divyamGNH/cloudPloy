import type { Request, Response } from "express";
import * as projectService from "../services/projectServices.js";
import { record, string } from "../validation/requestValidation.js";
import { requireString, requireUserId } from "./controllerUtils.js";
import { appError } from "../errors/appError.js";

export async function createProject(req: Request, res: Response) {
  const input = record(req.body);
  const projectName = string(input.projectName);
  if (!projectName) throw appError("INVALID_REQUEST");
  const project = await projectService.createProject(requireUserId(req), projectName);
  return res.status(201).json(project);
}

export async function getAllProjects(req: Request, res: Response) {
  const projects = await projectService.getAllProjects(requireUserId(req));
  return res.json(projects);
}

export async function getProject(req: Request<{ projectId: string }>, res: Response) {
  const project = await projectService.getProject(requireString(req.params.projectId), requireUserId(req));
  return res.json(project);
}

export async function deleteProject(req: Request<{ projectId: string }>, res: Response) {
  const project = await projectService.deleteProject(requireString(req.params.projectId), requireUserId(req));
  return res.json(project);
}
