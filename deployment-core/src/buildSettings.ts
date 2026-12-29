import type { DB } from "./db/query.js";
import { getStaticSite } from "./repositories/staticSiteRepo.js";
import { getWebService } from "./repositories/webServicesRepo.js";
import type { Service } from "./types/db.js";
import type { BuildConfig } from "./types/build.js";

export async function getSavedBuildConfig(db: DB, service: Service): Promise<BuildConfig | undefined> {
    if (service.type === "static_site") {
        const site = await getStaticSite(db, service.service_id);
        if (!site) return undefined;
        return {
            githubUrl: site.github_url, branch: site.branch, rootDirectory: site.root_directory ?? "",
            buildCommand: site.build_command, publishDirectory: site.publish_directory,
            startCommand: "", runtime: "",
        };
    }
    const web = await getWebService(db, service.service_id);
    if (!web) return undefined;
    return {
        githubUrl: web.github_url, branch: web.branch, rootDirectory: web.root_directory ?? "",
        buildCommand: web.build_command, publishDirectory: "",
        startCommand: web.start_command, runtime: web.language,
    };
}
