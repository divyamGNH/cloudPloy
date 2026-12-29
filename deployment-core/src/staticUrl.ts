import type { OwnedDeployment } from "./repositories/deployementsRepo.js";

export function staticUrl(deployment: OwnedDeployment, deploymentUrlTemplate?: string) {
  const template = deploymentUrlTemplate ?? "http://{project}.{deployment}.localhost:8000";
  const publishedProject = deployment.s3_artifact_uri?.match(/\/outputs\/Project:([^/]+)\/Deployment:/)?.[1];
  return template.replaceAll("{project}", publishedProject ?? deployment.project_id)
    .replaceAll("{deployment}", deployment.deployment_id);
}
