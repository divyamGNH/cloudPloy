import type { Request, Response } from "express";
import * as serviceService from "../services/serviceService.js";
import type { CreateStaticSiteRequest, CreateWebServiceRequest } from "../types/serviceTypes.js";
import { db } from "../db/db.js";
import { getProjectFromProjectId } from "../repositories/projectRepo.js";
import { getAllServices } from "../repositories/serviceRepo.js";

async function ownsProject(req: Request, res: Response, projectId: string) {
	const userId = req.auth?.userId;
	if (userId && await getProjectFromProjectId(db, projectId, userId)) return true;
	res.status(404).json({ message: "Project not found" });
	return false;
}

export async function getProjectServices(req: Request<{ projectId: string }>, res: Response) {
	if (!await ownsProject(req, res, req.params.projectId)) return;
	res.json(await getAllServices(db, req.params.projectId));
}

export async function createNewWebService(req: Request, res: Response) {
	try {
		const body = req.body as CreateWebServiceRequest;
		if (!await ownsProject(req, res, body.service?.projectId)) return;
		const service = await serviceService.createNewWebService(body);
		res.status(201).json(service);
	} catch (error) {
		console.error("createNewWebService:", error);
		res.status(500).json({ message: "Internal server error" });
	}
}

export async function createNewStaticSite(req: Request, res: Response) {
	try {
		const body = req.body as CreateStaticSiteRequest;
		if (!await ownsProject(req, res, body.service?.projectId)) return;
		const service = await serviceService.createStaticSite(body);

		res.status(201).json(service);
	} catch (error) {
		console.error("createNewStaticSite:", error);
		res.status(500).json({ message: "Internal server error" });
	}
}
