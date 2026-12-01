import express from "express";
import dotenv from "dotenv";
import cors from "cors";
import cookieParser from "cookie-parser";

import backendDeploymentRouter from "./routes/backendDeploymentRoutes.js";
import frontendDeploymentRouter from "./routes/frontendDeploymentRoutes.js";
import authRouter from "./routes/authRoutes.js";
import projectRouter from "./routes/projectRoutes.js";
import serviceRouter from "./routes/serviceRoutes.js";
import { getDeploymentDetails, getStaticDeploymentStatus } from "./controllers/deploymentController.js";
import { startDeploymentReconciler } from "./services/deploymentService.js";
import { requireAuth } from "./middlewares/auth.js"

//Add task roles in order to prevent the use to access and secret ID in the env.

// TODO : Add the config approach as we did in GO for env variables just to be safe and that is more production grade.

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;
const FRONTEND_URL = process.env.FRONTEND_URL;

app.use(express.json());
app.use(cors({
  origin: FRONTEND_URL,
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

// Older static builders still call this endpoint. Status comes from ECS instead.
app.post("/deploymentComplete", (_req, res) => res.sendStatus(204));

app.listen(PORT, () => {
  startDeploymentReconciler();
  console.log(`Server running on PORT:${PORT}`);
});
