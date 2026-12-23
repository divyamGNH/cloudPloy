import { createHash } from "node:crypto";
import { db } from "../db/db.js";
import { withTransaction } from "../db/query.js";
import { appError } from "../errors/appError.js";
import { builderLogLocation, builderRegion, ensureBuilderAvailable, startBuilderTask } from "../infrastructure/ecs/builderTask.js";
import { resolveCommit } from "../infrastructure/git/githubRepository.js";
import { createProject, getProjectByName, getProjectFromProjectId, lockOwnedProject, lockQuickDeploymentScope } from "../repositories/projectRepo.js";
import { getServiceByProjectAndName, lockOwnedService, updateDeploymentUrl } from "../repositories/serviceRepo.js";
import { getStaticSite } from "../repositories/staticSiteRepo.js";
import { getWebService } from "../repositories/webServicesRepo.js";
import { createEnvironmentVariables, deleteAllEnvironmentVariables, getEnvironmentVariables } from "../repositories/environmentVariablesRepo.js";
import { createConfiguredService, requireOwnedService, updateBuildSettings } from "./serviceService.js";
import type { PoolClient } from "pg";
import type {
    BuildConfig,
    CreateServiceDeploymentCommand,
    EnvVar,
    ExistingServiceDeploymentCommand,
    GithubDeploymentCommand,
    QuickDeploymentCommand,
    SaveBuildSettingsCommand,
} from "../types/serviceTypes.js";
import { removeCurrentDeployment } from "../repositories/currentDeployemntRepo.js";
import { isGithubHookEnabled } from "../repositories/githubPushRepo.js";
import * as runs from "../repositories/deployementsRepo.js";
import type { Deployment, Service, ServiceType } from "../types/db.js";

async function savedConfig(service: Service): Promise<BuildConfig> {
    if (service.type === "static_site") {
        const site = await getStaticSite(db, service.service_id);
        if (!site) throw appError("BUILD_SETTINGS_MISSING");
        return {
            githubUrl: site.github_url, branch: site.branch, rootDirectory: site.root_directory ?? "",
            buildCommand: site.build_command, publishDirectory: site.publish_directory,
            startCommand: "", runtime: "",
        };
    }
    const web = await getWebService(db, service.service_id);
    if (!web) throw appError("BUILD_SETTINGS_MISSING");
    return {
        githubUrl: web.github_url, branch: web.branch, rootDirectory: web.root_directory ?? "",
        buildCommand: web.build_command, publishDirectory: "",
        startCommand: web.start_command, runtime: web.language,
    };
}
async function quickService(client: PoolClient, userId: string, kind: ServiceType, config: BuildConfig, variables: EnvVar[]): Promise<Service> {
    await lockQuickDeploymentScope(client, userId);
    const projectName = "Quick deployments";
    const project = await getProjectByName(client, userId, projectName) ?? await createProject(client, userId, projectName);
    if (!project) throw appError("INTERNAL_ERROR");

    // Keep the name of existing quick services for the original defaults.
    const { publishDirectory, ...original } = config;
    const { githubUrl, branch, rootDirectory, buildCommand, startCommand, runtime } = original;
    const identity = {
        githubUrl, branch, rootDirectory, buildCommand, startCommand, runtime,
        ...(publishDirectory && publishDirectory !== "dist" ? { publishDirectory } : {}),
        ...(variables.length ? { variables } : {})
    };
    const digest = createHash("sha256").update(JSON.stringify([kind, identity])).digest("hex").slice(0, 12);
    const serviceName = `${config.githubUrl.split("/").at(-1)} (${kind === "static_site" ? "static" : "web"}, ${digest})`;
    const existing = await getServiceByProjectAndName(client, project.project_id, serviceName);
    return existing ?? createConfiguredService(client, project.project_id, serviceName, kind, config, builderRegion(kind), variables);
}

async function queueDeployment(client: PoolClient, service: Service, commitSha: string) {
    if (service.service_status !== "active") throw appError("SERVICE_INACTIVE");
    await ensureServiceIdle(client, service.service_id);
    const run: Deployment | undefined = await runs.createNewDeployment(client, service.service_id, null, commitSha, "queued");
    if (!run) throw appError("INTERNAL_ERROR");
    return { service, run };
}

async function ensureServiceIdle(client: PoolClient, serviceId: string) {
    if (await runs.hasActiveDeployment(client, serviceId)) {
        throw appError("SERVICE_BUSY");
    }
}

async function submitQueuedDeployment(
    { service, run }: { service: Service; run: Deployment }, config: BuildConfig, variables: EnvVar[],
) {
    const ids = { ProjectID: service.project_id, DeploymentID: run.deployment_id, ServiceID: service.service_id };
    let taskArn: string;
    let clusterArn: string;
    try {
        const response = await startBuilderTask(service, run.deployment_id, config, run.commit_sha, variables);
        const task = response.tasks?.[0];
        if (!task?.taskArn || !task.clusterArn) throw new Error(response.failures?.[0]?.reason || "ECS returned no builder task");
        taskArn = task.taskArn;
        clusterArn = task.clusterArn;
    } catch (error) {
        console.error(`Could not start deployment ${run.deployment_id}:`, error);
        await runs.finishDeploymentBuild(db, run.deployment_id, "failed", null, null,
            "ECS could not start the builder.");
        return ids;
    }

    const { group, stream } = builderLogLocation(service, taskArn);
    await runs.saveDeploymentEcsTask(db, run.deployment_id, taskArn, clusterArn, group, group ? stream : undefined);
    return ids;
}

