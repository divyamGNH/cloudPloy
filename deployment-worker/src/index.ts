import { db } from "./config.js";
import { startDeploymentReconciler } from "./deploymentReconciler.js";
import { runDeploymentQueue } from "./deploymentQueue.js";

const shutdown = new AbortController();
process.once("SIGINT", () => shutdown.abort());
process.once("SIGTERM", () => shutdown.abort());

const stopReconciler = startDeploymentReconciler();
try {
    await runDeploymentQueue(shutdown.signal);
} finally {
    await stopReconciler();
    await db.end();
}
