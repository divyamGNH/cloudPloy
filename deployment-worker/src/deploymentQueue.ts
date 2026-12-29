import { DeleteMessageCommand, ReceiveMessageCommand, SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import { setTimeout } from "node:timers/promises";
import { getSavedBuildConfig } from "@cloudploy/deployment-core/buildSettings";
import { withTransaction } from "@cloudploy/deployment-core/query";
import { finishDeploymentBuild, lockDeployment, saveDeploymentEcsTask } from "@cloudploy/deployment-core/deployementsRepo";
import { getEnvironmentVariables } from "@cloudploy/deployment-core/environmentVariablesRepo";
import { getService } from "@cloudploy/deployment-core/serviceRuntimeRepo";
import { builderLogLocation, startBuilderTask } from "./builderTask.js";
import { db, queue } from "./config.js";

const sqs = new SQSClient({ region: queue.region });
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const maxLaunchAttempts = 5;

async function dispatchNext(signal: AbortSignal) {
    return withTransaction(db, async (client) => {
        const { rows } = await client.query<{ deployment_id: string }>(`
            SELECT deployment_id FROM deployments
            WHERE deployment_status = 'queued' AND build_dispatched_at IS NULL
            ORDER BY created_at, deployment_id LIMIT 1 FOR UPDATE SKIP LOCKED
        `);
        const row = rows[0];
        if (!row) return false;
        await sqs.send(new SendMessageCommand({
            QueueUrl: queue.url,
            MessageBody: JSON.stringify({ deploymentId: row.deployment_id }),
        }), { abortSignal: signal });
        await client.query("UPDATE deployments SET build_dispatched_at = NOW() WHERE deployment_id = $1", [row.deployment_id]);
        return true;
    });
}

async function launch(deploymentId: string, attempts: number) {
    const exhaustion = await withTransaction(db, async (client) => {
        const run = await lockDeployment(client, deploymentId);
        if (run?.deployment_status !== "queued") return;
        const service = await getService(client, run.service_id);
        const config = service && await getSavedBuildConfig(client, service);
        if (!service || !config) {
            await finishDeploymentBuild(client, deploymentId, "failed", null, null, "Build settings are missing.");
            return;
        }
        const variables = (await getEnvironmentVariables(client, service.service_id))
            .map(({ env_key, env_val }) => ({ key: env_key, value: env_val }));
        const task = await startBuilderTask(service, deploymentId, config, run.commit_sha, variables)
            .then((result) => {
                const task = result.tasks?.[0];
                if (!task?.taskArn || !task.clusterArn) throw new Error(result.failures?.[0]?.reason || "ECS returned no builder task");
                return { taskArn: task.taskArn, clusterArn: task.clusterArn };
            })
            .catch(async (error: unknown) => {
                if (attempts < maxLaunchAttempts) throw error;
                await finishDeploymentBuild(client, deploymentId, "failed", null, null, "ECS could not start the builder.");
                return undefined;
            });
        if (!task) return true;
        const { group, stream } = builderLogLocation(service, task.taskArn);
        await saveDeploymentEcsTask(client, deploymentId, task.taskArn, task.clusterArn, group, group ? stream : undefined);
        return false;
    });
    if (exhaustion) throw new Error("Builder launch retries exhausted");
}

function decodeDeploymentId(body: string | undefined) {
    const message: unknown = JSON.parse(body ?? "null");
    if (!message || typeof message !== "object" || !("deploymentId" in message) ||
        typeof message.deploymentId !== "string" || !uuid.test(message.deploymentId)) {
        throw new Error("Invalid deployment queue message");
    }
    return message.deploymentId;
}

async function consumeNext(signal: AbortSignal) {
    const { Messages } = await sqs.send(new ReceiveMessageCommand({
        QueueUrl: queue.url, WaitTimeSeconds: 20, VisibilityTimeout: 90,
        MaxNumberOfMessages: 1, MessageSystemAttributeNames: ["ApproximateReceiveCount"],
    }), { abortSignal: signal });
    const message = Messages?.[0];
    if (!message?.ReceiptHandle || signal.aborted) return true;
    await launch(decodeDeploymentId(message.Body), Number(message.Attributes?.ApproximateReceiveCount ?? 1));
    await sqs.send(new DeleteMessageCommand({ QueueUrl: queue.url, ReceiptHandle: message.ReceiptHandle }));
    return true;
}

async function runLoop(signal: AbortSignal, action: (signal: AbortSignal) => Promise<boolean>, name: string) {
    while (!signal.aborted) {
        try {
            if (await action(signal)) continue;
        } catch (error) {
            if (!signal.aborted) console.error(`${name} failed:`, error);
        }
        await setTimeout(2_000, undefined, { signal }).catch((error: unknown) => {
            if (!signal.aborted) throw error;
        });
    }
}

export async function runDeploymentQueue(signal: AbortSignal) {
    try {
        await Promise.all([
            runLoop(signal, dispatchNext, "Deployment dispatch"),
            runLoop(signal, consumeNext, "Deployment processing"),
        ]);
    } finally {
        sqs.destroy();
    }
}
