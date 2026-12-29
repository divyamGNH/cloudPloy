import { DescribeNetworkInterfacesCommand, EC2Client } from "@aws-sdk/client-ec2";
import {
    CreateServiceCommand,
    DeleteServiceCommand,
    DeregisterTaskDefinitionCommand,
    DescribeServicesCommand,
    DescribeTasksCommand,
    ListTasksCommand,
    RegisterTaskDefinitionCommand,
    StopTaskCommand,
    UpdateServiceCommand,
    type ECSClient,
    type Task,
} from "@aws-sdk/client-ecs";
import { isIPv4 } from "node:net";
import { createECSClient } from "./ecsClient.js";
import { cfg, db } from "./config.js";
import { withTransaction, type PoolClient } from "@cloudploy/deployment-core/query";
import { createOrUpdateCurrentDeployment, getCurrentDeployment, removeCurrentDeployment } from "@cloudploy/deployment-core/currentDeployemntRepo";
import {
    failRuntimeDeployment,
    finishDeploymentBuild,
    getCurrentWebRuntimeTasks,
    getDeployment,
    getRetirableWebTasks,
    hasActiveDeployment,
    lockDeployment,
    markRuntimeChecked,
    markRuntimeRetired,
    setRuntimeService,
    setRuntimeTask,
    setRuntimeTaskDefinition,
    setRuntimeUrl,
    type OwnedDeployment,
    type RetirableWebTask,
} from "@cloudploy/deployment-core/deployementsRepo";
import { lockService, updateDeploymentUrl } from "@cloudploy/deployment-core/serviceRuntimeRepo";
import type { Deployment } from "@cloudploy/deployment-core/db-types";

const container = "app";
const builder = cfg.webBuilder;
const runtime = cfg.webRuntime;
const ec2 = builder.region ? new EC2Client({ region: builder.region }) : null;

async function lockRun<T>(id: string, action: (client: PoolClient, row: Deployment) => Promise<T>) {
    return withTransaction(db, async (client) => {
        const row = await lockDeployment(client, id);
        const result = row?.deployment_status === "deploying" ? await action(client, row) : undefined;
        return result;
    });
}

function runtimeServiceName(serviceId: string) {
    return `cloudploy-web-${serviceId}`;
}

async function getRuntimeService(ecs: ECSClient, nameOrArn: string) {
    const result = await ecs.send(new DescribeServicesCommand({ cluster: builder.cluster, services: [nameOrArn] }));
    const failure = result.failures?.find((item) => item.reason !== "MISSING");
    if (failure) throw new Error(failure.detail || failure.reason || "Could not inspect the ECS service");
    return result.services?.find((service) => service.status !== "INACTIVE");
}

async function runtimeDefinition(ecs: ECSClient, run: OwnedDeployment) {
    const id = run.deployment_id;
    return lockRun(id, async (client, row) => {
        if (row.runtime_task_definition_arn) return row.runtime_task_definition_arn;
        if (!row.image_uri) throw new Error("Missing container image");
        const response = await ecs.send(new RegisterTaskDefinitionCommand({
            family: runtimeServiceName(row.service_id),
            executionRoleArn: runtime.executionRoleArn,
            requiresCompatibilities: ["FARGATE"],
            networkMode: "awsvpc",
            cpu: "256",
            memory: "512",
            runtimePlatform: { cpuArchitecture: "X86_64", operatingSystemFamily: "LINUX" },
            containerDefinitions: [{
                name: container,
                image: row.image_uri,
                essential: true,
                environment: [{ name: "PORT", value: String(runtime.port) }],
                portMappings: [{ containerPort: runtime.port }],
                logConfiguration: { logDriver: "awslogs", options: {
                    "awslogs-region": builder.region,
                    "awslogs-group": runtime.logGroup,
                    "awslogs-stream-prefix": "web-runtime",
                } },
            }],
        }));
        const arn = response.taskDefinition?.taskDefinitionArn;
        if (!arn) throw new Error("ECS did not register the web task definition");
        await setRuntimeTaskDefinition(client, id, arn);
        return arn;
    });
}

async function ensureRuntimeService(ecs: ECSClient, run: OwnedDeployment, definition: string) {
    const id = run.deployment_id;
    return lockRun(id, async (client, row) => {
        if (row.runtime_service_arn) return row.runtime_service_arn;
        const name = runtimeServiceName(run.service_id);
        const existing = await getRuntimeService(ecs, name);
        if (existing?.status === "DRAINING") return;

        let service = existing;
        if (!existing) {
            ({ service } = await ecs.send(new CreateServiceCommand({
                cluster: builder.cluster, serviceName: name, taskDefinition: definition, launchType: "FARGATE",
                desiredCount: 1, clientToken: `runtime-${id}`,
                deploymentConfiguration: {
                    minimumHealthyPercent: 100, maximumPercent: 200,
                    deploymentCircuitBreaker: { enable: true, rollback: false },
                },
                networkConfiguration: { awsvpcConfiguration: {
                    subnets: [builder.subnetId], securityGroups: [runtime.securityGroupId], assignPublicIp: "ENABLED",
                } },
            })));
        } else if (existing.taskDefinition !== definition || existing.desiredCount !== 1) {
            ({ service } = await ecs.send(new UpdateServiceCommand({
                cluster: builder.cluster, service: name, taskDefinition: definition, desiredCount: 1,
            })));
        }
        const arn = service?.serviceArn;
        if (!arn) throw new Error("ECS did not start the web service");
        await setRuntimeService(client, id, arn);
        return arn;
    });
}

