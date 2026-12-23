import { type Deployment, type DeploymentStatus, type ServiceType } from "../types/db.js";
import { type DB, query } from "../db/query.js";
import { randomUUID } from "node:crypto";

// Create new deployment.
export async function createNewDeployment(db: DB, serviceId: string, imageUri: string | null, commitSha: string, deploymentStatus: DeploymentStatus) {
    const deploymentId = randomUUID();
    const startedAt = deploymentStatus === "queued" ? null : new Date();

    const sql = `
        INSERT INTO deployments(deployment_id, service_id, image_uri, commit_sha, deployment_status, started_at)
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING *;
    `;

    const result = await query<Deployment>(db, sql, [deploymentId, serviceId, imageUri, commitSha, deploymentStatus, startedAt]);
    return result.rows[0];
}

export async function saveDeploymentEcsTask(db: DB, deploymentId: string, taskArn: string, clusterArn: string, logGroup?: string, logStream?: string) {
    const result = await query<Deployment>(db, `
        UPDATE deployments
        SET ecs_task_arn = $2, ecs_cluster_arn = $3, build_log_group = $4, build_log_stream = $5, deployment_status = 'building',
            started_at = NOW(), updated_at = NOW()
        WHERE deployment_id = $1 AND deployment_status = 'queued'
        RETURNING *;
    `, [deploymentId, taskArn, clusterArn, logGroup ?? null, logStream ?? null]);
    return result.rows[0] as Deployment | undefined;
}

export async function expireUnconfirmedDeployment(db: DB, deploymentId: string) {
    await query(db, `
        UPDATE deployments
        SET deployment_status = 'failed', error_message = 'Builder startup was not confirmed.',
            finished_at = NOW(), updated_at = NOW()
        WHERE deployment_id = $1 AND deployment_status = 'queued' AND created_at < NOW() - INTERVAL '5 minutes';
    `, [deploymentId]);
}

export type OwnedDeployment = Deployment & { project_id: string; service_type: ServiceType };

export async function getOwnedDeployment(db: DB, deploymentId: string, userId: string) {
    const result = await query<OwnedDeployment>(db, `
        SELECT d.*, s.project_id, s.type AS service_type
        FROM deployments d
        JOIN services s ON s.service_id = d.service_id
        JOIN projects p ON p.project_id = s.project_id
        WHERE d.deployment_id = $1 AND p.user_id = $2;
    `, [deploymentId, userId]);
    return result.rows[0] as OwnedDeployment | undefined;
}

export async function getRunningDeployments(db: DB): Promise<OwnedDeployment[]> {
    const result = await query<OwnedDeployment>(db, `
        SELECT d.*, s.project_id, s.type AS service_type
        FROM deployments d
        JOIN services s ON s.service_id = d.service_id
        WHERE (d.deployment_status = 'building' AND d.ecs_task_arn IS NOT NULL AND d.ecs_cluster_arn IS NOT NULL)
           OR d.deployment_status = 'deploying'
           OR (d.deployment_status = 'queued' AND d.created_at < NOW() - INTERVAL '5 minutes')
        ORDER BY d.updated_at, d.deployment_id LIMIT 20;
    `);
    return result.rows;
}

export async function hasActiveDeployment(db: DB, serviceId: string) {
    const result = await query(db, `
        SELECT 1 FROM deployments
        WHERE service_id = $1
          AND deployment_status IN ('queued', 'building', 'deploying')
        LIMIT 1;
    `, [serviceId]);
    return Boolean(result.rowCount);
}

export async function hasDeploymentForCommit(db: DB, serviceId: string, commitSha: string) {
    const result = await query(db, `
        SELECT 1 FROM deployments
        WHERE service_id = $1 AND commit_sha = $2
        LIMIT 1;
    `, [serviceId, commitSha]);
    return Boolean(result.rowCount);
}

export async function lockDeployment(db: DB, deploymentId: string) {
    const result = await query<Deployment>(db, `
        SELECT * FROM deployments
        WHERE deployment_id = $1
        FOR UPDATE;
    `, [deploymentId]);
    return result.rows[0];
}

