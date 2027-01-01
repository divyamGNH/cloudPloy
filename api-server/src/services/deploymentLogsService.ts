import { cfg } from "../config/config.js";
import { db } from "../db/db.js";
import { appError } from "../errors/appError.js";
import { readBuildLogPage } from "../infra/clickhouse/logReader.js";
import { readLogEvents } from "../infra/cloudwatch/logReader.js";
import { getOwnedDeployment } from "@cloudploy/deployment-core/deployementsRepo";

const ranges = { "15m": 15, "30m": 30, "1h": 60, "24h": 1440 };
type HistoryCursor = { to: number; timestamp: number; id: string; deploymentId: string; range: string };

async function requireOwnedDeployment(userId: string, deploymentId: string) {
  const run = await getOwnedDeployment(db, deploymentId, userId);
  if (!run) throw appError("DEPLOYMENT_NOT_FOUND");
  return run;
}

export async function getBuildLogSource(userId: string, deploymentId: string) {
  const run = await requireOwnedDeployment(userId, deploymentId);
  const accountId = run.ecs_task_arn?.split(":")[4];
  const logGroup = run.build_log_group;
  const logStream = run.build_log_stream;
  return accountId && logGroup && logStream ? { accountId, logGroup, logStream } : undefined;
}

function readCursor(cursor: string, deploymentId: string, range: string): HistoryCursor {
  try {
    const value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as HistoryCursor;
    if (
      value.deploymentId === deploymentId && value.range === range &&
      Number.isSafeInteger(value.to) && value.to > 0 && value.to <= Date.now() &&
      Number.isSafeInteger(value.timestamp) && value.timestamp >= 0 && value.timestamp <= value.to &&
      typeof value.id === "string" && value.id.length > 0 && value.id.length <= 256
    ) return value;
  } catch {
    // Malformed and mismatched cursors have the same response.
  }
  throw appError("INVALID_REQUEST");
}

export async function getDeploymentLogs(
  userId: string,
  deploymentId: string,
  phase: "build" | "runtime",
  cursor: string | undefined,
  range: string,
) {
  const run = await requireOwnedDeployment(userId, deploymentId);
  if (phase === "runtime") {
    const group = cfg.webRuntime.logGroup;
    const task = run.runtime_task_arn;
    const empty = { configured: Boolean(group), events: [], nextCursor: cursor ?? null, hasMore: false };
    if (!group || !task) return empty;
    const page = await readLogEvents(
      task.split(":")[3] || cfg.webBuilder.region, group, `web-runtime/app/${task.split("/").at(-1)}`, cursor,
    );
    return page ? { configured: true, ...page } : empty;
  }

  if (!Object.hasOwn(ranges, range)) throw appError("INVALID_REQUEST");
  if (!cfg.clickhouseDsn) throw appError("LOGS_UNAVAILABLE");
  const before = cursor ? readCursor(cursor, deploymentId, range) : undefined;
  const to = before?.to ?? Date.now();
  const from = to - ranges[range as keyof typeof ranges] * 60_000;
  try {
    const { events, hasMore } = await readBuildLogPage(cfg.clickhouseDsn, deploymentId, from, to, before);
    const last = events.at(-1);
    const nextCursor = hasMore && last
      ? Buffer.from(JSON.stringify({ to, timestamp: last.timestamp, id: last.id, deploymentId, range })).toString("base64url")
      : null;
    return { configured: true, events, nextCursor, hasMore };
  } catch (error) {
    throw appError("LOGS_UNAVAILABLE", error);
  }
}
