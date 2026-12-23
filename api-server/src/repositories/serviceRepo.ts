import { type Service } from "../types/db.js";
import { type DB, query } from "../db/query.js";
import { randomUUID } from "node:crypto";

export async function createNewService(
    db: DB,
    serviceName: string,
    type: string,
    serviceStatus: string,
    projectId: string
) {
    const serviceId = randomUUID();

    const sql = `
        INSERT INTO services(service_id, service_name, type, service_status, project_id)
        VALUES ($1, $2, $3, $4, $5)
        RETURNING *;
    `;

    const result = await query<Service>(db, sql, [
        serviceId,
        serviceName,
        type,
        serviceStatus,
        projectId
    ]);

    return result.rows[0];
}

export async function getAllServices(db: DB, projectId: string) {
    const sql = `
        SELECT *
        FROM services
        WHERE project_id = $1
        ORDER BY created_at DESC;
    `;

    const result = await query<Service>(db, sql, [projectId]);
    return result.rows;
}

export async function getProjectServiceSummaries(db: DB, projectId: string, userId: string, serviceId?: string) {
    const result = await query(db, `
        SELECT s.*, p.project_name, c.deployment_id AS current_deployment_id,
               COALESCE(ss.github_url, ws.github_url) AS repository_url,
               COALESCE(ss.branch, ws.branch) AS branch,
               COALESCE(ss.root_directory, ws.root_directory) AS root_directory,
               COALESCE(ss.build_command, ws.build_command) AS build_command,
               ss.publish_directory, ws.start_command, ws.language,
               latest.deployment_id AS latest_deployment_id,
               latest.deployment_status AS latest_deployment_status
        FROM services s
        JOIN projects p ON p.project_id = s.project_id
        LEFT JOIN current_deployments c USING (service_id)
        LEFT JOIN static_sites ss ON ss.service_id = s.service_id AND s.type = 'static_site'
        LEFT JOIN web_services ws ON ws.service_id = s.service_id AND s.type = 'web_service'
        LEFT JOIN LATERAL (
            SELECT deployment_id, deployment_status, created_at
            FROM deployments
            WHERE service_id = s.service_id
            ORDER BY created_at DESC, deployment_id DESC
            LIMIT 1
        ) latest ON true
        WHERE s.project_id = $1 AND p.user_id = $2
          AND ($3::text IS NULL OR s.service_id = $3)
        ORDER BY s.created_at DESC, s.service_id;
    `, [projectId, userId, serviceId ?? null]);
    return result.rows;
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

export async function getOwnedService(db: DB, serviceId: string, userId: string) {
    const result = await query<Service>(db, `
        SELECT s.* FROM services s JOIN projects p USING(project_id)
        WHERE s.service_id = $1 AND p.user_id = $2;
    `, [serviceId, userId]);
    return result.rows[0];
}

export async function getServiceByProjectAndName(db: DB, projectId: string, serviceName: string) {
    const result = await query<Service>(db, `
        SELECT * FROM services
        WHERE project_id = $1 AND service_name = $2;
    `, [projectId, serviceName]);
    return result.rows[0];
}

export async function lockOwnedService(db: DB, serviceId: string, userId: string) {
    const result = await query<Service>(db, `
        SELECT s.* FROM services s JOIN projects p USING(project_id)
        WHERE s.service_id = $1 AND p.user_id = $2
        FOR UPDATE OF s FOR KEY SHARE OF p;
    `, [serviceId, userId]);
    return result.rows[0];
}

export async function lockService(db: DB, serviceId: string) {
    const result = await query<Service>(db, `
        SELECT * FROM services
        WHERE service_id = $1
        FOR NO KEY UPDATE;
    `, [serviceId]);
    return result.rows[0];
}

export async function moveServiceToProject(db: DB, serviceId: string, projectId: string) {
    const result = await query<Service>(db, `
        UPDATE services
        SET project_id = $1, updated_at = NOW()
        WHERE service_id = $2
        RETURNING *;
    `, [projectId, serviceId]);
    return result.rows[0];
}

export async function updateServiceName(db: DB, serviceId: string, name: string) {
    const sql = `
        UPDATE services
        SET service_name = $1
        WHERE service_id = $2
        RETURNING *;
    `;

    const result = await query<Service>(db, sql, [name, serviceId]);
    return result.rows[0];
}

// Toggle service status between active, paused and deleted.
export async function changeServiceStatus(db: DB, serviceId: string, status: string) {
    const sql = `
        UPDATE services
        SET service_status = $1
        WHERE service_id = $2
        RETURNING *;
    `;

    const result = await query<Service>(db, sql, [status, serviceId]);
    return result.rows[0];
}

export async function deleteService(db: DB, serviceId: string) {
    const sql = `
        DELETE FROM services
        WHERE service_id = $1
        RETURNING *;
    `;

    const result = await query<Service>(db, sql, [serviceId]);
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
