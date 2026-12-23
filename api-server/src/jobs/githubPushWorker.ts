import { cfg } from "../config/config.js";
import { db } from "../db/db.js";
import { AppError } from "../errors/appError.js";
import { claimNextGithubPushDelivery, finishGithubPushDelivery } from "../repositories/githubPushRepo.js";
import { deployFromGithubPush } from "../services/deploymentService.js";

export function startGithubPushWorker() {
  if (!cfg.github.webhookSecret || !cfg.github.webhookOrigin) return;
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      const delivery = await claimNextGithubPushDelivery(db);
      if (!delivery) return;
      try {
        await deployFromGithubPush({
          userId: delivery.user_id,
          serviceId: delivery.service_id,
          projectId: delivery.project_id,
          kind: delivery.type,
          expectedCommit: delivery.commit_sha,
        });
      } catch (error) {
        if (!(error instanceof AppError) || error.code === "SERVICE_BUSY" || error.status >= 500) {
          console.error(`Could not process push delivery ${delivery.delivery_id}`, error);
          return;
        }
      }
      await finishGithubPushDelivery(db, delivery.service_id, delivery.delivery_id);
    } catch (error) {
      console.error("GitHub delivery worker failed", error);
    } finally {
      busy = false;
    }
  }, 5000);
  timer.unref();
}
