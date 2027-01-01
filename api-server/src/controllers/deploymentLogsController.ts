import type { Request, Response } from "express";
import * as deploymentLogsService from "../services/deploymentLogsService.js";
import { requireUserId } from "./controllerUtils.js";
import type { createLogSubscriber } from "../infra/redis/logSubscriber.js";
import { appError } from "../errors/appError.js";

type LogSubscriber = Awaited<ReturnType<typeof createLogSubscriber>>;

export function streamDeploymentLogs(logSubscriber: LogSubscriber | undefined) {
  return async (req: Request<{ deploymentId: string }>, res: Response) => {
    const source = await deploymentLogsService.getBuildLogSource(requireUserId(req), req.params.deploymentId);
    if (!source || !logSubscriber) throw appError("LOGS_UNAVAILABLE");
    if (res.destroyed) return;

    res.set({
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    });

    let closed = false;
    let unsubscribe: (() => Promise<unknown>) | undefined;
    let heartbeat: ReturnType<typeof setInterval> | undefined;

    async function removeListener() {
      const remove = unsubscribe;
      unsubscribe = undefined;
      try {
        await remove?.();
      } catch (error) {
        console.error("Failed to unsubscribe from deployment logs", error);
      }
    }

    function send(frame: string) {
      if (closed || res.destroyed || res.writableEnded) return;
      // Stop buffering if the browser cannot keep up.
      if (res.writableLength + Buffer.byteLength(frame) > 2 * 1024 * 1024) {
        res.destroy();
        return;
      }
      res.write(frame);
    }

    res.once("close", () => {
      closed = true;
      clearInterval(heartbeat);
      void removeListener();
    });

    try {
      unsubscribe = await logSubscriber.subscriber(source, (message) => {
        const data = message.split(/\r\n|[\r\n]/).map((line) => `data: ${line}`).join("\n");
        send(`event: logs\n${data}\n\n`);
      });
      if (closed || res.destroyed) {
        await removeListener();
        return;
      }
      send("event: ready\ndata: {}\n\n");
      heartbeat = setInterval(() => send(": heartbeat\n\n"), 15_000);
    } catch (error) {
      if (closed || res.destroyed) return;
      if (!res.headersSent) {
        res.removeHeader("Content-Type");
        throw appError("LOGS_UNAVAILABLE", error);
      }
      console.error("Deployment log stream failed", error);
      res.end();
    }
  };
}

export async function getDeploymentLogs(req: Request<{ deploymentId: string }>, res: Response) {
  const phase = req.query.phase === "runtime" ? "runtime" : "build";
  const { cursor, range = "1h" } = req.query;
  if (typeof range !== "string" || (cursor !== undefined && (typeof cursor !== "string" || cursor.length > 4096))) {
    throw appError("INVALID_REQUEST");
  }
  const logs = await deploymentLogsService.getDeploymentLogs(
    requireUserId(req),
    req.params.deploymentId,
    phase,
    cursor,
    range,
  );
  return res.json(logs);
}
