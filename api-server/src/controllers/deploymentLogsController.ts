import { CloudWatchLogsClient, GetLogEventsCommand, ResourceNotFoundException } from "@aws-sdk/client-cloudwatch-logs";
import type { Request, Response } from "express";
import { cfg } from "../config/config.js";
import { db } from "../db/db.js";
import { getOwnedDeployment } from "../repositories/deployementsRepo.js";

export async function getDeploymentLogs(req: Request<{ deploymentId: string }>, res: Response) {
    if (!req.auth) return res.sendStatus(401);
    const run = await getOwnedDeployment(db, req.params.deploymentId, req.auth.userId);
    if (!run) return res.status(404).json({ error: "Deployment not found." });
    const runtime = req.query.phase === "runtime";
    const staticSite = run.service_type === "static_site";
    const builder = staticSite ? cfg.staticBuilder : cfg.webBuilder;
    const task = runtime ? run.runtime_task_arn : run.ecs_task_arn;
    const group = runtime ? cfg.webRuntime.logGroup : run.build_log_group ??
        (run.ecs_cluster_arn === builder.cluster ? builder.logGroup : undefined);
    const prefix = runtime ? "web-runtime/app" : staticSite ? "static-builder/Main" : "web-builder/backend-builder";
    const stream = !runtime && run.build_log_stream ? run.build_log_stream : task && `${prefix}/${task.split("/").at(-1)}`;
    const cursor = typeof req.query.cursor === "string" && req.query.cursor.length <= 4096 ? req.query.cursor : undefined;
    const empty = { events: [], nextCursor: cursor ?? null, hasMore: false, configured: Boolean(group) };
    if (!group || !task || !stream) return res.json(empty);

    const logs = new CloudWatchLogsClient({ region: task.split(":")[3] || builder.region });
    try {
        const data = await logs.send(new GetLogEventsCommand({
            logGroupName: group, logStreamName: stream, startFromHead: Boolean(cursor), limit: 100,
            ...(cursor ? { nextToken: cursor } : {}),
        }));
        return res.json({
            configured: true,
            events: (data.events ?? []).map((event) => ({ timestamp: event.timestamp, message: event.message ?? "" })),
            nextCursor: data.nextForwardToken ?? cursor ?? null,
            hasMore: Boolean(data.nextForwardToken && data.nextForwardToken !== cursor),
        });
    } catch (error) {
        if (error instanceof ResourceNotFoundException) return res.json(empty);
        console.error(`Unable to read deployment logs for ${run.deployment_id}`, error);
        return res.status(503).json({ error: "CloudWatch logs are unavailable for this deployment." });
    } finally {
        logs.destroy();
    }
}
