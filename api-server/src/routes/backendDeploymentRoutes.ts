import express from "express";
import { getBackendDeploymentStatus, startDeployment } from "../controllers/deploymentController.js";

const router = express.Router();

router.post("/", startDeployment("web_service"));
router.post("/status", getBackendDeploymentStatus);

export default router;