async function findRunningTask(ecs: ECSClient, serviceId: string, definition: string) {
    const cluster = builder.cluster;
    const listed = await ecs.send(new ListTasksCommand({ cluster, serviceName: runtimeServiceName(serviceId) }));
    if (!listed.taskArns?.length) return;
    const result = await ecs.send(new DescribeTasksCommand({ cluster, tasks: listed.taskArns }));
    return result.tasks?.find((task) => task.lastStatus === "RUNNING" && task.desiredStatus === "RUNNING" &&
        task.taskDefinitionArn === definition);
}

async function healthyTaskUrl(task: Task) {
    const eni = task.attachments?.find((attachment) => attachment.type === "ElasticNetworkInterface")
        ?.details?.find((detail) => detail.name === "networkInterfaceId")?.value;
    if (!eni || !ec2) return;
    const response = await ec2.send(new DescribeNetworkInterfacesCommand({ NetworkInterfaceIds: [eni] }));
    const ip = response.NetworkInterfaces?.[0]?.Association?.PublicIp;
    if (!ip || !isIPv4(ip)) return;
    const url = `http://${ip}:${runtime.port}`;
    const health = await fetch(new URL(runtime.healthPath, url), { redirect: "manual", signal: AbortSignal.timeout(3000) });
    await health.body?.cancel();
    if (health.ok) return url;
}

async function pendingRuntimeTask(ecs: ECSClient, run: OwnedDeployment) {
    // Finish releases that already launched a standalone task before the service migration.
    if (run.runtime_task_arn && !run.runtime_service_arn) {
        const result = await ecs.send(new DescribeTasksCommand({ cluster: builder.cluster, tasks: [run.runtime_task_arn] }));
        const task = result.tasks?.[0];
        if (task?.lastStatus === "STOPPED") {
            await finishDeploymentBuild(db, run.deployment_id, "failed", null, null, task.stoppedReason || "Web task stopped before publishing.");
        }
        return task?.lastStatus === "RUNNING" ? task : undefined;
    }

    const definition = run.runtime_task_definition_arn ?? await runtimeDefinition(ecs, run);
    if (!definition) return;
    const arn = run.runtime_service_arn ?? await ensureRuntimeService(ecs, run, definition);
    if (!arn) return;
    const service = await getRuntimeService(ecs, arn);
    if (!service) return;
    const rollout = service.deployments?.find((deployment) => deployment.taskDefinition === definition && deployment.status === "PRIMARY");
    if (rollout?.rolloutState === "FAILED") {
        await finishDeploymentBuild(db, run.deployment_id, "failed", null, null, rollout.rolloutStateReason || "ECS could not deploy the web service.");
        return;
    }
    if (service.taskDefinition !== definition) return;
    return findRunningTask(ecs, run.service_id, definition);
}

export async function advanceWebRuntime(run: OwnedDeployment): Promise<OwnedDeployment> {
    const id = run.deployment_id;
    try {
        if (Date.now() - run.updated_at.getTime() > 5 * 60 * 1000) {
            await finishDeploymentBuild(db, id, "failed", null, null, "Web task did not become healthy in five minutes.");
        } else {
            const task = await pendingRuntimeTask(createECSClient(builder.region), run);
            const taskArn = task?.taskArn;
            if (taskArn && taskArn !== run.runtime_task_arn) {
                await lockRun(id, (client) => setRuntimeTask(client, id, taskArn));
            }
            const url = task && taskArn && await healthyTaskUrl(task);
            if (taskArn && url) {
                // Lock the service before the deployment, matching static promotion and moves.
                await withTransaction(db, async (client) => {
                    await lockService(client, run.service_id);
                    const finished = await finishDeploymentBuild(client, id, "live", null, 0, null);
                    if (finished) {
                        await setRuntimeUrl(client, id, url);
                        await createOrUpdateCurrentDeployment(client, run.service_id, id);
                        await updateDeploymentUrl(client, run.service_id, url);
                    }
                });
            }
        }
    } catch (error) {
        // ECS metadata and the health endpoint can be temporarily unavailable during startup.
        if (!(error instanceof TypeError)) console.error(`Web task startup check failed for ${id}`, error);
    }
    const latest: Deployment | undefined = await getDeployment(db, id);
    return latest ? { ...run, ...latest } : run;
}

