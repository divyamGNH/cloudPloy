import { type Project } from "../types/db.js";
import { type DB, query } from "@cloudploy/deployment-core/query";
import { randomUUID } from "node:crypto";

export type ProjectLock = "update" | "key_share";

export async function createProject(db: DB, userId: string, projectName: string) {

    const projectId: string = randomUUID()

    const sql = `
        INSERT INTO projects (project_id, project_name, user_id)
        VALUES ($1, $2, $3)
        RETURNING *
    `;

    const result = await query<Project>(db, sql, [projectId, projectName, userId]);
    return result.rows[0];
}

export async function getAllProjectsFromUserId(db: DB, userId: string) {
    const sql = `
        SELECT * FROM projects
        WHERE user_id = $1
        ORDER BY created_at DESC;
    `

    // Will return the whole list of projects that the user has.
    const result = await query<Project>(db, sql, [userId]);
    return result.rows;
}

export async function getProjectFromProjectId(db: DB, projectId: string, userId: string) {
    const sql = `
        SELECT * FROM projects 
        WHERE project_id = $1 AND user_id = $2;
    `

    const result = await query<Project>(db, sql, [projectId, userId]);
    return result.rows[0];
}

export async function lockOwnedProject(db: DB, projectId: string, userId: string, lock: ProjectLock) {
    const clause = lock === "update" ? "FOR UPDATE" : "FOR KEY SHARE";
    const result = await query<Project>(db, `
        SELECT * FROM projects
        WHERE project_id = $1 AND user_id = $2
        ${clause};
    `, [projectId, userId]);
    return result.rows[0];
}

export async function lockQuickDeploymentScope(db: DB, userId: string) {
    await query(db, "SELECT pg_advisory_xact_lock(hashtext($1))", [`cloudploy-quick:${userId}`]);
}

export async function getProjectByName(db: DB, userId: string, projectName: string) {
    const result = await query<Project>(db, `
        SELECT * FROM projects
        WHERE user_id = $1 AND project_name = $2
        ORDER BY created_at, project_id
        LIMIT 1;
    `, [userId, projectName]);
    return result.rows[0];
}

export async function projectHasActiveResources(db: DB, projectId: string) {
    const result = await query(db, `
        SELECT 1 FROM deployments d JOIN services s USING(service_id)
        WHERE s.project_id = $1
          AND (d.deployment_status IN ('queued', 'building', 'deploying')
            OR (d.runtime_task_definition_arn IS NOT NULL AND d.runtime_retired_at IS NULL))
        LIMIT 1;
    `, [projectId]);
    return Boolean(result.rowCount);
}

export async function deleteProject(db: DB, projectId: string, userId: string) {
    const sql = `
        DELETE FROM projects
        WHERE project_id = $1 AND user_id = $2
        RETURNING *;
    `;

    const result = await query<Project>(db, sql, [projectId, userId]);
    return result.rows[0];
}

// TODO : We will need another migration code to add a status column to the project table for "active", "paused" or "deleted" status.
