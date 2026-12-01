import express from "express";
import { startDeployment } from "../controllers/deploymentController.js";

const router = express.Router();

router.post("/", startDeployment("static_site"));

export default router;