export async function retireUnusedWebTasks() {
    if (!builder.cluster || !builder.region) return;
    const rows = await getRetirableWebTasks(db);
    const ecs = createECSClient(builder.region);
    for (const row of rows) {
        try {
            await retireRuntime(ecs, row);
        } catch (error) {
            console.error(`Could not retire web task for ${row.deployment_id}`, error);
        }
    }
}

async function retireRuntime(ecs: ECSClient, row: RetirableWebTask) {
    await withTransaction(db, async (client) => {
        await lockService(client, row.service_id);
        const pointer = await getCurrentDeployment(client, row.service_id);
        if (pointer?.deployment_id === row.deployment_id) return;

        const cluster = builder.cluster;
        const definition = row.runtime_task_definition_arn;
        if (!row.runtime_service_arn && row.runtime_task_arn) {
            await ecs.send(new StopTaskCommand({ cluster, task: row.runtime_task_arn, reason: "CloudPloy release retired" }));
        } else {
            // The service can exist even if the worker exited before it saved the ARN.
            const service = await getRuntimeService(ecs, row.runtime_service_arn ?? runtimeServiceName(row.service_id));
            const serviceArn = service?.serviceArn;
            if (service?.status === "DRAINING") return;
            if (serviceArn && service.taskDefinition === definition) {
                if (await hasActiveDeployment(client, row.service_id)) return;
                const current = pointer && await getDeployment(client, pointer.deployment_id);
                if (current?.runtime_service_arn === serviceArn && current.runtime_task_definition_arn) {
                    await ecs.send(new UpdateServiceCommand({
                        cluster, service: serviceArn, taskDefinition: current.runtime_task_definition_arn, desiredCount: 1,
                    }));
                } else {
                    await ecs.send(new DeleteServiceCommand({ cluster, service: serviceArn, force: true }));
                }
                return;
            }
            if (service?.deployments?.some((deployment) => deployment.taskDefinition === definition &&
                ((deployment.desiredCount ?? 0) > 0 || (deployment.runningCount ?? 0) > 0 || (deployment.pendingCount ?? 0) > 0))) return;
        }
        await ecs.send(new DeregisterTaskDefinitionCommand({ taskDefinition: definition }));
        await markRuntimeRetired(client, row.deployment_id);
    });
}

export async function refreshCurrentWebTasks() {
    if (!builder.cluster || !builder.region) return;
    const rows = await getCurrentWebRuntimeTasks(db, builder.cluster);
    if (!rows.length) return;
    const ecs = createECSClient(builder.region);
    for (const row of rows) {
        if (!row.runtime_service_arn || !row.runtime_task_definition_arn) continue;
        try {
            // ECS replaces stopped tasks for this release. Refresh its URL when the replacement is ready.
            const task = await findRunningTask(ecs, row.service_id, row.runtime_task_definition_arn);
            const arn = task?.taskArn;
            if (task && arn && arn !== row.runtime_task_arn) {
                const url = await healthyTaskUrl(task);
                if (url) {
                    await withTransaction(db, async (client) => {
                        await lockService(client, row.service_id);
                        const current = await getCurrentDeployment(client, row.service_id);
                        if (current?.deployment_id !== row.deployment_id) return;
                        await setRuntimeTask(client, row.deployment_id, arn);
                        await setRuntimeUrl(client, row.deployment_id, url);
                        await updateDeploymentUrl(client, row.service_id, url);
                    });
                }
            }
        } catch (error) {
            console.error(`Could not refresh web service for ${row.deployment_id}`, error);
        } finally {
            await markRuntimeChecked(db, row.deployment_id);
        }
    }

    const standalone = rows.filter((row) => !row.runtime_service_arn);
    if (!standalone.length) return;
    const status = await ecs.send(new DescribeTasksCommand({ cluster: builder.cluster, tasks: standalone.map((row) => row.runtime_task_arn) }));
    const stopped = new Map<string, string>();
    for (const task of status.tasks ?? []) {
        if (task.taskArn && task.lastStatus === "STOPPED") stopped.set(task.taskArn, task.stoppedReason || "Web task stopped unexpectedly.");
    }
    for (const failure of status.failures ?? []) {
        if (failure.arn && failure.reason === "MISSING") stopped.set(failure.arn, "The web task is no longer available.");
    }
    for (const row of standalone) {
        const reason = stopped.get(row.runtime_task_arn);
        if (!reason) {
            await markRuntimeChecked(db, row.deployment_id);
            continue;
        }
        await withTransaction(db, async (client) => {
            await lockService(client, row.service_id);
            const removed = await removeCurrentDeployment(client, row.service_id, row.deployment_id);
            if (removed) {
                await failRuntimeDeployment(client, row.deployment_id, reason);
                await updateDeploymentUrl(client, row.service_id, null);
            }
        });
    }
}
