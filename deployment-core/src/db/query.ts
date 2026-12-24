import { type Pool, type PoolClient } from "pg";

export type { PoolClient } from "pg";

export type DB = Pool | PoolClient;

// for normal query calls no need to pass the executor its default db
// But for sequential queries that need a transaction pass a PoolClient in the query code 
export async function query<T>(db: DB, sql : string, params? : unknown[]) {
    const start = Date.now();
    const result = await db.query(sql,params);
    if (process.env.DEBUG_SQL === "1") {
        console.log(sql, `${Date.now() - start} ms`);
    }
    return result;
}

export async function withTransaction<T>(pool: Pool, action: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const result = await action(client);
        await client.query("COMMIT");
        return result;
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}