export async function finishDeploymentBuild(
    db: DB,
    deploymentId: string,
    status: "built" | "live" | "failed",
    artifactUri: string | null,
    exitCode: number | null,
    errorMessage: string | null,
) {
    const result = await query<Deployment>(db, `
        UPDATE deployments
        SET deployment_status = $2,
            image_uri = CASE WHEN $2 = 'built' THEN $3 ELSE image_uri END,
            s3_artifact_uri = CASE WHEN $2 = 'live' THEN $3 ELSE s3_artifact_uri END,
            build_exit_code = $4, error_message = $5, finished_at = NOW(), updated_at = NOW()
        WHERE deployment_id = $1 AND deployment_status IN ('queued', 'building', 'deploying')
        RETURNING *;
    `, [deploymentId, status, artifactUri, exitCode, errorMessage]);
    return result.rows[0] as Deployment | undefined;
}

export async function markStaticArtifactUploaded(db: DB, deploymentId: string, artifactUri: string) {
    const result = await query<Deployment>(db, `
        UPDATE deployments
        SET deployment_status = 'deploying', s3_artifact_uri = $2, build_exit_code = 0, updated_at = NOW()
        WHERE deployment_id = $1 AND deployment_status = 'building'
        RETURNING *;
    `, [deploymentId, artifactUri]);
    return result.rows[0] as Deployment | undefined;
}

export async function markImageReadyForDeployment(db: DB, deploymentId: string, imageUri: string) {
    const result = await query<Deployment>(db, `
        UPDATE deployments
        SET deployment_status = 'deploying', image_uri = $2, updated_at = NOW(), build_exit_code = 0
        WHERE deployment_id = $1 AND deployment_status = 'building'
        RETURNING *;
    `, [deploymentId, imageUri]);
    return result.rows[0];
}

export async function cancelDeployment(db: DB, deploymentId: string) {
    const result = await query<Deployment>(db, `
        UPDATE deployments
        SET deployment_status = 'cancelled', updated_at = NOW()
        WHERE deployment_id = $1
        RETURNING *;
    `, [deploymentId]);
    return result.rows[0];
}

export async function setRuntimeTaskDefinition(db: DB, deploymentId: string, taskDefinitionArn: string) {
    const result = await query<Deployment>(db, `
        UPDATE deployments
        SET runtime_task_definition_arn = $2
        WHERE deployment_id = $1
        RETURNING *;
    `, [deploymentId, taskDefinitionArn]);
    return result.rows[0];
}

export async function setRuntimeTask(db: DB, deploymentId: string, taskArn: string) {
    const result = await query<Deployment>(db, `
        UPDATE deployments
        SET runtime_task_arn = $2
        WHERE deployment_id = $1
        RETURNING *;
    `, [deploymentId, taskArn]);
    return result.rows[0];
}

export async function setRuntimeUrl(db: DB, deploymentId: string, runtimeUrl: string) {
    const result = await query<Deployment>(db, `
        UPDATE deployments
        SET runtime_url = $2
        WHERE deployment_id = $1
        RETURNING *;
    `, [deploymentId, runtimeUrl]);
    return result.rows[0];
}

export type RetirableWebTask = Pick<Deployment, "deployment_id" | "runtime_task_arn" | "runtime_task_definition_arn"> & {
    runtime_task_definition_arn: string;
};

export async function getRetirableWebTasks(db: DB, limit = 10): Promise<RetirableWebTask[]> {
    const result = await query<RetirableWebTask>(db, `
        SELECT d.deployment_id, d.runtime_task_arn, d.runtime_task_definition_arn
        FROM deployments d LEFT JOIN current_deployments c ON c.deployment_id = d.deployment_id
        WHERE d.runtime_task_definition_arn IS NOT NULL AND d.runtime_retired_at IS NULL
          AND d.deployment_status IN ('live', 'failed', 'cancelled') AND c.deployment_id IS NULL
        ORDER BY d.created_at
        LIMIT $1;
    `, [limit]);
    return result.rows;
}

export async function markRuntimeRetired(db: DB, deploymentId: string) {
    await query(db, `
        UPDATE deployments SET runtime_retired_at = NOW()
        WHERE deployment_id = $1;
    `, [deploymentId]);
}

export type CurrentWebRuntimeTask = Pick<Deployment, "deployment_id" | "service_id" | "runtime_task_arn"> & {
    runtime_task_arn: string;
};

