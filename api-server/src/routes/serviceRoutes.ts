import express from "express";
import * as serviceController from "../controllers/serviceController.js"
import { listServiceDeployments } from "../controllers/deploymentController.js";
import { githubHookSettings } from "../controllers/githubPushController.js";

const router = express.Router();

router.post("/new-web-service", serviceController.createAndDeploy("web_service"));
router.post("/new-static-site", serviceController.createAndDeploy("static_site"));
router.get("/project/:projectId", serviceController.getProjectServices);
router.get("/project/:projectId/activity", serviceController.getProjectActivity);
router.get("/project/:projectId/services/:serviceId", serviceController.getProjectService);
router.post("/project/:projectId/services/:serviceId/deployments", serviceController.deployProjectService);
router.post("/project/:projectId/services/:serviceId/stop", serviceController.stopProjectWebService);
router.put("/project/:projectId/services/:serviceId/settings", serviceController.updateProjectServiceSettings);
router.get("/project/:projectId/services/:serviceId/build-variables", serviceController.getProjectServiceBuildVariables);
router.get("/project/:projectId/services/:serviceId/github-hook", githubHookSettings);
router.put("/project/:projectId/services/:serviceId/github-hook", githubHookSettings);
router.post("/project/:projectId/services/:serviceId/move", serviceController.moveProjectService);
router.get("/:serviceId/deployments", listServiceDeployments);

export default router;
