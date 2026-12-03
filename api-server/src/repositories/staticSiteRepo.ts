import { type StaticSite } from "../types/db.js";
import { type DB, query } from "../db/query.js";
import { randomUUID } from "node:crypto";

// Create a static site for a project id.
export async function createStaticSite(db: DB, serviceId: string, githubUrl: string, branch: string, rootDirectory: string | null, buildCommand: string, publishDirectory: string) {
    const staticSiteId = randomUUID();

    const sql = `
        INSERT INTO static_sites(static_site_id, service_id, github_url, branch, root_directory, build_command, publish_directory)
        VALUES ($1,$2,$3,$4,$5,$6,$7)
        RETURNING *;
    `;

    const result = await query<StaticSite>(db, sql, [staticSiteId, serviceId, githubUrl, branch, rootDirectory, buildCommand, publishDirectory]);
    return result.rows[0];
}

// Get a static site with it's service id.
export async function getStaticSite(db: DB, serviceId: string) {
    const sql = `
        SELECT *
        FROM static_sites
        WHERE service_id = $1;
    `;

    const result = await query<StaticSite>(db, sql, [serviceId]);
    return result.rows[0];
}

// Update a static site.
export async function updateStaticSite(db: DB, serviceId: string, githubUrl: string, branch: string, rootDirectory: string | null, buildCommand: string, publishDirectory: string) {
    const sql = `
        UPDATE static_sites
        SET github_url=$1, branch=$2, root_directory=$3, build_command=$4, publish_directory=$5, updated_at=NOW()
        WHERE service_id=$6
        RETURNING *;
    `;

    const result = await query<StaticSite>(db, sql, [githubUrl, branch, rootDirectory, buildCommand, publishDirectory, serviceId]);
    return result.rows[0];
}
