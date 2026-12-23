import { db } from "../db/db.js";
import * as runs from "../repositories/deployementsRepo.js";
import { reconcileDeployment } from "../services/deploymentReconciliationService.js";
import { refreshCurrentWebTasks, retireUnusedWebTasks } from "../services/webRuntime.js";

// Poll persisted deployments so API restarts do not lose build progress.
export function startDeploymentReconciler() {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const deployments = await runs.getRunningDeployments(db);
      for (const deployment of deployments) {
        try {
          await reconcileDeployment(deployment);
        } catch (error) {
          console.error(`Could not refresh deployment ${deployment.deployment_id}:`, error);
        }
      }
      const maintenance = await Promise.allSettled([refreshCurrentWebTasks(), retireUnusedWebTasks()]);
      for (const result of maintenance) {
        if (result.status === "rejected") console.error("Web runtime maintenance failed:", result.reason);
      }
    } catch (error) {
      console.error("Could not read active deployments:", error);
    } finally {
      running = false;
    }
  }, 15_000);
  timer.unref();
}
