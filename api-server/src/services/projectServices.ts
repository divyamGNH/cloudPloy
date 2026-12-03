import * as projectRepository from "../repositories/projectRepo.js";
import { db } from "../db/db.js";

export async function createProject(userId: string, projectName: string) {
    return await projectRepository.createProject(db, userId, projectName);
}

export async function getAllProjects(userId: string) {
    return await projectRepository.getAllProjectsFromUserId(db, userId);
}

export async function getProject(projectId: string, userId: string) {
    return await projectRepository.getProjectFromProjectId(db, projectId, userId);
}

export async function deleteProject(projectId: string, userId: string) {
    const client = await db.connect();
    try {
        await client.query("BEGIN");
        const owned = await client.query("SELECT project_id FROM projects WHERE project_id = $1 AND user_id = $2 FOR UPDATE", [projectId, userId]);
        const busy = owned.rowCount && (await client.query(`
            SELECT 1 FROM deployments d JOIN services s USING(service_id)
            WHERE s.project_id = $1 AND (d.deployment_status IN ('queued', 'building', 'deploying')
              OR (d.runtime_task_definition_arn IS NOT NULL AND d.runtime_retired_at IS NULL)) LIMIT 1
        `, [projectId])).rowCount;
        const project = owned.rowCount && !busy ? await projectRepository.deleteProject(client, projectId, userId) : undefined;
        await client.query("COMMIT");
        return { project, busy: Boolean(busy) };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}
