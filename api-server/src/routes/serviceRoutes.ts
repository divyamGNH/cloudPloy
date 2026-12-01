import express from "express";
import * as serviceController from "../controllers/serviceController.js"
import { listServiceDeployments } from "../controllers/deploymentController.js";

const router = express.Router();

router.post("/new-web-service", serviceController.createNewWebService);
router.post("/new-static-site", serviceController.createNewStaticSite);
router.get("/project/:projectId", serviceController.getProjectServices);
router.get("/:serviceId/deployments", listServiceDeployments);

export default router;
