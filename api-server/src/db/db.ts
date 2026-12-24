import { createPool, type Pool } from "@cloudploy/deployment-core/pool";
import { cfg } from "../config/config.js";

export const db: Pool = createPool(cfg.databaseUrl);
