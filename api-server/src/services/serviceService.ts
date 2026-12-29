import { db } from "../db/db.js";
import { withTransaction } from "@cloudploy/deployment-core/query";
import { appError } from "../errors/appError.js";
import { getAllDeployments, getRecentProjectDeployments, hasActiveDeployment } from "@cloudploy/deployment-core/deployementsRepo";
import { createStaticSite, updateStaticSite } from "@cloudploy/deployment-core/staticSiteRepo";
import { createWebService, updateWebService } from "@cloudploy/deployment-core/webServicesRepo";
import { createEnvironmentVariables, getEnvironmentVariables } from "@cloudploy/deployment-core/environmentVariablesRepo";
import { getProjectFromProjectId, lockOwnedProject } from "../repositories/projectRepo.js";
import {
    createNewService,
    getOwnedService,
    getProjectServiceSummaries,
    lockOwnedService,
    moveServiceToProject,
} from "../repositories/serviceRepo.js";
import type { DB } from "@cloudploy/deployment-core/query";
import type { Service, ServiceType } from "../types/db.js";
import type { BuildConfig, EnvVar } from "../types/serviceTypes.js";

export async function createConfiguredService(
    db: DB, projectId: string, serviceName: string, kind: ServiceType, config: BuildConfig, region: string, variables: EnvVar[],
): Promise<Service> {
    const service: Service | undefined = await createNewService(db, serviceName, kind, "active", projectId);
    if (!service) throw appError("INTERNAL_ERROR");
    if (kind === "static_site") {
        await createStaticSite(db, service.service_id, config.githubUrl, config.branch, config.rootDirectory || null,
            config.buildCommand, config.publishDirectory);
    } else {
        await createWebService(db, service.service_id, config.githubUrl, config.runtime, config.branch, region,
            config.rootDirectory || null, config.buildCommand, config.startCommand, "starter");
    }
    if (variables.length) await createEnvironmentVariables(db, service.service_id, variables);
    return service;
}

export async function updateBuildSettings(db: DB, service: Service, config: BuildConfig, region: string) {
    if (service.type === "static_site") {
        return updateStaticSite(db, service.service_id, config.githubUrl, config.branch, config.rootDirectory || null,
            config.buildCommand, config.publishDirectory);
    }
    return updateWebService(db, service.service_id, config.githubUrl, config.runtime, config.branch, region,
        config.rootDirectory || null, config.buildCommand, config.startCommand);
}

export async function moveProjectService(command: {
    userId: string;
    projectId: string;
    serviceId: string;
    targetProjectId: string;
}) {
    const { userId, projectId, serviceId, targetProjectId } = command;
    try {
        return await withTransaction(db, async (client) => {
            const service = await lockOwnedService(client, serviceId, userId);
            const target = await lockOwnedProject(client, targetProjectId, userId, "key_share");
            if (!service || service.project_id !== projectId || !target) throw appError("SERVICE_NOT_FOUND");
            if (await hasActiveDeployment(client, serviceId)) throw appError("SERVICE_BUSY");
            await moveServiceToProject(client, serviceId, targetProjectId);
            return { projectId: targetProjectId, serviceId };
        });
    } catch (error) {
        if (typeof error === "object" && error && "code" in error && error.code === "23505") {
            throw appError("RESOURCE_CONFLICT", error);
        }
        throw error;
    }
}

async function requireOwnedProject(userId: string, projectId: string) {
    const project = await getProjectFromProjectId(db, projectId, userId);
    if (!project) throw appError("PROJECT_NOT_FOUND");
    return project;
}

export async function requireOwnedService(userId: string, serviceId: string, projectId?: string) {
    const service = await getOwnedService(db, serviceId, userId);
    if (!service || (projectId && service.project_id !== projectId)) throw appError("SERVICE_NOT_FOUND");
    return service;
}

export async function getProjectServices(userId: string, projectId: string) {
    await requireOwnedProject(userId, projectId);
    return getProjectServiceSummaries(db, projectId, userId);
}

export async function getProjectActivity(userId: string, projectId: string) {
    await requireOwnedProject(userId, projectId);
    return getRecentProjectDeployments(db, projectId, userId);
}

export async function getProjectService(userId: string, projectId: string, serviceId: string) {
    const [service] = await getProjectServiceSummaries(db, projectId, userId, serviceId);
    if (!service) throw appError("SERVICE_NOT_FOUND");
    return { service, deployments: await getAllDeployments(db, serviceId) };
}

export async function getProjectServiceBuildVariables(userId: string, projectId: string, serviceId: string) {
    const service = await requireOwnedService(userId, serviceId, projectId);
    const variables = await getEnvironmentVariables(db, service.service_id);
    return variables.map(({ env_key, env_val }) => ({ key: env_key, value: env_val }));
}

export async function getProjectServiceType(userId: string, projectId: string, serviceId: string) {
    const service = await requireOwnedService(userId, serviceId, projectId);
    return service.type;
}
