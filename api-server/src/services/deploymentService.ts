import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { DescribeTasksCommand, RunTaskCommand } from "@aws-sdk/client-ecs";
import { cfg } from "../config/config.js";
import { createECSClient } from "../config/ecsClient.js";
import { db } from "../db/db.js";
import { createProject, getProjectFromProjectId } from "../repositories/projectRepo.js";
import { getService, updateDeploymentUrl } from "../repositories/serviceRepo.js";
import { getStaticSite } from "../repositories/staticSiteRepo.js";
import { getWebService } from "../repositories/webServicesRepo.js";
import { createEnvironmentVariables, deleteAllEnvironmentVariables, getEnvironmentVariables } from "../repositories/environmentVariablesRepo.js";
import { createConfiguredService, updateBuildSettings, type BuildConfig } from "./serviceService.js";
import type { PoolClient } from "pg";
import type { EnvVar } from "../types/serviceTypes.js";
import { createOrUpdateCurrentDeployment } from "../repositories/currentDeployemntRepo.js";
import * as runs from "../repositories/deployementsRepo.js";
import { advanceWebRuntime, refreshCurrentWebTasks, retireUnusedWebTasks } from "./webRuntime.js";
import type { Deployment, Service, ServiceType } from "../types/db.js";

const runGit = promisify(execFile);
const webBuilder = cfg.webBuilder;
const staticBuilderContainer = "Main";

export class DeploymentRequestError extends Error {
    constructor(readonly status: number, message: string) { super(message); }
}


function githubRepository(value: unknown) {
    const url = typeof value === "string" ? value.trim() : "";
    if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/i.test(url)) {
        throw new DeploymentRequestError(400, "Enter the GitHub repository URL (https://github.com/owner/repo), not a profile or branch page.");
    }
    const path = new URL(url).pathname.replace(/^\/|\/$/g, "").replace(/\.git$/i, "");
    if (!/^[\w.-]+\/[\w.-]+$/.test(path)) throw new DeploymentRequestError(400, "Invalid GitHub repository path.");
    return `https://github.com/${path}`;
}

function relativeDirectory(value: unknown) {
    if (typeof value !== "string") return "";
    const root = value.trim().replace(/^\/+|\/+$/g, "");
    if (root.includes("\\") || root.split("/").includes("..")) {
        throw new DeploymentRequestError(400, "The build root must stay inside the repository");
    }
    return root;
}

function record(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new DeploymentRequestError(400, "Build settings are required.");
    }
    return value as Record<string, unknown>;
}

function string(value: unknown) {
    return typeof value === "string" ? value.trim() : "";
}

function buildConfig(kind: ServiceType, fields: Record<string, unknown>): BuildConfig {
    const isStatic = kind === "static_site";
    const config = {
        githubUrl: githubRepository(fields.githubUrl ?? fields.GITHUB_URL),
        branch: string(fields.branch) || "HEAD",
        rootDirectory: relativeDirectory(fields.rootDirectory ?? fields.PROJECT_ROOT),
        buildCommand: string(fields.buildCommand ?? fields.BUILD_COMMAND ?? (isStatic ? "npm run build" : "")),
        publishDirectory: isStatic ? relativeDirectory(fields.publishDirectory ?? "dist") : "",
        startCommand: isStatic ? "" : string(fields.startCommand ?? fields.START_COMMAND),
        runtime: isStatic ? "" : string(fields.language ?? fields.RUNTIME) || "auto",
    };
    if (!config.buildCommand || (!isStatic && !config.startCommand)) {
        throw new DeploymentRequestError(400, isStatic ? "Enter a build command." : "Enter the build and start commands.");
    }
    if (isStatic && (!config.publishDirectory || config.publishDirectory.split("/").every((part) => !part || part === "."))) {
        throw new DeploymentRequestError(400, "Enter a publish directory inside the build root, such as dist.");
    }
    return config;
}

