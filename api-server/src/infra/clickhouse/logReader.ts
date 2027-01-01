type LogPosition = { timestamp: number; id: string };
type LogRow = LogPosition & { message: string };

export async function readBuildLogPage(
  dsn: string,
  deploymentId: string,
  from: number,
  to: number,
  before?: LogPosition,
) {
  const endpoint = new URL(dsn);
  const credentials = Buffer.from(
    `${decodeURIComponent(endpoint.username)}:${decodeURIComponent(endpoint.password)}`,
  ).toString("base64");
  endpoint.search = "";
  endpoint.searchParams.set("database", decodeURIComponent(endpoint.pathname.slice(1)) || "default");
  endpoint.username = "";
  endpoint.password = "";
  endpoint.pathname = "/";
  endpoint.searchParams.set("param_deployment", deploymentId);
  endpoint.searchParams.set("param_from", String(from));
  endpoint.searchParams.set("param_to", String(to));
  if (before) {
    endpoint.searchParams.set("param_before_time", String(before.timestamp));
    endpoint.searchParams.set("param_before_id", before.id);
  }

  const pageSize = 100;
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { Authorization: `Basic ${credentials}`, "Content-Type": "text/plain" },
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
    body: `
      SELECT event_id AS id, toUnixTimestamp64Milli(event_time) AS timestamp, message
      FROM deployment_logs FINAL
      WHERE deployment_id = {deployment:UUID} AND phase = 'build'
        AND event_time >= fromUnixTimestamp64Milli({from:Int64})
        AND event_time <= fromUnixTimestamp64Milli({to:Int64})
        ${before ? "AND (event_time, event_id) < (fromUnixTimestamp64Milli({before_time:Int64}), {before_id:String})" : ""}
      ORDER BY event_time DESC, event_id DESC
      LIMIT ${pageSize + 1}
      FORMAT JSON
    `,
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`ClickHouse returned HTTP ${response.status}`);
  }

  const { data } = await response.json() as { data: (Omit<LogRow, "timestamp"> & { timestamp: number | string })[] };
  const events = data.slice(0, pageSize).map((row) => ({ ...row, timestamp: Number(row.timestamp) }));
  return { events, hasMore: data.length > pageSize };
}
