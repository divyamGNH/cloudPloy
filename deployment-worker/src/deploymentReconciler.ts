import { db } from "./config.js";
import { withTransaction } from "@cloudploy/deployment-core/query";
import * as runs from "@cloudploy/deployment-core/deployementsRepo";
import { reconcileDeployment } from "./deploymentReconciliationService.js";
import { refreshCurrentWebTasks, retireUnusedWebTasks } from "./webRuntime.js";

// Poll persisted deployments so worker restarts do not lose build progress.
export function startDeploymentReconciler() {
  let active: Promise<void> | undefined;
  async function reconcile() {
    try {
      await withTransaction(db, async (client) => {
        const { rows } = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_xact_lock(59210421) AS locked");
        if (!rows[0]?.locked) return;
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
      });
    } catch (error) {
      console.error("Could not read active deployments:", error);
    }
  }
  const timer = setInterval(() => {
    active ??= reconcile().finally(() => { active = undefined; });
  }, 15_000);
  return async () => {
    clearInterval(timer);
    await active;
  };
}
