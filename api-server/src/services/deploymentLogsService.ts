import { cfg } from "../config/config.js";
import { db } from "../db/db.js";
import { appError } from "../errors/appError.js";
import { readLogEvents } from "../infrastructure/cloudwatch/logReader.js";
import { getOwnedDeployment } from "@cloudploy/deployment-core/deployementsRepo";

export async function getDeploymentLogs(
  userId: string,
  deploymentId: string,
  phase: "build" | "runtime",
  cursor?: string,
) {
  const run = await getOwnedDeployment(db, deploymentId, userId);
  if (!run) throw appError("DEPLOYMENT_NOT_FOUND");
  const runtime = phase === "runtime";
  const staticSite = run.service_type === "static_site";
  const builder = staticSite ? cfg.staticBuilder : cfg.webBuilder;
  const task = runtime ? run.runtime_task_arn : run.ecs_task_arn;
  const group = runtime ? cfg.webRuntime.logGroup : run.build_log_group ??
    (run.ecs_cluster_arn === builder.cluster ? builder.logGroup : undefined);
  const prefix = runtime ? "web-runtime/app" : staticSite ? "static-builder/Main" : "web-builder/backend-builder";
  const stream = !runtime && run.build_log_stream ? run.build_log_stream : task && `${prefix}/${task.split("/").at(-1)}`;
  const empty = { configured: Boolean(group), events: [], nextCursor: cursor ?? null, hasMore: false };
  if (!group || !task || !stream) return empty;
  const page = await readLogEvents(task.split(":")[3] || builder.region, group, stream, cursor);
  return page ? { configured: true, ...page } : empty;
}
