import { CloudWatchLogsClient, GetLogEventsCommand, ResourceNotFoundException } from "@aws-sdk/client-cloudwatch-logs";
import { appError } from "../../errors/appError.js";

export async function readLogEvents(region: string, group: string, stream: string, cursor?: string) {
  const logs = new CloudWatchLogsClient({ region });
  try {
    const data = await logs.send(new GetLogEventsCommand({
      logGroupName: group,
      logStreamName: stream,
      startFromHead: Boolean(cursor),
      limit: 100,
      ...(cursor ? { nextToken: cursor } : {}),
    }));
    return {
      events: (data.events ?? []).map((event) => ({ timestamp: event.timestamp, message: event.message ?? "" })),
      nextCursor: data.nextForwardToken ?? cursor ?? null,
      hasMore: Boolean(data.nextForwardToken && data.nextForwardToken !== cursor),
    };
  } catch (error) {
    if (error instanceof ResourceNotFoundException) return undefined;
    throw appError("LOGS_UNAVAILABLE", error);
  } finally {
    logs.destroy();
  }
}
