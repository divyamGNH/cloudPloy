const origin = (process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:5000").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${origin}${path}`, {
    credentials: "include",
    cache: "no-store",
    ...init,
    headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers },
  });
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
