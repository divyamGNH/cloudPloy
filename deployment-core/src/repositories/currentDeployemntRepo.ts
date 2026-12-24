import { type CurrentDeployment } from "../types/db.js";
import { type DB, query } from "../db/query.js";

// Create a new current deployment record for a deployment.
export async function createOrUpdateCurrentDeployment(db: DB, serviceId: string, deploymentId: string) {
    const sql = `
        INSERT INTO current_deployments(service_id, deployment_id)
        VALUES ($1, $2)
        ON CONFLICT (service_id)
        DO UPDATE
        SET deployment_id = EXCLUDED.deployment_id,
            updated_at = NOW()
        RETURNING *;
    `;

    const result = await query<CurrentDeployment>(db, sql, [serviceId, deploymentId]);
    return result.rows[0];
}

// Update the current deployment to the latest deployment id.
export async function getCurrentDeployment(db: DB, serviceId: string) {
    const sql = `
        SELECT * FROM current_deployments
        WHERE service_id = $1
    `;

    const result = await query<CurrentDeployment>(db, sql, [serviceId]);
    return result.rows[0];
}

export async function removeCurrentDeployment(db: DB, serviceId: string, deploymentId?: string) {
    const result = await query<CurrentDeployment>(db, `
        DELETE FROM current_deployments
        WHERE service_id = $1 AND ($2::text IS NULL OR deployment_id = $2)
        RETURNING *;
    `, [serviceId, deploymentId ?? null]);
    return result.rows[0];
}

export async function hasNewerCurrentDeployment(db: DB, serviceId: string, candidateDeploymentId: string) {
    const result = await query(db, `
        SELECT 1 FROM current_deployments c
        JOIN deployments d USING(deployment_id)
        JOIN deployments candidate ON candidate.deployment_id = $2
        WHERE c.service_id = $1
          AND (d.created_at, d.deployment_id) > (candidate.created_at, candidate.deployment_id)
        LIMIT 1;
    `, [serviceId, candidateDeploymentId]);
    return Boolean(result.rowCount);
}
