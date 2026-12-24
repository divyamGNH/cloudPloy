import { Pool } from "pg";

export type { Pool } from "pg";

export function createPool(connectionString: string) {
    return new Pool({ connectionString, max: 10, min: 5, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000 });
}