export async function createServiceAndDeploy(command: CreateServiceDeploymentCommand) {
    const { userId, kind, projectId, serviceName, config, variables } = command;
    if (!await getProjectFromProjectId(db, projectId, userId)) throw appError("PROJECT_NOT_FOUND");
    ensureBuilderAvailable(kind);
    const commitSha = await resolveCommit(config);
    const queued = await withTransaction(db, async (client) => {
        const project = await lockOwnedProject(client, projectId, userId, "key_share");
        if (!project) throw appError("PROJECT_NOT_FOUND");
        const service = await createConfiguredService(client, projectId, serviceName, kind, config, builderRegion(kind), variables);
        return queueDeployment(client, service, commitSha);
    });
    const ids = await submitQueuedDeployment(queued, config, variables);
    return { ...queued.service, ...ids };
}

async function requireLockedOwnedService(client: PoolClient, userId: string, serviceId: string) {
    const service = await lockOwnedService(client, serviceId, userId);
    if (!service) throw appError("SERVICE_NOT_FOUND");
    return service;
}

export async function saveServiceBuildSettings(command: SaveBuildSettingsCommand) {
    const { userId, projectId, serviceId, config, variables } = command;
    const service = await requireOwnedService(userId, serviceId, projectId);
    await resolveCommit(config);
    await withTransaction(db, async (client) => {
        const row = await requireLockedOwnedService(client, userId, serviceId);
        if (row.project_id !== projectId) throw appError("SERVICE_NOT_FOUND");
        await ensureServiceIdle(client, serviceId);
        const updated = await updateBuildSettings(client, row, config, builderRegion(row.type));
        if (!updated) throw appError("BUILD_SETTINGS_MISSING");
        if (variables) {
            await deleteAllEnvironmentVariables(client, row.service_id);
            if (variables.length) await createEnvironmentVariables(client, row.service_id, variables);
        }
    });
}

async function launchDeployment(
    userId: string,
    kind: ServiceType,
    config: BuildConfig,
    variables: EnvVar[],
    savedService?: Service,
    projectId?: string,
    expectedCommit?: string,
) {
    ensureBuilderAvailable(kind);
    const commitSha = await resolveCommit(config);
    if (expectedCommit && expectedCommit !== commitSha) {
        throw appError("COMMIT_CHANGED");
    }
    const queued = await withTransaction(db, async (client) => {
        const requested = savedService ?? await quickService(client, userId, kind, config, variables);
        const service = await requireLockedOwnedService(client, userId, requested.service_id);
        if (projectId && service.project_id !== projectId) throw appError("SERVICE_NOT_FOUND");
        if (expectedCommit) {
            if (!await isGithubHookEnabled(client, service.service_id)) {
                throw appError("GITHUB_DEPLOY_DISABLED");
            }
            if (await runs.hasDeploymentForCommit(client, service.service_id, commitSha)) {
                throw appError("DUPLICATE_DEPLOYMENT");
            }
        }
        return queueDeployment(client, service, commitSha);
    });
    return submitQueuedDeployment(queued, config, variables);
}

export async function createQuickDeployment(command: QuickDeploymentCommand) {
    return launchDeployment(command.userId, command.kind, command.config, command.variables);
}

export async function deployExistingService(command: ExistingServiceDeploymentCommand) {
    const service = await requireOwnedService(command.userId, command.serviceId, command.projectId);
    const config = await savedConfig(service);
    const variables = (await getEnvironmentVariables(db, service.service_id))
        .map(({ env_key, env_val }) => ({ key: env_key, value: env_val }));
    return launchDeployment(command.userId, service.type, config, variables, service, command.projectId);
}

export async function deployFromGithubPush(command: GithubDeploymentCommand) {
    const service = await requireOwnedService(command.userId, command.serviceId, command.projectId);
    if (service.type !== command.kind) throw appError("SERVICE_NOT_FOUND");
    const config = await savedConfig(service);
    const variables = (await getEnvironmentVariables(db, service.service_id))
        .map(({ env_key, env_val }) => ({ key: env_key, value: env_val }));
    return launchDeployment(command.userId, service.type, config, variables, service, command.projectId, command.expectedCommit);
}

export async function stopWebRelease(command: { userId: string; projectId: string; serviceId: string }) {
    const { userId, projectId, serviceId } = command;
    await withTransaction(db, async (client) => {
        const service = await requireLockedOwnedService(client, userId, serviceId);
        if (service.project_id !== projectId || service.type !== "web_service") throw appError("SERVICE_NOT_FOUND");
        await ensureServiceIdle(client, serviceId);
        const current = await removeCurrentDeployment(client, serviceId);
        if (!current) return;
        await runs.cancelDeployment(client, current.deployment_id);
        await updateDeploymentUrl(client, serviceId, null);
    });
}
