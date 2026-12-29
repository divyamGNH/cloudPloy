import "dotenv/config";
import { readDeploymentConfig } from "@cloudploy/deployment-core/config";
import { createPool } from "@cloudploy/deployment-core/pool";

export const cfg = readDeploymentConfig(process.env);
const queueUrl = process.env.DEPLOYMENT_QUEUE_URL?.trim();
if (!queueUrl) throw new Error("DEPLOYMENT_QUEUE_URL is required");
export const queue = { url: queueUrl, region: process.env.DEPLOYMENT_QUEUE_REGION?.trim() || cfg.staticBuilder.region };
export const db = createPool(cfg.databaseUrl);
