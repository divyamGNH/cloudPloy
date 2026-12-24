import { type DB, query } from "../db/query.js";
import type { Service } from "../types/db.js";

export async function lockService(db: DB, serviceId: string) {
    const result = await query<Service>(db, `
        SELECT * FROM services
        WHERE service_id = $1
        FOR NO KEY UPDATE;
    `, [serviceId]);
    return result.rows[0];
}

export async function updateDeploymentUrl(db: DB, serviceId: string, deploymentUrl: string | null) {
    const sql = `
        UPDATE services
        SET deployment_url = $1
        WHERE service_id = $2
        RETURNING *;
    `;

    const result = await query<Service>(db, sql, [deploymentUrl, serviceId]);
    return result.rows[0];
}

export async function getService(db: DB, serviceId: string) {
    const sql = `
        SELECT *
        FROM services
        WHERE service_id = $1;
    `;

    const result = await query<Service>(db, sql, [serviceId]);
    return result.rows[0];
}
