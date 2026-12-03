import { createNewService } from "../repositories/serviceRepo.js";
import { createStaticSite, updateStaticSite } from "../repositories/staticSiteRepo.js";
import { createWebService, updateWebService } from "../repositories/webServicesRepo.js";
import { createEnvironmentVariables } from "../repositories/environmentVariablesRepo.js";
import type { DB } from "../db/query.js";
import type { Service, ServiceType } from "../types/db.js";
import type { EnvVar } from "../types/serviceTypes.js";

export type BuildConfig = {
    githubUrl: string;
    branch: string;
    rootDirectory: string;
    buildCommand: string;
    publishDirectory: string;
    startCommand: string;
    runtime: string;
};

export async function createConfiguredService(
    db: DB, projectId: string, serviceName: string, kind: ServiceType, config: BuildConfig, region: string, variables: EnvVar[],
): Promise<Service> {
    const service: Service | undefined = await createNewService(db, serviceName, kind, "active", projectId);
    if (!service) throw new Error("Could not create service");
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
