import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { DescribeTasksCommand, RunTaskCommand } from "@aws-sdk/client-ecs";
import { createECSClient } from "../config/ecsClient.js";
import { db } from "../db/db.js";
import { createProject, getProjectFromProjectId } from "../repositories/projectRepo.js";
import { createNewService, getService, updateDeploymentUrl } from "../repositories/serviceRepo.js";
import { createStaticSite, getStaticSite } from "../repositories/staticSiteRepo.js";
import { createWebService, getWebService } from "../repositories/webServicesRepo.js";
import { createOrUpdateCurrentDeployment } from "../repositories/currentDeployemntRepo.js";
import * as runs from "../repositories/deployementsRepo.js";
import type { Deployment, Service, ServiceType } from "../types/db.js";

const runGit = promisify(execFile);
const staticBucket = () => process.env.STATIC_ARTIFACT_BUCKET || "bucket.divyam.vercell";
const imageRepository = () => process.env.ECR_IMAGE_REPOSITORY || "801795967285.dkr.ecr.ap-south-1.amazonaws.com/cloudploy/user-images";

export class DeploymentRequestError extends Error {
    constructor(readonly status: number, message: string) { super(message); }
}

type BuildConfig = {
    githubUrl: string;
    branch: string;
    rootDirectory: string;
    buildCommand: string;
    startCommand: string;
    runtime: string;
};

function githubRepository(value: unknown) {
    if (typeof value !== "string" || !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/i.test(value)) {
        throw new DeploymentRequestError(400, "A GitHub HTTPS repository URL is required");
    }
    const parts = new URL(value).pathname.split("/").filter(Boolean);
    if (parts.length !== 2) throw new DeploymentRequestError(400, "Invalid GitHub repository path");
    return `https://github.com/${parts.join("/").replace(/\.git$/i, "")}`;
}

function rootDirectory(value: unknown) {
    if (typeof value !== "string") return "";
    const root = value.replace(/^\/+|\/+$/g, "");
    if (root.includes("\\") || root.split("/").includes("..")) {
        throw new DeploymentRequestError(400, "The build root must stay inside the repository");
    }
    return root;
}

function quickConfig(kind: ServiceType, body: Record<string, unknown>): BuildConfig {
    const string = (key: string) => typeof body[key] === "string" ? body[key].trim() : "";
    const isStatic = kind === "static_site";
    const config = {
        githubUrl: githubRepository(isStatic ? body.githubUrl : body.GITHUB_URL),
        branch: "HEAD",
        rootDirectory: isStatic ? "" : rootDirectory(body.PROJECT_ROOT),
        buildCommand: isStatic ? "npm run build" : string("BUILD_COMMAND"),
        startCommand: isStatic ? "" : string("START_COMMAND"),
        runtime: isStatic ? "" : string("RUNTIME"),
    };
    if (!isStatic && (!config.buildCommand || !config.startCommand || !config.runtime)) {
        throw new DeploymentRequestError(400, "Runtime, build command and start command are required");
    }
    return config;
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
        return { githubUrl: githubRepository(site.github_url), branch: site.branch,
            rootDirectory: rootDirectory(site.root_directory), buildCommand: site.build_command,
            startCommand: "", runtime: "" };
    }
    const web = await getWebService(db, service.service_id);
    if (!web) throw new DeploymentRequestError(409, "Web service configuration is missing");
    return { githubUrl: githubRepository(web.github_url), branch: web.branch,
        rootDirectory: rootDirectory(web.root_directory), buildCommand: web.build_command,
        startCommand: web.start_command, runtime: web.language };
}

// Keep the existing URL-only deploy form working while giving each run a real service.
async function quickService(userId: string, kind: ServiceType, config: BuildConfig): Promise<Service> {
    const client = await db.connect();
    try {
        await client.query("BEGIN");
        await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`cloudploy-quick:${userId}`]);
        const projectName = "Quick deployments";
        const projects = await client.query<{ project_id: string }>(`
            SELECT project_id FROM projects WHERE user_id = $1 AND project_name = $2
            ORDER BY created_at, project_id LIMIT 1
        `, [userId, projectName]);
        const project = projects.rows[0] ?? await createProject(client, userId, projectName);
        if (!project) throw new Error("Could not create the deployment project");

        const digest = createHash("sha256").update(JSON.stringify([kind, config])).digest("hex").slice(0, 12);
        const serviceName = `${config.githubUrl.split("/").at(-1)} (${kind === "static_site" ? "static" : "web"}, ${digest})`;
        const existing = await client.query<Service>(`
            SELECT * FROM services WHERE project_id = $1 AND service_name = $2
        `, [project.project_id, serviceName]);
        let service = existing.rows[0];
        if (!service) {
            service = await createNewService(client, serviceName, kind, "active", project.project_id);
            if (!service) throw new Error("Could not create the deployment service");
            if (kind === "static_site") {
                await createStaticSite(client, service.service_id, config.githubUrl, config.branch, null, config.buildCommand);
            } else {
                await createWebService(client, service.service_id, config.githubUrl, config.runtime, config.branch,
                    process.env.AWS_REGION || "ap-south-1", config.rootDirectory || null, config.buildCommand, config.startCommand, "starter");
            }
        }
        await client.query("COMMIT");
        return service;
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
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

