import { type DeploymentStatus } from "@/lib/api";

const statusLabels = {
  queued: "Queued",
  building: "Building",
  deploying: "Publishing",
  built: "Image built",
  live: "Live",
  failed: "Failed",
  cancelled: "Cancelled",
} satisfies Record<DeploymentStatus, string>;

const dateFormat = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });

export function DeploymentTime({ date }: { date: string }) {
  return <time dateTime={date}>{dateFormat.format(new Date(date))}</time>;
}

export function deploymentIsRunning(status: DeploymentStatus | null) {
  return status === "queued" || status === "building" || status === "deploying";
}

export function DeploymentBadge({ status, historical = false }: { status: DeploymentStatus | null; historical?: boolean }) {
  const tone = (status === "live" && !historical) || status === "built" ? "succeeded" :
    status === "failed" ? "failed" : deploymentIsRunning(status) ? "running" : "neutral";
  return <span className={`status ${tone}`}>{status === "live" && historical ? "Published" : status ? statusLabels[status] : "No deploys"}</span>;
}
