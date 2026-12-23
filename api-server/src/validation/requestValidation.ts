import { appError } from "../errors/appError.js";
import type { BuildConfig, EnvVar } from "../types/serviceTypes.js";
import type { ServiceType } from "../types/db.js";

export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw appError("INVALID_REQUEST");
  return value as Record<string, unknown>;
}

export function string(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function githubRepository(value: unknown) {
  const url = string(value);
  if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/i.test(url)) throw appError("INVALID_REQUEST");
  const repositoryPath = new URL(url).pathname.replace(/^\/|\/$/g, "").replace(/\.git$/i, "");
  if (!/^[\w.-]+\/[\w.-]+$/.test(repositoryPath)) throw appError("INVALID_REQUEST");
  return `https://github.com/${repositoryPath}`;
}

function relativeDirectory(value: unknown) {
  if (typeof value !== "string") return "";
  const directory = value.trim().replace(/^\/+|\/+$/g, "");
  if (directory.includes("\\") || directory.split("/").includes("..")) throw appError("INVALID_REQUEST");
  return directory;
}

export function parseBuildConfig(kind: ServiceType, value: unknown): BuildConfig {
  const fields = record(value);
  const staticSite = kind === "static_site";
  const config = {
    githubUrl: githubRepository(fields.githubUrl ?? fields.GITHUB_URL),
    branch: string(fields.branch) || "HEAD",
    rootDirectory: relativeDirectory(fields.rootDirectory ?? fields.PROJECT_ROOT),
    buildCommand: string(fields.buildCommand ?? fields.BUILD_COMMAND ?? (staticSite ? "npm run build" : "")),
    publishDirectory: staticSite ? relativeDirectory(fields.publishDirectory ?? "dist") : "",
    startCommand: staticSite ? "" : string(fields.startCommand ?? fields.START_COMMAND),
    runtime: staticSite ? "" : string(fields.language ?? fields.RUNTIME) || "auto",
  };
  if (!config.buildCommand || (!staticSite && !config.startCommand)) throw appError("INVALID_REQUEST");
  if (staticSite && (!config.publishDirectory || config.publishDirectory.split("/").every((part) => !part || part === "."))) {
    throw appError("INVALID_REQUEST");
  }
  return config;
}

export function parseBuildVariables(kind: ServiceType, value: unknown): EnvVar[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw appError("INVALID_REQUEST");
  const keys = new Set<string>();
  const variables = value.map((entry) => {
    const field = record(entry);
    const key = string(field.key);
    const reserved = kind === "web_service" && /^(AWS_|RAILPACK_|DOCKER_|BUILDKIT_|CLOUDPLOY_)/.test(key);
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || keys.has(key) || reserved || typeof field.value !== "string" || field.value.includes("\0")) {
      throw appError("INVALID_REQUEST");
    }
    keys.add(key);
    return { key, value: field.value };
  });
  if (JSON.stringify(variables).length > 4000) throw appError("INVALID_REQUEST");
  return variables;
}

export function parseCreateServiceDeployment(kind: ServiceType, body: unknown) {
  const input = record(body);
  const service = record(input.service);
  const projectId = string(service.projectId);
  const serviceName = string(service.serviceName);
  if (!projectId || !serviceName || serviceName.length > 80) throw appError("INVALID_REQUEST");
  return {
    projectId,
    serviceName,
    config: parseBuildConfig(kind, input.config),
    variables: parseBuildVariables(kind, input.environmentVariables),
  };
}

export function parseQuickDeployment(kind: ServiceType, body: unknown) {
  const input = record(body);
  return {
    config: parseBuildConfig(kind, input),
    variables: parseBuildVariables(kind, input.environmentVariables),
  };
}

export function parseBuildSettings(kind: ServiceType, body: unknown) {
  const input = record(body);
  return {
    config: parseBuildConfig(kind, input),
    variables: input.environmentVariables === undefined ? undefined : parseBuildVariables(kind, input.environmentVariables),
  };
}
