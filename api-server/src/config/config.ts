import "dotenv/config";
import { getEnvironmentConfig } from "./getEnvironment.js";

// Load once during startup, before the database pool and HTTP listener are created.
export const cfg = getEnvironmentConfig(process.env);