function buildVariables(kind: ServiceType, value: unknown): EnvVar[] {
    if (value === undefined) return [];
    if (!Array.isArray(value)) throw new DeploymentRequestError(400, "Build variables must be a list.");
    const keys = new Set<string>();
    const variables = value.map((entry) => {
        const field = record(entry);
        const key = string(field.key);
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || keys.has(key) || (kind === "web_service" && /^(AWS_|RAILPACK_|DOCKER_|BUILDKIT_|CLOUDPLOY_)/.test(key)) || typeof field.value !== "string" || field.value.includes("\0")) {
            throw new DeploymentRequestError(400, "Each build variable needs a unique, valid name and a text value.");
        }
        keys.add(key);
        return { key, value: field.value };
    });
    if (JSON.stringify(variables).length > 4000) throw new DeploymentRequestError(400, "Build variables are too large.");
    return variables;
}

export async function getOwnedService(serviceId: string, userId: string) {
    const service: Service | undefined = await getService(db, serviceId);
    if (!service || !await getProjectFromProjectId(db, service.project_id, userId)) return undefined;
    return service;
}

async function savedConfig(service: Service): Promise<BuildConfig> {
    if (service.type === "static_site") {
        const site = await getStaticSite(db, service.service_id);
        if (!site) throw new DeploymentRequestError(409, "Static site configuration is missing");
        return buildConfig(service.type, { githubUrl: site.github_url, branch: site.branch, rootDirectory: site.root_directory,
            buildCommand: site.build_command, publishDirectory: site.publish_directory });
    }
    const web = await getWebService(db, service.service_id);
    if (!web) throw new DeploymentRequestError(409, "Web service configuration is missing");
    return buildConfig(service.type, { githubUrl: web.github_url, branch: web.branch, rootDirectory: web.root_directory,
        buildCommand: web.build_command, startCommand: web.start_command, language: web.language });
}

function builderRegion(kind: ServiceType) {
    return kind === "static_site" ? cfg.staticBuilder.region : webBuilder.region;
}

async function quickService(client: PoolClient, userId: string, kind: ServiceType, config: BuildConfig, variables: EnvVar[]): Promise<Service> {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`cloudploy-quick:${userId}`]);
    const projectName = "Quick deployments";
    const projects = await client.query<{ project_id: string }>(`
        SELECT project_id FROM projects WHERE user_id = $1 AND project_name = $2
        ORDER BY created_at, project_id LIMIT 1
    `, [userId, projectName]);
    const project = projects.rows[0] ?? await createProject(client, userId, projectName);
    if (!project) throw new Error("Could not create the deployment project");

    // Keep the name of existing quick services for the original defaults.
    const { publishDirectory, ...original } = config;
    const { githubUrl, branch, rootDirectory, buildCommand, startCommand, runtime } = original;
    const identity = { githubUrl, branch, rootDirectory, buildCommand, startCommand, runtime,
        ...(publishDirectory && publishDirectory !== "dist" ? { publishDirectory } : {}),
        ...(variables.length ? { variables } : {}) };
    const digest = createHash("sha256").update(JSON.stringify([kind, identity])).digest("hex").slice(0, 12);
    const serviceName = `${config.githubUrl.split("/").at(-1)} (${kind === "static_site" ? "static" : "web"}, ${digest})`;
    const existing = await client.query<Service>(`
        SELECT * FROM services WHERE project_id = $1 AND service_name = $2
    `, [project.project_id, serviceName]);
    return existing.rows[0] ?? createConfiguredService(client, project.project_id, serviceName, kind, config, builderRegion(kind), variables);
}

async function resolveCommit(config: BuildConfig) {
    const ref = config.branch === "HEAD" ? "HEAD" : `refs/heads/${config.branch}`;
    try {
        const { stdout } = await runGit("git", ["ls-remote", "--exit-code", "--", config.githubUrl, ref], {
            timeout: 15_000,
            env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
        });
        for (const line of stdout.trim().split(/\r?\n/)) {
            const [commit, matchedRef] = line.split("\t");
            if (matchedRef === ref && commit && /^[a-f0-9]{40}$/i.test(commit)) return commit;
        }
    } catch (error) {
        if (typeof error === "object" && error && "code" in error && error.code === "ENOENT") throw error;
    }
    throw new DeploymentRequestError(422, "Could not resolve the configured GitHub branch");
}