function startTask(service: Service, deploymentId: string, config: BuildConfig, commitSha: string) {
    const isStatic = service.type === "static_site";
    const env = {
        PROJECT_ID: service.project_id,
        DEPLOYMENT_ID: deploymentId,
        COMMIT_SHA: commitSha,
        PROJECT_ROOT: isStatic ? config.rootDirectory : `/${config.rootDirectory}`,
        BUILD_COMMAND: config.buildCommand,
        AWS_ACCESS_KEY_ID: process.env.AWS_ACCESS_KEY_ID,
        AWS_SECRET_ACCESS_KEY: process.env.AWS_SECRET_ACCESS_KEY,
        AWS_SESSION_TOKEN: process.env.AWS_SESSION_TOKEN,
        API_SERVER_URL: process.env.API_SERVER_URL,
        ...(isStatic ? {
            GIT_REPOSITORY_URL: config.githubUrl,
            STATIC_ARTIFACT_BUCKET: staticBucket(),
        } : {
            GITHUB_REPOSITORY_URL: config.githubUrl,
            START_COMMAND: config.startCommand,
            RUNTIME: config.runtime,
            BUILDKIT_HOST: process.env.BUILDKIT_HOST,
            PORT: process.env.PORT,
            ECR_IMAGE_REPOSITORY: imageRepository(),
        }),
    };
    return createECSClient().send(new RunTaskCommand({
        cluster: isStatic ? "vercel-cluster" : "backend-deployment-cluster",
        taskDefinition: isStatic ? "vercel-cluster-build-server1" : "cloudPloy-backend-image-generator",
        clientToken: deploymentId,
        startedBy: deploymentId,
        launchType: "FARGATE",
        count: 1,
        networkConfiguration: { awsvpcConfiguration: {
            subnets: ["subnet-0d0f2f8059a9de264", "subnet-0dacc8e6c96b9b6a1", "subnet-071a8e22c077c0d24"],
            securityGroups: isStatic ? ["sg-061cab7e4e6397439"] : ["sg-061cab7e4e6397439", "sg-0ddb6f89d533e49d3"],
            assignPublicIp: "ENABLED",
        } },
        overrides: { containerOverrides: [{
            name: isStatic ? "Main" : "backend-builder",
            environment: Object.entries(env).flatMap(([name, value]) => value === undefined ? [] : [{ name, value }]),
        }] },
    }));
}

export async function launchDeployment(userId: string, kind: ServiceType, body: Record<string, unknown>) {
    const serviceId = body.serviceId;
    const savedService = typeof serviceId === "string" ? await getOwnedService(serviceId, userId) : undefined;
    if (serviceId !== undefined && (!savedService || savedService.type !== kind)) {
        throw new DeploymentRequestError(404, "Service not found");
    }
    const config = savedService ? await savedConfig(savedService) : quickConfig(kind, body);
    const commitSha = await resolveCommit(config);
    const service = savedService ?? await quickService(userId, kind, config);
    if (service.service_status !== "active") throw new DeploymentRequestError(409, "Service is not active");
    const deployment: Deployment | undefined = await runs.createNewDeployment(db, service.service_id, null, commitSha, "queued");
    if (!deployment) throw new Error("Could not create the deployment");
    const ids = { ProjectID: service.project_id, DeploymentID: deployment.deployment_id };

    let task;
    try {
        const response = await startTask(service, deployment.deployment_id, config, commitSha);
        task = response.tasks?.[0];
        if (!task?.taskArn || !task.clusterArn) throw new Error("ECS returned no builder task");
    } catch {
        await runs.finishDeploymentBuild(db, deployment.deployment_id, "failed", null, null, "ECS could not start the builder");
        return ids;
    }

    await runs.saveDeploymentEcsTask(db, deployment.deployment_id, task.taskArn, task.clusterArn);
    return ids;
}

function staticUrl(deployment: runs.OwnedDeployment) {
    const template = process.env.DEPLOYMENT_URL_TEMPLATE || "http://{project}.{deployment}.localhost:8000";
    return template.replaceAll("{project}", deployment.project_id).replaceAll("{deployment}", deployment.deployment_id);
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
    if (!process.env.DEPLOYMENT_URL_TEMPLATE) return true;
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
    if (deployment.service_type === "static_site" && deployment.deployment_status === "deploying" && deployment.s3_artifact_uri) {
        return reconcileStaticPublication(deployment);
    }
    if (deployment.deployment_status !== "building" || !deployment.ecs_task_arn || !deployment.ecs_cluster_arn) return deployment;
    const result = await createECSClient().send(new DescribeTasksCommand({
        cluster: deployment.ecs_cluster_arn, tasks: [deployment.ecs_task_arn],
    }));
    const task = result.tasks?.[0];
    if (result.failures?.length && !task) throw new DeploymentRequestError(503, "ECS status is temporarily unavailable");
    if (task?.lastStatus !== "STOPPED") return deployment;

    const isStatic = deployment.service_type === "static_site";
    const container = task.containers?.find((item) => item.name === (isStatic ? "Main" : "backend-builder"));
    const exitCode = container?.exitCode ?? null;
    if (exitCode !== 0) {
        await runs.finishDeploymentBuild(db, deployment.deployment_id, "failed", null, exitCode,
            container?.reason || task.stoppedReason || "Builder exited unsuccessfully");
    } else if (isStatic) {
        const prefix = `s3://${staticBucket()}/outputs/Project:${deployment.project_id}/Deployment:${deployment.deployment_id}/`;
        const uploaded = await runs.markStaticArtifactUploaded(db, deployment.deployment_id, prefix);
        if (uploaded) return reconcileStaticPublication({ ...deployment, ...uploaded });
    } else {
        const uri = `${imageRepository()}:${deployment.project_id}-${deployment.deployment_id}`;
        await runs.finishDeploymentBuild(db, deployment.deployment_id, "built", uri, exitCode, null);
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
        } catch (error) {
            console.error("Could not read active deployments:", error);
        } finally {
            running = false;
        }
    }, 15_000);
    timer.unref();
}