export async function getCurrentWebRuntimeTasks(db: DB, clusterArn: string, limit = 20): Promise<CurrentWebRuntimeTask[]> {
    const result = await query<CurrentWebRuntimeTask>(db, `
        SELECT d.deployment_id, d.service_id, d.runtime_task_arn
        FROM deployments d JOIN current_deployments c USING (deployment_id)
        WHERE d.runtime_task_arn IS NOT NULL AND d.ecs_cluster_arn = $1
          AND (d.runtime_checked_at IS NULL OR d.runtime_checked_at < NOW() - INTERVAL '30 seconds')
        ORDER BY d.runtime_checked_at NULLS FIRST, d.deployment_id
        LIMIT $2;
    `, [clusterArn, limit]);
    return result.rows;
}

export async function markRuntimeChecked(db: DB, deploymentId: string) {
    await query(db, `
        UPDATE deployments SET runtime_checked_at = NOW()
        WHERE deployment_id = $1;
    `, [deploymentId]);
}

export async function failRuntimeDeployment(db: DB, deploymentId: string, reason: string) {
    const result = await query<Deployment>(db, `
        UPDATE deployments
        SET deployment_status = 'failed', error_message = $2, updated_at = NOW()
        WHERE deployment_id = $1
        RETURNING *;
    `, [deploymentId, reason]);
    return result.rows[0];
}

type DeploymentArtifact =
    | { kind: "image"; uri: string }
    | { kind: "s3"; uri: string };

// Save the artifact after the image push or static upload succeeds.
export async function updateDeploymentArtifact(db: DB, deploymentId: string, artifact: DeploymentArtifact) {
    const imageUri = artifact.kind === "image" ? artifact.uri : null;
    const s3ArtifactUri = artifact.kind === "s3" ? artifact.uri : null;

    const sql = `
        UPDATE deployments
        SET image_uri = $1,
            s3_artifact_uri = $2,
            updated_at = NOW()
        WHERE deployment_id = $3
        RETURNING *;
    `;

    const result = await query<Deployment>(db, sql, [imageUri, s3ArtifactUri, deploymentId]);
    return result.rows[0];
}

// Get any deployment with the id.
export async function getDeployment(db: DB, deploymentId: string) {
    const sql = `
        SELECT *
        FROM deployments
        WHERE deployment_id = $1;
    `;

    const result = await query<Deployment>(db, sql, [deploymentId]);
    return result.rows[0];
}

// Get all the deployments for a particular service.
export async function getAllDeployments(db: DB, serviceId: string) {
    const sql = `
        SELECT *
        FROM deployments
        WHERE service_id = $1
        ORDER BY created_at DESC, deployment_id DESC;
    `;

    const result = await query<Deployment>(db, sql, [serviceId]);
    return result.rows;
}

export async function getRecentProjectDeployments(db: DB, projectId: string, userId: string) {
    const result = await query(db, `
        SELECT d.deployment_id, d.service_id, d.deployment_status, d.commit_sha,
               d.created_at, s.service_name, s.type AS service_type,
               COALESCE(c.deployment_id = d.deployment_id, false) AS is_current
        FROM deployments d
        JOIN services s USING (service_id)
        JOIN projects p ON p.project_id = s.project_id
        LEFT JOIN current_deployments c ON c.service_id = s.service_id
        WHERE p.project_id = $1 AND p.user_id = $2
        ORDER BY d.created_at DESC, d.deployment_id DESC
        LIMIT 10;
    `, [projectId, userId]);
    return result.rows;
}

// Update the deployment status.
export async function updateDeploymentStatus(db: DB, deploymentId: string, deploymentStatus: string) {
    const sql = `
        UPDATE deployments
        SET deployment_status = $1
        WHERE deployment_id = $2
        RETURNING *;
    `;

    const result = await query<Deployment>(db, sql, [deploymentStatus, deploymentId]);
    return result.rows[0];
}

// Enter the finish time of the deployment container.
export async function updateFinishTime(db: DB, deploymentId: string) {
    const sql = `
        UPDATE deployments
        SET finished_at = NOW()
        WHERE deployment_id = $1
        RETURNING *;
    `;

    const result = await query<Deployment>(db, sql, [deploymentId]);
    return result.rows[0];
}

// Enter the error message if any.
export async function updateErrorMessage(db: DB, deploymentId: string, errorMessage: string) {
    const sql = `
        UPDATE deployments
        SET error_message = $1
        WHERE deployment_id = $2
        RETURNING *;
    `;

    const result = await query<Deployment>(db, sql, [errorMessage, deploymentId]);
    return result.rows[0];
}
