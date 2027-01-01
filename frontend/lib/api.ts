const origin = (process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:5000").replace(/\/$/, "");
export function openEventStream(path: string) {
  return new EventSource(`${origin}${path}`, { withCredentials: true });
}

let refreshing: Promise<boolean> | undefined;

function refreshSession() {
  refreshing ??= fetch(`${origin}/auth/refresh`, {
    method: "POST",
    credentials: "include",
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  }).then((response) => response.ok).finally(() => { refreshing = undefined; });
  return refreshing;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const canRefresh = !path.startsWith("/auth/") || path === "/auth/me";
  if (path === "/auth/logout") await refreshing?.catch(() => undefined);
  const options: RequestInit = {
    credentials: "include",
    cache: "no-store",
    ...init,
    headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers },
  };
  let response = await fetch(`${origin}${path}`, options);
  if (response.status === 401 && canRefresh && !init?.signal?.aborted && await refreshSession()) {
    response = await fetch(`${origin}${path}`, options);
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiError(data?.message || data?.error || `Request failed (${response.status}).`, response.status);
  }
  if (data === null) throw new Error("The API returned an unreadable response.");
  return data as T;
}

export function post<T>(path: string, body?: unknown, signal?: AbortSignal) {
  return request<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body), signal });
}

export type Project = { project_id: string; project_name: string; created_at: string };
export type Service = {
  service_id: string;
  service_name: string;
  service_status: string;
  type: "static_site" | "web_service";
  deployment_url: string | null;
};

export type DeploymentStatus = "queued" | "building" | "deploying" | "built" | "live" | "failed" | "cancelled";
export type Deployment = {
  deployment_id: string;
  deployment_status: DeploymentStatus;
  commit_sha: string;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  image_uri: string | null;
  s3_artifact_uri: string | null;
  error_message: string | null;
};
export type ServiceSummary = Service & {
  project_name: string;
  current_deployment_id: string | null;
  repository_url: string | null;
  branch: string | null;
  root_directory: string | null;
  build_command: string | null;
  publish_directory: string | null;
  start_command: string | null;
  latest_deployment_id: string | null;
  latest_deployment_status: DeploymentStatus | null;
};

export type DeploymentIds = { ProjectID: string; DeploymentID: string; ServiceID: string };

export function projectServiceApi(projectId: string, serviceId: string) {
  return `/service/project/${encodeURIComponent(projectId)}/services/${encodeURIComponent(serviceId)}`;
}
export type ProjectDeployment = Pick<Deployment, "deployment_id" | "deployment_status" | "commit_sha" | "created_at"> & {
  service_id: string;
  service_name: string;
  service_type: Service["type"];
  is_current: boolean;
};

export function servicePath(projectId: string, serviceId: string) {
  return `/dashboard/${encodeURIComponent(projectId)}/services/${encodeURIComponent(serviceId)}`;
}

export function errorMessage(error: unknown) {
  if (error instanceof TypeError) return "Could not reach the CloudPloy API. Check that it is running and try again.";
  return error instanceof Error ? error.message : "Something went wrong. Try again.";
}

export function httpUrl(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}
