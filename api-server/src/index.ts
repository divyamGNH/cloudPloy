import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { cfg } from "./config/config.js";

import backendDeploymentRouter from "./routes/backendDeploymentRoutes.js";
import frontendDeploymentRouter from "./routes/frontendDeploymentRoutes.js";
import authRouter from "./routes/authRoutes.js";
import projectRouter from "./routes/projectRoutes.js";
import serviceRouter from "./routes/serviceRoutes.js";
import { getDeploymentDetails, getStaticDeploymentStatus } from "./controllers/deploymentController.js";
import { getDeploymentLogs, streamDeploymentLogs } from "./controllers/deploymentLogsController.js";
import { githubPush } from "./controllers/githubPushController.js";
import { startGithubPushWorker } from "./jobs/githubPushWorker.js";
import { requireAuth } from "./middlewares/auth.js"
import { errorHandler, notFoundHandler } from "./middlewares/errorHandler.js";
import { createLogSubscriber } from "./infra/redis/logSubscriber.js";

const app = express();

app.post("/webhooks/github/:serviceId", express.raw({ type: "application/json", limit: "1mb" }), githubPush);
app.use(express.json());
app.use(cors({
  origin: cfg.server.frontendOrigin,
  credentials: true
}));
app.use(cookieParser());

app.use("/auth", authRouter);
app.use("/backend-deploy", requireAuth, backendDeploymentRouter);
app.use("/deploy", requireAuth, frontendDeploymentRouter);
app.use("/project", requireAuth, projectRouter)
app.use("/service", requireAuth, serviceRouter);

app.get("/deploymentStatus", requireAuth, getStaticDeploymentStatus);
app.get("/deployments/:deploymentId", requireAuth, getDeploymentDetails);
app.get("/deployments/:deploymentId/logs", requireAuth, getDeploymentLogs);
const logSubscriber = cfg.redisUrl ? await createLogSubscriber(cfg.redisUrl) : undefined;
app.get("/deployments/:deploymentId/logs/stream", requireAuth, streamDeploymentLogs(logSubscriber));

// Older static builders still call this endpoint. Status comes from ECS instead.
app.post("/deploymentComplete", (_req, res) => res.sendStatus(204));

app.use(notFoundHandler);
app.use(errorHandler);

app.listen(cfg.server.port, () => {
  startGithubPushWorker();
  console.log(`Server running on PORT:${cfg.server.port}`);
});