function startTask(service: Service, deploymentId: string, config: BuildConfig, commitSha: string, variables: EnvVar[]) {
    const isStatic = service.type === "static_site";
    const builder = isStatic ? cfg.staticBuilder : webBuilder;
    const env = {
        PROJECT_ID: service.project_id,
        DEPLOYMENT_ID: deploymentId,
        COMMIT_SHA: commitSha,
        PROJECT_ROOT: isStatic ? config.rootDirectory : `/${config.rootDirectory}`,
        BUILD_COMMAND: config.buildCommand,
        AWS_REGION: builder.region,
        CLOUDPLOY_BUILD_ENV: variables.length ? JSON.stringify(Object.fromEntries(variables.map(({ key, value }) => [key, value]))) : undefined,
        ...(isStatic ? {
            GIT_REPOSITORY_URL: config.githubUrl,
            STATIC_ARTIFACT_BUCKET: cfg.staticBuilder.bucket,
            PUBLISH_DIRECTORY: config.publishDirectory,
        } : {
            GITHUB_REPOSITORY_URL: config.githubUrl,
            START_COMMAND: config.startCommand,
            RUNTIME: config.runtime,
            BUILDKIT_HOST: cfg.webBuilder.buildkitHost,
            ECR_IMAGE_REPOSITORY: cfg.webBuilder.imageRepository,
        }),
    };
    const overrides = { containerOverrides: [{
        name: isStatic ? staticBuilderContainer : "backend-builder",
        environment: Object.entries(env).flatMap(([name, value]) => value === undefined ? [] : [{ name, value }]),
    }] };
    if (JSON.stringify(overrides).length > 8192) throw new DeploymentRequestError(400, "Build settings exceed the worker environment size limit.");
    return createECSClient(builder.region).send(new RunTaskCommand({
        cluster: builder.cluster,
        taskDefinition: builder.taskDefinition,
        clientToken: deploymentId,
        startedBy: deploymentId,
        launchType: "FARGATE",
        count: 1,
        networkConfiguration: { awsvpcConfiguration: {
            subnets: [builder.subnetId],
            securityGroups: [builder.securityGroupId],
            assignPublicIp: "ENABLED",
        } },
        overrides,
    }));
}

