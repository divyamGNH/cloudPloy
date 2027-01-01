import { readDeploymentConfig } from "@cloudploy/deployment-core/config";

export function getEnvironmentConfig(env: NodeJS.ProcessEnv) {
    const errors: string[] = [];
    const optional = (name: string) => env[name]?.trim() || undefined;
    const required = (name: string) => {
        const value = env[name];
        if (!value?.trim()) {
            errors.push(`${name} is required`);
            return "";
        }
        return value;
    };
    const httpUrl = (name: string, value: string) => {
        const url = URL.parse(value);
        if (!url || !["http:", "https:"].includes(url.protocol)) {
            errors.push(`${name} must be an HTTP or HTTPS URL`);
            return undefined;
        }
        return url;
    };

    const port = Number(optional("PORT") ?? "3000");
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        errors.push("PORT must be a whole number from 1 to 65535");
    }

    const frontendUrl = required("FRONTEND_URL");
    const frontendOrigin = frontendUrl ? httpUrl("FRONTEND_URL", frontendUrl)?.origin ?? "" : "";
    const webhookSecret = optional("GITHUB_WEBHOOK_MASTER_SECRET");
    const webhookOrigin = optional("GITHUB_WEBHOOK_BASE_URL");
    const clickhouseDsn = optional("CLICKHOUSE_DSN");
    if (clickhouseDsn) httpUrl("CLICKHOUSE_DSN", clickhouseDsn);
    if (webhookSecret && webhookSecret.length < 32) errors.push("GITHUB_WEBHOOK_MASTER_SECRET must have at least 32 characters");
    if (webhookOrigin && httpUrl("GITHUB_WEBHOOK_BASE_URL", webhookOrigin)?.protocol !== "https:") {
        errors.push("GITHUB_WEBHOOK_BASE_URL must use HTTPS");
    }

    const result = {
        server: {
            port,
            frontendOrigin,
        },
        ...readDeploymentConfig(env),
        redisUrl: optional("REDIS_URL"),
        clickhouseDsn,
        auth: {
            accessSecret: required("JWT_ACCESS_SECRET"),
            refreshSecret: required("JWT_REFRESH_SECRET"),
        },
        github: { webhookSecret, webhookOrigin },
    } as const;

    if (errors.length > 0) throw new Error(`Invalid API configuration:\n- ${errors.join("\n- ")}`);
    return result;
}
