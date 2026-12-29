export function readDeploymentConfig(env: NodeJS.ProcessEnv) {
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

    const databaseUrl = required("DATABASE_URL");
    if (databaseUrl && !["postgres:", "postgresql:"].includes(URL.parse(databaseUrl)?.protocol ?? "")) {
        errors.push("DATABASE_URL must be a PostgreSQL connection URL");
    }

    const deploymentUrlTemplate = optional("DEPLOYMENT_URL_TEMPLATE");
    if (deploymentUrlTemplate) {
        httpUrl("DEPLOYMENT_URL_TEMPLATE", deploymentUrlTemplate.replaceAll("{project}", "project").replaceAll("{deployment}", "deployment"));
    }

    const accessKeyId = optional("AWS_ACCESS_KEY_ID");
    const secretAccessKey = optional("AWS_SECRET_ACCESS_KEY");
    const sessionToken = optional("AWS_SESSION_TOKEN");
    if (Boolean(accessKeyId) !== Boolean(secretAccessKey) || (sessionToken && !accessKeyId)) {
        errors.push("AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY must be set together when using explicit AWS keys");
    }
    const runtimePort = Number(optional("WEB_RUNTIME_PORT") ?? "8080");
    if (!Number.isInteger(runtimePort) || runtimePort < 1 || runtimePort > 65535) {
        errors.push("WEB_RUNTIME_PORT must be a valid TCP port");
    }
    const healthPath = optional("WEB_RUNTIME_HEALTH_PATH") ?? "/";
    if (!healthPath.startsWith("/") || /^\/[/\\]/.test(healthPath) || /[\r\n\\]/.test(healthPath)) {
        errors.push("WEB_RUNTIME_HEALTH_PATH must be a path on the deployed container");
    }
    const config = {
        databaseUrl,
        staticBuilder: {
            region: required("AWS_REGION").trim(),
            cluster: required("STATIC_CLUSTER_ARN").trim(),
            taskDefinition: required("STATIC_TASK_DEFINITION_ARN").trim(),
            subnetId: required("STATIC_SUBNET_ID").trim(),
            securityGroupId: required("STATIC_SECURITY_GROUP_ID").trim(),
            bucket: required("STATIC_ARTIFACT_BUCKET").trim(),
            deploymentUrlTemplate,
            logGroup: optional("STATIC_BUILD_LOG_GROUP"),
        },
        webBuilder: {
            region: optional("WEB_AWS_REGION") ?? optional("AWS_REGION") ?? "",
            cluster: optional("WEB_CLUSTER_ARN") ?? "",
            taskDefinition: optional("WEB_BUILDER_TASK_DEFINITION_ARN") ?? "",
            subnetId: optional("WEB_SUBNET_ID") ?? "",
            securityGroupId: optional("WEB_BUILDER_SECURITY_GROUP_ID") ?? "",
            logGroup: optional("WEB_BUILD_LOG_GROUP"),
            imageRepository: optional("ECR_IMAGE_REPOSITORY") ?? "",
            buildkitHost: optional("BUILDKIT_HOST"),
        },
        webRuntime: {
            securityGroupId: optional("WEB_RUNTIME_SECURITY_GROUP_ID") ?? "",
            executionRoleArn: optional("WEB_RUNTIME_EXECUTION_ROLE_ARN") ?? "",
            logGroup: optional("WEB_RUNTIME_LOG_GROUP") ?? "",
            port: runtimePort,
            healthPath,
        },
    } as const;
    if (errors.length) throw new Error(`Invalid deployment configuration:\n- ${errors.join("\n- ")}`);
    return config;
}

export function webBuilderAvailable({ webBuilder, webRuntime }: ReturnType<typeof readDeploymentConfig>) {
    return Boolean(webBuilder.buildkitHost && webBuilder.cluster && webBuilder.taskDefinition &&
        webBuilder.subnetId && webBuilder.securityGroupId && webBuilder.imageRepository &&
        webRuntime.securityGroupId && webRuntime.executionRoleArn && webRuntime.logGroup);
}
