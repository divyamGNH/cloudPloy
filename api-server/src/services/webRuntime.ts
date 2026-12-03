import { DescribeNetworkInterfacesCommand, EC2Client } from "@aws-sdk/client-ec2";
import { DescribeTasksCommand, DeregisterTaskDefinitionCommand, RegisterTaskDefinitionCommand, RunTaskCommand, StopTaskCommand } from "@aws-sdk/client-ecs";
import { isIPv4 } from "node:net";
import type { PoolClient } from "pg";
import { cfg } from "../config/config.js";
import { createECSClient } from "../config/ecsClient.js";
import { db } from "../db/db.js";
import { createOrUpdateCurrentDeployment } from "../repositories/currentDeployemntRepo.js";
import { finishDeploymentBuild, getDeployment, type OwnedDeployment } from "../repositories/deployementsRepo.js";
import { updateDeploymentUrl } from "../repositories/serviceRepo.js";
import type { Deployment } from "../types/db.js";

const container = "app";
const builder = cfg.webBuilder;
const runtime = cfg.webRuntime;
const ec2 = builder.region ? new EC2Client({ region: builder.region }) : null;

async function lockRun<T>(id: string, action: (client: PoolClient, row: Deployment) => Promise<T>) {
    const client = await db.connect();
    try {
        await client.query("BEGIN");
        const locked = await client.query<Deployment>("SELECT * FROM deployments WHERE deployment_id = $1 FOR UPDATE", [id]);
        const row = locked.rows[0];
        const result = row?.deployment_status === "deploying" ? await action(client, row) : undefined;
        await client.query("COMMIT");
        return result;
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

async function runtimeTask(run: OwnedDeployment) {
    const ecs = createECSClient(builder.region);
    const id = run.deployment_id;
    const definition = await lockRun(id, async (client, row) => {
        if (row.runtime_task_definition_arn) return row.runtime_task_definition_arn;
        if (!row.image_uri) throw new Error("Missing container image");
        const response = await ecs.send(new RegisterTaskDefinitionCommand({
            family: `cloudploy-web-${row.service_id}`,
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
        await client.query("UPDATE deployments SET runtime_task_definition_arn = $2 WHERE deployment_id = $1", [id, arn]);
        return arn;
    });
    if (!definition) return;

    return lockRun(id, async (client, row) => {
        if (row.runtime_task_arn) return row.runtime_task_arn;
        const response = await ecs.send(new RunTaskCommand({
            cluster: builder.cluster, taskDefinition: definition, launchType: "FARGATE", count: 1,
            clientToken: `runtime-${id}`, startedBy: `runtime-${id}`.slice(0, 36),
            networkConfiguration: { awsvpcConfiguration: {
                subnets: [builder.subnetId], securityGroups: [runtime.securityGroupId], assignPublicIp: "ENABLED",
            } },
        }));
        const arn = response.tasks?.[0]?.taskArn;
        if (!arn) throw new Error(response.failures?.[0]?.reason || "ECS did not start the web task");
        await client.query("UPDATE deployments SET runtime_task_arn = $2 WHERE deployment_id = $1", [id, arn]);
        return arn;
    });
}

export async function advanceWebRuntime(run: OwnedDeployment): Promise<OwnedDeployment> {
    const id = run.deployment_id;
    try {
        if (Date.now() - run.updated_at.getTime() > 5 * 60 * 1000) {
            await finishDeploymentBuild(db, id, "failed", null, null, "Web task did not become healthy in five minutes.");
        } else {
            const arn = run.runtime_task_arn ?? await runtimeTask(run);
            if (!arn) return run;
            const result = await createECSClient(builder.region).send(new DescribeTasksCommand({ cluster: builder.cluster, tasks: [arn] }));
            const task = result.tasks?.[0];
            if (task?.lastStatus === "STOPPED") {
                await finishDeploymentBuild(db, id, "failed", null, null, task.stoppedReason || "Web task stopped before publishing.");
            } else if (task?.lastStatus === "RUNNING") {
                const eni = task.attachments?.find((a) => a.type === "ElasticNetworkInterface")
                    ?.details?.find((detail) => detail.name === "networkInterfaceId")?.value;
                if (!eni || !ec2) return run;
                const response = await ec2.send(new DescribeNetworkInterfacesCommand({ NetworkInterfaceIds: [eni] }));
                const ip = response.NetworkInterfaces?.[0]?.Association?.PublicIp;
                if (!ip || !isIPv4(ip)) return run;
                const url = `http://${ip}:${runtime.port}`;
                const health = await fetch(new URL(runtime.healthPath, url), { redirect: "manual", signal: AbortSignal.timeout(3000) });
                await health.body?.cancel();
                if (!health.ok) return run;
                // Lock the service before the deployment, matching static promotion and moves.
                const client = await db.connect();
                try {
                    await client.query("BEGIN");
                    await client.query("SELECT service_id FROM services WHERE service_id = $1 FOR NO KEY UPDATE", [run.service_id]);
                    const finished = await finishDeploymentBuild(client, id, "live", null, 0, null);
                    if (finished) {
                        await client.query("UPDATE deployments SET runtime_url = $2 WHERE deployment_id = $1", [id, url]);
                        await createOrUpdateCurrentDeployment(client, run.service_id, id);
                        await updateDeploymentUrl(client, run.service_id, url);
                    }
                    await client.query("COMMIT");
                } catch (error) {
                    await client.query("ROLLBACK");
                    throw error;
                } finally {
                    client.release();
                }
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
    const { rows } = await db.query<{ deployment_id: string; runtime_task_arn: string | null; runtime_task_definition_arn: string }>(`
        SELECT d.deployment_id, d.runtime_task_arn, d.runtime_task_definition_arn
        FROM deployments d LEFT JOIN current_deployments c ON c.deployment_id = d.deployment_id
        WHERE d.runtime_task_definition_arn IS NOT NULL AND d.runtime_retired_at IS NULL
          AND d.deployment_status IN ('live', 'failed', 'cancelled') AND c.deployment_id IS NULL
        ORDER BY d.created_at LIMIT 10
    `);
    const ecs = createECSClient(builder.region);
    for (const row of rows) {
        try {
            if (row.runtime_task_arn) {
                await ecs.send(new StopTaskCommand({ cluster: builder.cluster, task: row.runtime_task_arn, reason: "CloudPloy release retired" }));
            }
            await ecs.send(new DeregisterTaskDefinitionCommand({ taskDefinition: row.runtime_task_definition_arn }));
            await db.query("UPDATE deployments SET runtime_retired_at = NOW() WHERE deployment_id = $1", [row.deployment_id]);
        } catch (error) {
            console.error(`Could not retire web task for ${row.deployment_id}`, error);
        }
    }
}

export async function refreshCurrentWebTasks() {
    if (!builder.cluster || !builder.region) return;
    const { rows } = await db.query<{ deployment_id: string; service_id: string; runtime_task_arn: string }>(`
        SELECT d.deployment_id, d.service_id, d.runtime_task_arn
        FROM deployments d JOIN current_deployments c USING (deployment_id)
        WHERE d.runtime_task_arn IS NOT NULL AND d.ecs_cluster_arn = $1
          AND (d.runtime_checked_at IS NULL OR d.runtime_checked_at < NOW() - INTERVAL '30 seconds')
        ORDER BY d.runtime_checked_at NULLS FIRST, d.deployment_id LIMIT 20
    `, [builder.cluster]);
    if (!rows.length) return;
    const ecs = createECSClient(builder.region);
    const status = await ecs.send(new DescribeTasksCommand({ cluster: builder.cluster, tasks: rows.map((row) => row.runtime_task_arn) }));
    const stopped = new Map<string, string>();
    for (const task of status.tasks ?? []) {
        if (task.taskArn && task.lastStatus === "STOPPED") stopped.set(task.taskArn, task.stoppedReason || "Web task stopped unexpectedly.");
    }
    for (const failure of status.failures ?? []) {
        if (failure.arn && failure.reason === "MISSING") stopped.set(failure.arn, "The web task is no longer available.");
    }
    for (const row of rows) {
        const reason = stopped.get(row.runtime_task_arn);
        if (!reason) {
            await db.query("UPDATE deployments SET runtime_checked_at = NOW() WHERE deployment_id = $1", [row.deployment_id]);
            continue;
        }
        const client = await db.connect();
        try {
            await client.query("BEGIN");
            await client.query("SELECT service_id FROM services WHERE service_id = $1 FOR NO KEY UPDATE", [row.service_id]);
            const removed = await client.query("DELETE FROM current_deployments WHERE service_id = $1 AND deployment_id = $2 RETURNING service_id", [row.service_id, row.deployment_id]);
            if (removed.rowCount) {
                await client.query("UPDATE deployments SET deployment_status = 'failed', error_message = $2, updated_at = NOW() WHERE deployment_id = $1", [row.deployment_id, reason]);
                await updateDeploymentUrl(client, row.service_id, null);
            }
            await client.query("COMMIT");
        } catch (error) {
            await client.query("ROLLBACK");
            throw error;
        } finally {
            client.release();
        }
    }
}
