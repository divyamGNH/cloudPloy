import { RunTaskCommand } from "@aws-sdk/client-ecs";
import { cfg } from "../../config/config.js";
import { createECSClient } from "../../config/ecsClient.js";
import { appError } from "../../errors/appError.js";
import type { Service } from "../../types/db.js";
import type { BuildConfig, EnvVar } from "../../types/serviceTypes.js";

const staticBuilderContainer = "Main";

export function builderRegion(kind: Service["type"]) {
  return kind === "static_site" ? cfg.staticBuilder.region : cfg.webBuilder.region;
}

export function ensureBuilderAvailable(kind: Service["type"]) {
  const builder = cfg.webBuilder;
  if (kind === "web_service" && (!builder.buildkitHost || !builder.cluster || !builder.taskDefinition ||
      !builder.subnetId || !builder.securityGroupId || !builder.imageRepository ||
      !cfg.webRuntime.securityGroupId || !cfg.webRuntime.executionRoleArn || !cfg.webRuntime.logGroup)) {
    throw appError("BUILDER_UNAVAILABLE");
  }
}

export async function startBuilderTask(
  service: Service,
  deploymentId: string,
  config: BuildConfig,
  commitSha: string,
  variables: EnvVar[],
) {
  const staticSite = service.type === "static_site";
  const builder = staticSite ? cfg.staticBuilder : cfg.webBuilder;
  const environment = {
    PROJECT_ID: service.project_id,
    DEPLOYMENT_ID: deploymentId,
    COMMIT_SHA: commitSha,
    PROJECT_ROOT: staticSite ? config.rootDirectory : `/${config.rootDirectory}`,
    BUILD_COMMAND: config.buildCommand,
    AWS_REGION: builder.region,
    CLOUDPLOY_BUILD_ENV: variables.length ? JSON.stringify(Object.fromEntries(variables.map(({ key, value }) => [key, value]))) : undefined,
    ...(staticSite ? {
      GIT_REPOSITORY_URL: config.githubUrl,
      STATIC_ARTIFACT_BUCKET: cfg.staticBuilder.bucket,
      PUBLISH_DIRECTORY: config.publishDirectory,
    } : {
      GITHUB_REPOSITORY_URL: config.githubUrl,
      START_COMMAND: config.startCommand,
      RUNTIME: config.runtime,
      BUILDKIT_HOST: cfg.webBuilder.buildkitHost,
      ECR_IMAGE_REPOSITORY: cfg.webBuilder.imageRepository,
    }),
  };
  const overrides = {
    containerOverrides: [{
      name: staticSite ? staticBuilderContainer : "backend-builder",
      environment: Object.entries(environment).flatMap(([name, value]) => value === undefined ? [] : [{ name, value }]),
    }],
  };
  if (JSON.stringify(overrides).length > 8192) throw appError("INVALID_REQUEST");

  return createECSClient(builder.region).send(new RunTaskCommand({
    cluster: builder.cluster,
    taskDefinition: builder.taskDefinition,
    clientToken: deploymentId,
    startedBy: deploymentId,
    launchType: "FARGATE",
    count: 1,
    networkConfiguration: { awsvpcConfiguration: {
      subnets: [builder.subnetId],
      securityGroups: [builder.securityGroupId],
      assignPublicIp: "ENABLED",
    } },
    overrides,
  }));
}

export function builderLogLocation(service: Service, taskArn: string) {
  const staticSite = service.type === "static_site";
  const group = staticSite ? cfg.staticBuilder.logGroup : cfg.webBuilder.logGroup;
  const prefix = staticSite ? "static-builder/Main" : "web-builder/backend-builder";
  return { group, stream: `${prefix}/${taskArn.split("/").at(-1)}` };
}

export { staticBuilderContainer };
