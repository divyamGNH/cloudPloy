import { createHmac, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";
import { cfg } from "../config/config.js";
import { db } from "../db/db.js";
import { DeploymentRequestError, launchDeployment } from "../services/deploymentService.js";
import type { ServiceType } from "../types/db.js";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function webhookSecret(serviceId: string) {
    const secret = cfg.github.webhookSecret;
    return secret ? createHmac("sha256", secret).update(`cloudploy-webhook:${serviceId}`).digest("hex") : null;
}

export async function githubHookSettings(req: Request<{ projectId: string; serviceId: string }>, res: Response) {
    if (!req.auth) return res.sendStatus(401);
    const { projectId, serviceId } = req.params;
    const owner = await db.query(`
        SELECT 1 FROM services s JOIN projects p USING(project_id)
        WHERE s.service_id = $1 AND s.project_id = $2 AND p.user_id = $3
    `, [serviceId, projectId, req.auth.userId]);
    if (!owner.rowCount) return res.status(404).json({ error: "Service not found." });
    const secret = webhookSecret(serviceId);
    const origin = cfg.github.webhookOrigin;
    const configured = Boolean(secret && origin);
    if (req.method === "PUT") {
        if (!configured) return res.status(503).json({ error: "Configure the HTTPS webhook URL and master secret in the API first." });
        if (typeof req.body?.enabled !== "boolean") return res.status(400).json({ error: "Choose whether push deploys are enabled." });
        await db.query(`
            INSERT INTO github_push_hooks(service_id, enabled) VALUES ($1, $2)
            ON CONFLICT (service_id) DO UPDATE SET enabled = EXCLUDED.enabled
        `, [serviceId, req.body.enabled]);
    }
    const result = await db.query<{ enabled: boolean }>("SELECT enabled FROM github_push_hooks WHERE service_id = $1", [serviceId]);
    res.set("Cache-Control", "no-store");
    return res.json({
        configured, enabled: result.rows[0]?.enabled ?? false,
        url: configured ? `${origin?.replace(/\/$/, "")}/webhooks/github/${serviceId}` : null,
        secret: configured ? secret : null,
    });
}

export async function githubPush(req: Request<{ serviceId: string }>, res: Response) {
    const { serviceId } = req.params;
    const deliveryId = req.get("X-GitHub-Delivery");
    const signature = req.get("X-Hub-Signature-256");
    if (!uuid.test(serviceId) || !deliveryId || !uuid.test(deliveryId) ||
        !signature || !/^sha256=[0-9a-f]{64}$/.test(signature) || !Buffer.isBuffer(req.body)) {
        return res.sendStatus(400);
    }
    const secret = webhookSecret(serviceId);
    if (!secret || !cfg.github.webhookOrigin) return res.sendStatus(503);
    const expected = createHmac("sha256", secret).update(req.body).digest();
    if (!timingSafeEqual(expected, Buffer.from(signature.slice(7), "hex"))) return res.sendStatus(401);
    if (req.get("X-GitHub-Event") !== "push") return res.sendStatus(204);

    let push;
    try {
        push = JSON.parse(req.body.toString("utf8"));
    } catch {
        return res.sendStatus(400);
    }
    if (!push || push.deleted || typeof push.after !== "string" || !/^(?!0{40}$)[a-f0-9]{40}$/.test(push.after)) return res.sendStatus(204);
    const target = await db.query<{ repository: string; branch: string }>(`
        SELECT COALESCE(ss.github_url, ws.github_url) AS repository, COALESCE(ss.branch, ws.branch) AS branch
        FROM github_push_hooks h JOIN services s USING(service_id)
        LEFT JOIN static_sites ss USING(service_id) LEFT JOIN web_services ws USING(service_id)
        WHERE h.service_id = $1 AND h.enabled AND s.service_status = 'active'
    `, [serviceId]);
    const service = target.rows[0];
    const branch = service?.branch === "HEAD" ? push.repository?.default_branch : service?.branch;
    const normalize = (url: string) => url.trim().replace(/\/$/, "").replace(/\.git$/i, "").toLowerCase();
    if (!service?.repository || typeof branch !== "string" || push.ref !== `refs/heads/${branch}` ||
        typeof push.repository?.html_url !== "string" || normalize(service.repository) !== normalize(push.repository.html_url)) {
        return res.sendStatus(204);
    }
    await db.query(`
        INSERT INTO github_push_deliveries(service_id, delivery_id, commit_sha)
        VALUES ($1, $2, $3) ON CONFLICT DO NOTHING
    `, [serviceId, deliveryId, push.after]);
    return res.sendStatus(202);
}

export function startGithubPushWorker() {
    if (!cfg.github.webhookSecret || !cfg.github.webhookOrigin) return;
    let busy = false;
    const timer = setInterval(async () => {
        if (busy) return;
        busy = true;
        try {
            const { rows } = await db.query<{
                service_id: string; delivery_id: string; commit_sha: string;
                project_id: string; user_id: string; type: ServiceType;
            }>(`
                WITH pending AS (
                    SELECT d.service_id, d.delivery_id FROM github_push_deliveries d
                    JOIN github_push_hooks h USING(service_id)
                    WHERE h.enabled AND d.finished_at IS NULL AND (d.claimed_until IS NULL OR d.claimed_until < NOW())
                      AND NOT EXISTS (SELECT 1 FROM deployments r WHERE r.service_id = d.service_id
                          AND r.deployment_status IN ('queued', 'building', 'deploying'))
                    ORDER BY d.created_at DESC LIMIT 1 FOR UPDATE OF d SKIP LOCKED
                ), claimed AS (
                    UPDATE github_push_deliveries d SET claimed_until = NOW() + INTERVAL '2 minutes'
                    FROM pending WHERE (d.service_id, d.delivery_id) = (pending.service_id, pending.delivery_id)
                    RETURNING d.service_id, d.delivery_id, d.commit_sha
                )
                SELECT c.*, s.project_id, p.user_id, s.type
                FROM claimed c JOIN services s USING(service_id) JOIN projects p USING(project_id)
            `);
            for (const delivery of rows) {
                try {
                    await launchDeployment(delivery.user_id, delivery.type, { serviceId: delivery.service_id },
                        delivery.project_id, delivery.commit_sha);
                } catch (error) {
                    if (!(error instanceof DeploymentRequestError) || error.status === 409 || error.status >= 500) {
                        console.error(`Could not process push delivery ${delivery.delivery_id}`, error);
                        continue;
                    }
                }
                await db.query(`UPDATE github_push_deliveries SET finished_at = NOW()
                    WHERE service_id = $1 AND delivery_id = $2`, [delivery.service_id, delivery.delivery_id]);
            }
        } catch (error) {
            console.error("GitHub delivery worker failed", error);
        } finally {
            busy = false;
        }
    }, 5000);
    timer.unref();
}