async function transaction<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await db.connect();
    try {
        await client.query("BEGIN");
        const result = await run(client);
        await client.query("COMMIT");
        return result;
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

async function queueDeployment(client: PoolClient, service: Service, commitSha: string) {
    if (service.service_status !== "active") throw new DeploymentRequestError(409, "Service is not active.");
    await ensureServiceIdle(client, service.service_id);
    const run: Deployment | undefined = await runs.createNewDeployment(client, service.service_id, null, commitSha, "queued");
    if (!run) throw new Error("Could not create the deployment");
    return { service, run };
}

async function ensureServiceIdle(client: PoolClient, serviceId: string) {
    const result = await client.query(`
        SELECT 1 FROM deployments WHERE service_id = $1
        AND deployment_status IN ('queued', 'building', 'deploying') LIMIT 1
    `, [serviceId]);
    if (result.rowCount) throw new DeploymentRequestError(409, "Wait for the current deployment to finish.");
}

function requireBuilder(kind: ServiceType) {
    if (kind === "web_service" && (!webBuilder.buildkitHost || !webBuilder.cluster || !webBuilder.taskDefinition ||
        !webBuilder.subnetId || !webBuilder.securityGroupId || !webBuilder.imageRepository ||
        !cfg.webRuntime.securityGroupId || !cfg.webRuntime.executionRoleArn || !cfg.webRuntime.logGroup)) {
        throw new DeploymentRequestError(503, "Web deployments are unavailable until the API is configured with the WebServiceStack outputs.");
    }
}

async function submitQueuedDeployment(
    { service, run }: { service: Service; run: Deployment }, config: BuildConfig, variables: EnvVar[],
) {
    const ids = { ProjectID: service.project_id, DeploymentID: run.deployment_id, ServiceID: service.service_id };
    let taskArn: string;
    let clusterArn: string;
    try {
        const response = await startTask(service, run.deployment_id, config, run.commit_sha, variables);
        const task = response.tasks?.[0];
        if (!task?.taskArn || !task.clusterArn) throw new Error(response.failures?.[0]?.reason || "ECS returned no builder task");
        taskArn = task.taskArn;
        clusterArn = task.clusterArn;
    } catch (error) {
        console.error(`Could not start deployment ${run.deployment_id}:`, error);
        await runs.finishDeploymentBuild(db, run.deployment_id, "failed", null, null,
            error instanceof DeploymentRequestError ? error.message : "ECS could not start the builder.");
        return ids;
    }

    const staticSite = service.type === "static_site";
    const group = staticSite ? cfg.staticBuilder.logGroup : webBuilder.logGroup;
    const stream = `${staticSite ? "static-builder/Main" : "web-builder/backend-builder"}/${taskArn.split("/").at(-1)}`;
    await runs.saveDeploymentEcsTask(db, run.deployment_id, taskArn, clusterArn, group, group ? stream : undefined);
    return ids;
}

export async function createServiceAndDeploy(userId: string, kind: ServiceType, body: unknown) {
    const input = record(body);
    const selection = record(input.service);
    const projectId = string(selection.projectId);
    const serviceName = string(selection.serviceName);
    if (!projectId || !serviceName || serviceName.length > 80) {
        throw new DeploymentRequestError(400, "Choose a project and enter a service name (up to 80 characters).");
    }
    if (!await getProjectFromProjectId(db, projectId, userId)) throw new DeploymentRequestError(404, "Project not found.");
    const config = buildConfig(kind, record(input.config));
    const variables = buildVariables(kind, input.environmentVariables);
    requireBuilder(kind);
    const commitSha = await resolveCommit(config);
    const queued = await transaction(async (client) => {
        const project = await client.query("SELECT project_id FROM projects WHERE project_id = $1 AND user_id = $2 FOR KEY SHARE", [projectId,userId]);
        if (!project.rowCount) throw new DeploymentRequestError(404, "Project not found.");
        const service = await createConfiguredService(client, projectId, serviceName, kind, config, builderRegion(kind), variables);
        return queueDeployment(client, service, commitSha);
    });
    const ids = await submitQueuedDeployment(queued, config, variables);
    return { ...queued.service, ...ids };
}

async function lockService(client: PoolClient, userId: string, serviceId: string) {
    const locked = await client.query<Service>(`
        SELECT s.* FROM services s JOIN projects p USING (project_id)
        WHERE s.service_id = $1 AND p.user_id = $2 FOR UPDATE OF s FOR KEY SHARE OF p
    `, [serviceId, userId]);
    const service = locked.rows[0];
    if (!service) throw new DeploymentRequestError(404, "Service not found.");
    return service;
}

export async function saveServiceBuildSettings(userId: string, projectId: string, serviceId: string, body: unknown) {
    const service = await getOwnedService(serviceId, userId);
    if (!service || service.project_id !== projectId) throw new DeploymentRequestError(404, "Service not found.");
    const fields = record(body);
    const config = buildConfig(service.type, fields);
    const variables = fields.environmentVariables === undefined ? undefined : buildVariables(service.type, fields.environmentVariables);
    await resolveCommit(config);
    await transaction(async (client) => {
        const row = await lockService(client, userId, serviceId);
        if (row.project_id !== projectId) throw new DeploymentRequestError(404, "Service not found.");
        await ensureServiceIdle(client, serviceId);
        const updated = await updateBuildSettings(client, row, config, builderRegion(row.type));
        if (!updated) throw new DeploymentRequestError(409, "This service has no saved build settings.");
        if (variables) {
            await deleteAllEnvironmentVariables(client, row.service_id);
            if (variables.length) await createEnvironmentVariables(client, row.service_id, variables);
        }
    });
}

export async function launchDeployment(userId: string, kind: ServiceType, body: Record<string, unknown>, projectId?: string, expectedCommit?: string) {
    const serviceId = body.serviceId;
    const savedService = typeof serviceId === "string" ? await getOwnedService(serviceId, userId) : undefined;
    if (serviceId !== undefined && (!savedService || savedService.type !== kind || (projectId && savedService.project_id !== projectId))) {
        throw new DeploymentRequestError(404, "Service not found.");
    }
    const config = savedService ? await savedConfig(savedService) : buildConfig(kind, body);
    requireBuilder(kind);
    const variables = savedService ? buildVariables(kind,
        (await getEnvironmentVariables(db, savedService.service_id)).map(({ env_key, env_val }) => ({ key: env_key, value: env_val })))
        : buildVariables(kind, body.environmentVariables);
    const commitSha = await resolveCommit(config);
    if (expectedCommit && expectedCommit !== commitSha) {
        throw new DeploymentRequestError(422, "The pushed commit is no longer the branch tip.");
    }
    const queued = await transaction(async (client) => {
        const requested = savedService ?? await quickService(client, userId, kind, config, variables);
        const service = await lockService(client, userId, requested.service_id);
        if (projectId && service.project_id !== projectId) throw new DeploymentRequestError(404, "Service not found.");
        if (expectedCommit) {
            const hook = await client.query("SELECT 1 FROM github_push_hooks WHERE service_id = $1 AND enabled FOR SHARE", [service.service_id]);
            if (!hook.rowCount) throw new DeploymentRequestError(422, "GitHub deploys are disabled.");
            const duplicate = await client.query("SELECT 1 FROM deployments WHERE service_id = $1 AND commit_sha = $2 LIMIT 1", [service.service_id, commitSha]);
            if (duplicate.rowCount) throw new DeploymentRequestError(422, "This commit already has a deployment.");
        }
        return queueDeployment(client, service, commitSha);
    });
    return submitQueuedDeployment(queued, config, variables);
}

export async function stopWebRelease(userId: string, projectId: string, serviceId: string) {
    await transaction(async (client) => {
        const service = await lockService(client, userId, serviceId);
        if (service.project_id !== projectId || service.type !== "web_service") throw new DeploymentRequestError(404, "Web service not found.");
        await ensureServiceIdle(client, serviceId);
        const current = await client.query<{ deployment_id: string }>("DELETE FROM current_deployments WHERE service_id = $1 RETURNING deployment_id", [serviceId]);
        if (!current.rows[0]) return;
        await client.query("UPDATE deployments SET deployment_status = 'cancelled', updated_at = NOW() WHERE deployment_id = $1", [current.rows[0].deployment_id]);
        await updateDeploymentUrl(client, serviceId, null);
    });
}

export function staticUrl(deployment: runs.OwnedDeployment) {
    const template = cfg.staticBuilder.deploymentUrlTemplate ?? "http://{project}.{deployment}.localhost:8000";
    const publishedProject = deployment.s3_artifact_uri?.match(/\/outputs\/Project:([^/]+)\/Deployment:/)?.[1];
    return template.replaceAll("{project}", publishedProject ?? deployment.project_id).replaceAll("{deployment}", deployment.deployment_id);
}

async function publishStatic(deployment: runs.OwnedDeployment) {
    const client = await db.connect();
    try {
        await client.query("BEGIN");
        // Serialize promotion so a slower, older build cannot replace a newer live run.
        await client.query("SELECT service_id FROM services WHERE service_id = $1 FOR NO KEY UPDATE", [deployment.service_id]);
        const finished = await runs.finishDeploymentBuild(client, deployment.deployment_id, "live", deployment.s3_artifact_uri, 0, null);
        if (finished) {
            const newer = await client.query(`
                SELECT 1 FROM current_deployments c JOIN deployments d USING (deployment_id)
                JOIN deployments candidate ON candidate.deployment_id = $2
                WHERE c.service_id = $1 AND (d.created_at, d.deployment_id) > (candidate.created_at, candidate.deployment_id)
            `, [deployment.service_id, deployment.deployment_id]);
            if (!newer.rows.length) {
                await createOrUpdateCurrentDeployment(client, deployment.service_id, deployment.deployment_id);
                await updateDeploymentUrl(client, deployment.service_id, staticUrl(deployment));
            }
        }
        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

async function readLatest(deployment: runs.OwnedDeployment) {
    const saved: Deployment | undefined = await runs.getDeployment(db, deployment.deployment_id);
    return saved ? { ...deployment, ...saved } : deployment;
}

async function verifyStatic(deployment: runs.OwnedDeployment) {
    if (!cfg.staticBuilder.deploymentUrlTemplate) return true;
    try {
        const response = await fetch(staticUrl(deployment), { redirect: "manual", signal: AbortSignal.timeout(5_000) });
        await response.body?.cancel();
        return response.ok;
    } catch {
        return false;
    }
}

async function reconcileStaticPublication(deployment: runs.OwnedDeployment) {
    if (await verifyStatic(deployment)) {
        await publishStatic(deployment);
    } else if (Date.now() - deployment.updated_at.getTime() > 10 * 60 * 1000) {
        await runs.finishDeploymentBuild(db, deployment.deployment_id, "failed", null, 0, "The uploaded site did not pass its URL check");
    }
    return readLatest(deployment);
}

export async function reconcileDeployment(deployment: runs.OwnedDeployment) {
    if (deployment.deployment_status === "queued" && Date.now() - deployment.created_at.getTime() > 5 * 60 * 1000) {
        await runs.expireUnconfirmedDeployment(db, deployment.deployment_id);
        return readLatest(deployment);
    }
    if (deployment.service_type === "static_site" && deployment.deployment_status === "deploying" && deployment.s3_artifact_uri) {
        return reconcileStaticPublication(deployment);
    }
    if (deployment.service_type === "web_service" && deployment.deployment_status === "deploying") return advanceWebRuntime(deployment);
    if (deployment.deployment_status !== "building" || !deployment.ecs_task_arn || !deployment.ecs_cluster_arn) return deployment;
    // Look up the saved task in its original region even if the launch config changes.
    const region = deployment.ecs_cluster_arn.split(":")[3]
        || builderRegion(deployment.service_type);
    const result = await createECSClient(region).send(new DescribeTasksCommand({
        cluster: deployment.ecs_cluster_arn, tasks: [deployment.ecs_task_arn],
    }));
    const task = result.tasks?.[0];
    if (result.failures?.length && !task) throw new DeploymentRequestError(503, "ECS status is temporarily unavailable");
    if (task?.lastStatus !== "STOPPED") return deployment;

    const isStatic = deployment.service_type === "static_site";
    const container = task.containers?.find((item) => item.name === (isStatic ? staticBuilderContainer : "backend-builder"));
    const exitCode = container?.exitCode ?? null;
    if (exitCode !== 0) {
        await runs.finishDeploymentBuild(db, deployment.deployment_id, "failed", null, exitCode,
            container?.reason || task.stoppedReason || "Builder exited unsuccessfully");
    } else if (isStatic) {
        const prefix = `s3://${cfg.staticBuilder.bucket}/outputs/Project:${deployment.project_id}/Deployment:${deployment.deployment_id}/`;
        const uploaded = await runs.markStaticArtifactUploaded(db, deployment.deployment_id, prefix);
        if (uploaded) return reconcileStaticPublication({ ...deployment, ...uploaded });
    } else {
        const uri = `${cfg.webBuilder.imageRepository}:${deployment.project_id}-${deployment.deployment_id}`;
        await db.query(`UPDATE deployments
            SET deployment_status = 'deploying', image_uri = $2, updated_at = NOW(), build_exit_code = 0
            WHERE deployment_id = $1 AND deployment_status = 'building'`, [deployment.deployment_id, uri]);
    }
    return readLatest(deployment);
}

export function startDeploymentReconciler() {
    let running = false;
    const timer = setInterval(async () => {
        if (running) return;
        running = true;
        try {
            const deployments = await runs.getRunningDeployments(db);
            for (const deployment of deployments) {
                try {
                    await reconcileDeployment(deployment);
                } catch (error) {
                    console.error(`Could not refresh deployment ${deployment.deployment_id}:`, error);
                }
            }
            await Promise.allSettled([refreshCurrentWebTasks(), retireUnusedWebTasks()]).then((results) => {
                for (const result of results) if (result.status === "rejected") console.error("Web runtime maintenance failed:", result.reason);
            });
        } catch (error) {
            console.error("Could not read active deployments:", error);
        } finally {
            running = false;
        }
    }, 15_000);
    timer.unref();
}
