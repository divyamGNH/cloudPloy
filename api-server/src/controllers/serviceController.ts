import type { Request, Response } from "express";
import { createServiceAndDeploy, DeploymentRequestError, getOwnedService, launchDeployment, saveServiceBuildSettings, stopWebRelease } from "../services/deploymentService.js";
import type { ServiceType } from "../types/db.js";
import { db } from "../db/db.js";
import { getProjectFromProjectId } from "../repositories/projectRepo.js";
import { getProjectServiceSummaries } from "../repositories/serviceRepo.js";
import { getAllDeployments, getRecentProjectDeployments } from "../repositories/deployementsRepo.js";
import { getEnvironmentVariables } from "../repositories/environmentVariablesRepo.js";

export async function moveProjectService(req: Request<{ projectId: string; serviceId: string }>, res: Response) {
	const userId = req.auth?.userId;
	if (!userId) return res.sendStatus(401);
	const { projectId, serviceId } = req.params;
	const target = req.body?.projectId;
	if (typeof target !== "string" || !target || target === projectId) {
		return res.status(400).json({ error: "Choose a different project." });
	}

	const client = await db.connect();
	try {
		await client.query("BEGIN");
		const owned = await client.query(`
			SELECT s.service_id FROM services s JOIN projects p USING (project_id)
			WHERE s.service_id = $1 AND s.project_id = $2 AND p.user_id = $3
			FOR UPDATE OF s
		`, [serviceId, projectId, userId]);
		const destination = await client.query(`
			SELECT project_id FROM projects WHERE project_id = $1 AND user_id = $2 FOR KEY SHARE
		`, [target, userId]);
		if (!owned.rowCount || !destination.rowCount) {
			await client.query("ROLLBACK");
			return res.status(404).json({ error: "Service or destination project not found." });
		}
		const active = await client.query(`
			SELECT 1 FROM deployments
			WHERE service_id = $1 AND deployment_status IN ('queued', 'building', 'deploying')
			LIMIT 1
		`, [serviceId]);
		if (active.rowCount) {
			await client.query("ROLLBACK");
			return res.status(409).json({ error: "Wait for this deployment to finish before moving the service." });
		}
		await client.query("UPDATE services SET project_id = $1, updated_at = NOW() WHERE service_id = $2", [target, serviceId]);
		await client.query("COMMIT");
		return res.json({ projectId: target, serviceId });
	} catch (error) {
		await client.query("ROLLBACK");
		if (typeof error === "object" && error && "code" in error && error.code === "23505") {
			return res.status(409).json({ error: "A service with this name already exists in that project." });
		}
		throw error;
	} finally {
		client.release();
	}
}

async function ownsProject(req: Request, res: Response, projectId: string) {
	const userId = req.auth?.userId;
	if (userId && await getProjectFromProjectId(db, projectId, userId)) return true;
	res.status(404).json({ message: "Project not found" });
	return false;
}

export async function getProjectServices(req: Request<{ projectId: string }>, res: Response) {
	if (!await ownsProject(req, res, req.params.projectId)) return;
	res.json(await getProjectServiceSummaries(db, req.params.projectId, req.auth!.userId));
}

export async function getProjectActivity(req: Request<{ projectId: string }>, res: Response) {
	if (!await ownsProject(req, res, req.params.projectId)) return;
	res.json(await getRecentProjectDeployments(db, req.params.projectId, req.auth!.userId));
}

export async function getProjectService(req: Request<{ projectId: string; serviceId: string }>, res: Response) {
	if (!req.auth) return res.sendStatus(401);
	const { projectId, serviceId } = req.params;
	const [service] = await getProjectServiceSummaries(db, projectId, req.auth.userId, serviceId);
	if (!service) return res.status(404).json({ error: "Service not found" });
	return res.json({ service, deployments: await getAllDeployments(db, serviceId) });
}

function serviceError(res: Response, error: unknown) {
	if (error instanceof DeploymentRequestError) return res.status(error.status).json({ error: error.message });
	if (typeof error === "object" && error && "code" in error && error.code === "23505") {
		return res.status(409).json({ error: "A service with this name already exists in this project." });
	}
	console.error("Service operation failed:", error);
	return res.status(500).json({ error: "Service operation failed." });
}

export function createAndDeploy(kind: ServiceType) {
	return async (req: Request, res: Response) => {
		if (!req.auth) return res.sendStatus(401);
		try {
			return res.status(201).json(await createServiceAndDeploy(req.auth.userId, kind, req.body));
		} catch (error) {
			return serviceError(res, error);
		}
	};
}

export async function deployProjectService(req: Request<{ projectId: string; serviceId: string }>, res: Response) {
	if (!req.auth) return res.sendStatus(401);
	const { projectId, serviceId } = req.params;
	try {
		const service = await getOwnedService(serviceId, req.auth.userId);
		if (!service || service.project_id !== projectId) return res.status(404).json({ error: "Service not found." });
		return res.status(202).json(await launchDeployment(req.auth.userId, service.type, { serviceId }, projectId));
	} catch (error) {
		return serviceError(res, error);
	}
}

export async function updateProjectServiceSettings(req: Request<{ projectId: string; serviceId: string }>, res: Response) {
	if (!req.auth) return res.sendStatus(401);
	try {
		await saveServiceBuildSettings(req.auth.userId, req.params.projectId, req.params.serviceId, req.body);
		return res.json({ saved: true });
	} catch (error) {
		return serviceError(res, error);
	}
}

export async function getProjectServiceBuildVariables(req: Request<{ projectId: string; serviceId: string }>, res: Response) {
	if (!req.auth) return res.sendStatus(401);
	const service = await getOwnedService(req.params.serviceId, req.auth.userId);
	if (!service || service.project_id !== req.params.projectId) return res.status(404).json({ error: "Service not found." });
	const variables = await getEnvironmentVariables(db, service.service_id);
	res.set("Cache-Control", "no-store");
	return res.json(variables.map(({ env_key, env_val }) => ({ key: env_key, value: env_val })));
}

export async function stopProjectWebService(req: Request<{ projectId: string; serviceId: string }>, res: Response) {
	if (!req.auth) return res.sendStatus(401);
	try {
		await stopWebRelease(req.auth.userId, req.params.projectId, req.params.serviceId);
		return res.status(202).json({ stopping: true });
	} catch (error) {
		return serviceError(res, error);
	}
}
