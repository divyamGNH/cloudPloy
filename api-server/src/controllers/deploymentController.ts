import { setTimeout } from "node:timers/promises";
import type { Request, Response } from "express";
import { db } from "../db/db.js";
import { getAllDeployments, getOwnedDeployment } from "../repositories/deployementsRepo.js";
import { DeploymentRequestError, getOwnedService, launchDeployment, reconcileDeployment, staticUrl } from "../services/deploymentService.js";
import type { ServiceType } from "../types/db.js";

function deploymentError(res: Response, error: unknown) {
    if (error instanceof DeploymentRequestError) return res.status(error.status).json({ error: error.message });
    console.error("Deployment request failed:", error);
    return res.status(500).json({ error: "Deployment request failed" });
}

export function startDeployment(kind: ServiceType) {
    return async (req: Request, res: Response) => {
        if (!req.auth) return res.sendStatus(401);
        if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
            return res.status(400).json({ error: "A deployment request is required" });
        }
        try {
            const ids = await launchDeployment(req.auth.userId, kind, req.body);
            return res.status(202).json(kind === "static_site" ? ids : { data: ids });
        } catch (error) {
            return deploymentError(res, error);
        }
    };
}

async function getRun(userId: string, projectId: unknown, deploymentId: unknown, kind: ServiceType) {
    if (typeof projectId !== "string" || typeof deploymentId !== "string") {
        throw new DeploymentRequestError(400, "Missing deployment identifiers");
    }
    const deployment = await getOwnedDeployment(db, deploymentId, userId);
    if (!deployment || deployment.project_id !== projectId || deployment.service_type !== kind) {
        throw new DeploymentRequestError(404, "Deployment not found");
    }
    return deployment;
}

export async function getStaticDeploymentStatus(req: Request, res: Response) {
    if (!req.auth) return res.sendStatus(401);
    try {
        const userId = req.auth.userId;
        const deployment = await getRun(userId, req.query.ProjectID, req.query.DeploymentID, "static_site");
        const run = await reconcileDeployment(deployment);
        const status = run.deployment_status === "live" ? "Success"
            : run.deployment_status === "failed" || run.deployment_status === "cancelled" ? "Failed" : "Building";
        return res.json({ status });
    } catch (error) {
        return deploymentError(res, error);
    }
}

export async function getBackendDeploymentStatus(req: Request, res: Response) {
    if (!req.auth) return res.sendStatus(401);
    try {
        const userId = req.auth.userId;
        let run = await getRun(userId, req.body?.data?.ProjectID, req.body?.data?.DeploymentID, "web_service");
        const deadline = Date.now() + 15 * 60 * 1000;
        while (Date.now() < deadline && !res.destroyed) {
            run = await reconcileDeployment(run);
            if (run.finished_at || run.deployment_status === "cancelled") {
                return res.json({ data: {
                    success: run.deployment_status === "built" || run.deployment_status === "live",
                    exitCode: run.build_exit_code ?? undefined,
                    reason: run.error_message ?? undefined,
                } });
            }
            await setTimeout(2_000);
            const latest = await getOwnedDeployment(db, run.deployment_id, userId);
            if (!latest) throw new DeploymentRequestError(404, "Deployment not found");
            run = latest;
        }
        if (!res.destroyed) return res.status(504).json({ error: "Build is still in progress. Retry the status check." });
        return;
    } catch (error) {
        if (!res.destroyed) return deploymentError(res, error);
        return;
    }
}

export async function listServiceDeployments(req: Request<{ serviceId: string }>, res: Response) {
    if (!req.auth) return res.sendStatus(401);
    try {
        const service = await getOwnedService(req.params.serviceId, req.auth.userId);
        if (!service) return res.status(404).json({ error: "Service not found" });
        return res.json(await getAllDeployments(db, service.service_id));
    } catch (error) {
        return deploymentError(res, error);
    }
}

export async function getDeploymentDetails(req: Request<{ deploymentId: string }>, res: Response) {
    if (!req.auth) return res.sendStatus(401);
    try {
        const userId = req.auth.userId;
        const run = await getOwnedDeployment(db, req.params.deploymentId, userId);
        if (!run) return res.status(404).json({ error: "Deployment not found" });
        const latest = await reconcileDeployment(run);
        return res.json({
            ...latest,
            live_url: latest.deployment_status !== "live" ? null
                : latest.service_type === "static_site" ? staticUrl(latest) : latest.runtime_url,
        });
    } catch (error) {
        return deploymentError(res, error);
    }
}
