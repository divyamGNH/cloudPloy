"use client";

import Link from "next/link";
import { useState } from "react";
import { errorMessage, httpUrl, post, projectServiceApi, servicePath, type Deployment, type DeploymentIds, type ServiceSummary } from "@/lib/api";
import { DeploymentBadge, deploymentIsRunning, DeploymentTime } from "./deployment-display";
import { Icon, Notice } from "./ui";
import { useResource } from "./use-resource";
import { MoveService } from "./move-service";
import { ServiceBuildSettings } from "./service-build-settings";
import { isGithubRepository } from "./build-fields";
import { DeploymentLogs } from "./deployment-logs";
import { GithubPushSettings } from "./github-push-settings";

type ServiceOverview = { service: ServiceSummary; deployments: Deployment[] };

export function ServiceDetail({ projectId, serviceId, view, selectedDeployment }: {
  projectId: string;
  serviceId: string;
  view: "deployments" | "logs" | "settings";
  selectedDeployment?: string;
}) {
  const path = servicePath(projectId, serviceId);
  const endpoint = projectServiceApi(projectId, serviceId);
  const projectPath = `/dashboard/${encodeURIComponent(projectId)}`;
  const { data, error, reload, loading } = useResource<ServiceOverview>(
    endpoint, 5_000,
  );
  const [submitting, setSubmitting] = useState(false);
  const [launchError, setLaunchError] = useState("");
  const [submittedId, setSubmittedId] = useState<string>();
  const [stopping, setStopping] = useState(false);
  const active = data?.deployments.some((run) => deploymentIsRunning(run.deployment_status));
  const awaitingRun = Boolean(submittedId && !data?.deployments.some((run) => run.deployment_id === submittedId));

  async function deploy() {
    setSubmitting(true);
    setLaunchError("");
    try {
      const ids = await post<DeploymentIds>(`${endpoint}/deployments`);
      setSubmittedId(ids.DeploymentID);
      reload();
    } catch (err) {
      setLaunchError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function stop() {
    setStopping(true);
    setLaunchError("");
    try {
      await post(`${endpoint}/stop`);
      reload();
    } catch (err) {
      setLaunchError(errorMessage(err));
    } finally {
      setStopping(false);
    }
  }

  if (!data) return <>
    <Link className="back-link" href={projectPath}><Icon name="back" size={16} /> Back to project</Link>
    {error ? <div className="panel empty"><Notice message={errorMessage(error)} /><button className="button secondary" onClick={reload}>Retry</button></div> :
      <p className="loading" role="status">Loading service…</p>}
  </>;

  const { service, deployments } = data;
  const staticSite = service.type === "static_site";
  const current = deployments.find((run) => run.deployment_id === service.current_deployment_id);
  const liveUrl = httpUrl(service.deployment_url);
  const repository = httpUrl(service.repository_url);
  const repositoryUrl = repository ? new URL(repository) : null;
  const canDeploy = Boolean(repository && isGithubRepository(repository));
  const busy = Boolean(active || awaitingRun || submitting);

  return <>
    <nav className="project-crumbs" aria-label="Breadcrumb"><Link href="/dashboard">Projects</Link><Icon name="chevron" size={14} /><Link href={projectPath}>{service.project_name}</Link><Icon name="chevron" size={14} /><span aria-current="page">{service.service_name}</span></nav>
    <div className="page-heading service-heading">
      <div className="service-identity">
        <span className="surface-icon"><Icon name={staticSite ? "globe" : "box"} size={22} /></span>
        <div>
          <h1>{service.service_name}</h1>
          <div className="service-source">
            <span className="service-kind">{staticSite ? "Static site" : "Web service"}</span>
            {repositoryUrl ? <a href={repositoryUrl.href} target="_blank" rel="noreferrer">{repositoryUrl.pathname.slice(1).replace(/\/$/, "") || repositoryUrl.hostname} <Icon name="external" size={13} /></a> : null}
            {service.branch ? <span><Icon name="branch" size={14} /><code>{service.branch}</code></span> : null}
          </div>
        </div>
      </div>
      {view === "deployments" ? <button className="button primary" disabled={busy || stopping || service.service_status !== "active" || !canDeploy} onClick={() => void deploy()}>
        <Icon name="rocket" size={16} /> {submitting ? "Starting…" : awaitingRun || active ? "Deployment in progress" : "Deploy latest commit"}
      </button> : null}
    </div>
    <nav aria-label="Service views" className="service-tabs">
      <Link href={path} aria-current={view === "deployments" ? "page" : undefined}>Deployments</Link>
      <Link href={`${path}?view=logs`} aria-current={view === "logs" ? "page" : undefined}><Icon name="terminal" size={16} /> Logs</Link>
      <Link href={`${path}?view=settings`} aria-current={view === "settings" ? "page" : undefined}>Settings</Link>
    </nav>
    {error ? <Notice message={errorMessage(error)} /> : null}
    {launchError ? <Notice message={launchError} /> : null}
    {view === "deployments" && !canDeploy ? <div className="panel settings-body">
      <h2>Set a GitHub repository</h2><p className="muted">Use the full repository URL to deploy this service.</p><Link className="button secondary" href={`${path}?view=settings`}>Edit build settings</Link>
    </div> : null}
    {view === "settings" ? <div className="service-deployments">
      <ServiceBuildSettings service={service} endpoint={endpoint} active={busy} onSave={reload} />
      <GithubPushSettings endpoint={endpoint} />
      <MoveService projectId={projectId} serviceId={serviceId} active={busy} />
    </div> : view === "logs" ? <DeploymentLogs key={selectedDeployment} deployments={deployments} initialDeployment={selectedDeployment} web={!staticSite} /> : <div className="service-deployments">
      <section className="panel current-release" aria-labelledby="current-release-title">
        <div>
          <div className="release-heading"><h2 id="current-release-title">Current deployment</h2>{liveUrl || current ? <DeploymentBadge status={current?.deployment_status ?? "live"} /> : null}</div>
          {current ? <p className="release-meta"><code>{current.commit_sha.slice(0, 7)}</code><DeploymentTime date={current.finished_at ?? current.created_at} /></p> :
            <p className="muted">{liveUrl ? "The service has a published URL." : "The first healthy deployment will appear here."}</p>}
          {liveUrl ? <p className="release-url"><Icon name="globe" size={15} />{liveUrl}</p> : null}
        </div>
        {liveUrl ? <div className="release-actions">
          <a className="button secondary" href={liveUrl} target="_blank" rel="noreferrer">Open live URL <Icon name="external" size={15} /></a>
          {!staticSite ? <button className="button danger" disabled={busy || stopping || loading} onClick={() => void stop()}>{stopping ? "Stopping…" : "Stop web service"}</button> : null}
        </div> : null}
      </section>
      <section className="panel console-block" aria-labelledby="history-title">
        <header className="block-header"><h2 id="history-title">Deployment history <span className="count">{deployments.length}</span></h2><button className="button secondary" disabled={loading} onClick={reload}>{loading ? "Refreshing…" : "Refresh"}</button></header>
        <div>
          {deployments.length ? <ul className="resource-list">{deployments.map((run) => {
            const published = run.deployment_id === service.current_deployment_id;
            const artifact = staticSite ? run.s3_artifact_uri : run.image_uri;
            return <li key={run.deployment_id}><details className="deployment-entry" open={selectedDeployment === run.deployment_id || submittedId === run.deployment_id || undefined}>
              <summary>
                <Icon name="chevron" size={15} />
                <span className="deployment-commit"><code>{run.commit_sha.slice(0, 7)}</code>{published ? <small>Current</small> : null}</span>
                <span className="activity-time"><DeploymentTime date={run.created_at} /></span>
                <DeploymentBadge status={run.deployment_status} historical={!published} />
              </summary>
              <dl className="deployment-fields">
                <dt>Deployment ID</dt><dd><code>{run.deployment_id}</code></dd>
                <dt>Commit</dt><dd><code>{run.commit_sha}</code></dd>
                {run.started_at ? <><dt>Started</dt><dd><DeploymentTime date={run.started_at} /></dd></> : null}
                {run.finished_at ? <><dt>Finished</dt><dd><DeploymentTime date={run.finished_at} /></dd></> : null}
                {artifact ? <><dt>{staticSite ? "S3 artifact" : "Container image"}</dt><dd><code>{artifact}</code></dd></> : null}
              </dl>
              {run.error_message ? <p className="deployment-error">{run.error_message}</p> : null}
              <Link className="button secondary" href={`${path}?view=logs&deployment=${encodeURIComponent(run.deployment_id)}`}>View logs <Icon name="terminal" size={15} /></Link>
            </details></li>;
          })}</ul> : <div className="empty"><span className="surface-icon"><Icon name="rocket" /></span><h3>No deployments yet</h3><p className="muted">Start a build from the saved repository to see it here.</p></div>}
        </div>
      </section>
    </div>}
  </>;
}
