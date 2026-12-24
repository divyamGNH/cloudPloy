import { type DB, query } from "@cloudploy/deployment-core/query";
import type { ServiceType } from "../types/db.js";

export async function setGithubHookEnabled(db: DB, serviceId: string, enabled: boolean) {
    await query(db, `
        INSERT INTO github_push_hooks(service_id, enabled)
        VALUES ($1, $2)
        ON CONFLICT (service_id) DO UPDATE SET enabled = EXCLUDED.enabled;
    `, [serviceId, enabled]);
}

export async function getGithubHookEnabled(db: DB, serviceId: string) {
    const result = await query<{ enabled: boolean }>(db, `
        SELECT enabled FROM github_push_hooks
        WHERE service_id = $1;
    `, [serviceId]);
    return result.rows[0]?.enabled ?? false;
}

export async function isGithubHookEnabled(db: DB, serviceId: string) {
    const result = await query(db, `
        SELECT 1 FROM github_push_hooks
        WHERE service_id = $1 AND enabled
        FOR SHARE;
    `, [serviceId]);
    return Boolean(result.rowCount);
}

export type GithubPushTarget = { repository: string; branch: string };

export async function getGithubPushTarget(db: DB, serviceId: string) {
    const result = await query<GithubPushTarget>(db, `
        SELECT COALESCE(ss.github_url, ws.github_url) AS repository,
               COALESCE(ss.branch, ws.branch) AS branch
        FROM github_push_hooks h JOIN services s USING(service_id)
        LEFT JOIN static_sites ss USING(service_id)
        LEFT JOIN web_services ws USING(service_id)
        WHERE h.service_id = $1 AND h.enabled AND s.service_status = 'active';
    `, [serviceId]);
    return result.rows[0];
}

export async function createGithubPushDelivery(db: DB, serviceId: string, deliveryId: string, commitSha: string) {
    const result = await query(db, `
        INSERT INTO github_push_deliveries(service_id, delivery_id, commit_sha)
        VALUES ($1, $2, $3)
        ON CONFLICT DO NOTHING;
    `, [serviceId, deliveryId, commitSha]);
    return Boolean(result.rowCount);
}

export type ClaimedGithubPushDelivery = {
    service_id: string;
    delivery_id: string;
    commit_sha: string;
    project_id: string;
    user_id: string;
    type: ServiceType;
};

export async function claimNextGithubPushDelivery(db: DB) {
    const result = await query<ClaimedGithubPushDelivery>(db, `
        WITH pending AS (
            SELECT d.service_id, d.delivery_id FROM github_push_deliveries d
            JOIN github_push_hooks h USING(service_id)
            WHERE h.enabled AND d.finished_at IS NULL
              AND (d.claimed_until IS NULL OR d.claimed_until < NOW())
              AND NOT EXISTS (
                  SELECT 1 FROM deployments r
                  WHERE r.service_id = d.service_id
                    AND r.deployment_status IN ('queued', 'building', 'deploying')
              )
            ORDER BY d.created_at DESC
            LIMIT 1
            FOR UPDATE OF d SKIP LOCKED
        ), claimed AS (
            UPDATE github_push_deliveries d
            SET claimed_until = NOW() + INTERVAL '2 minutes'
            FROM pending
            WHERE (d.service_id, d.delivery_id) = (pending.service_id, pending.delivery_id)
            RETURNING d.service_id, d.delivery_id, d.commit_sha
        )
        SELECT c.*, s.project_id, p.user_id, s.type
        FROM claimed c JOIN services s USING(service_id) JOIN projects p USING(project_id);
    `);
    return result.rows[0];
}

export async function finishGithubPushDelivery(db: DB, serviceId: string, deliveryId: string) {
    await query(db, `
        UPDATE github_push_deliveries SET finished_at = NOW()
        WHERE service_id = $1 AND delivery_id = $2;
    `, [serviceId, deliveryId]);
}
