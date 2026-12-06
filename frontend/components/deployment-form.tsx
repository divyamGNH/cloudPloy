"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError, errorMessage, httpUrl, post, request, servicePath, type Deployment, type DeploymentIds, type Project } from "@/lib/api";
import { Icon, Notice } from "./ui";
import { BuildFields, isGithubRepository, readBuildFields } from "./build-fields";
import { useResource } from "./use-resource";
import { BuildVariables, readBuildVariables } from "./build-variables";

type Kind = "frontend" | "service";
type Phase = "submitting" | "running" | "publishing" | "succeeded" | "failed" | "interrupted";
type Run = { kind: Kind; repository: string; phase: Phase; ids?: DeploymentIds; detail?: string; url?: string };

const statusLabels = { submitting: "Submitting", running: "Building", publishing: "Publishing", succeeded: "Complete", failed: "Failed", interrupted: "Status unavailable" };

export function DeploymentForm() {
  const [kind, setKind] = useState<Kind>("frontend");
  const [run, setRun] = useState<Run>();
  const [projectId, setProjectId] = useState("");
  const [error, setError] = useState("");
  const projects = useResource<Project[]>("/project/get-all-projects");
  const active = useRef<AbortController | null>(null);
  const status = useRef<HTMLElement>(null);
  const busy = run?.phase === "submitting" || run?.phase === "running" || run?.phase === "publishing";

  useEffect(() => () => active.current?.abort(), []);

  async function monitor(current: Run & { ids: DeploymentIds }, signal: AbortSignal) {
    try {
      const deadline = Date.now() + 15 * 60 * 1000;
      while (!signal.aborted && Date.now() < deadline) {
        const deployment = await request<Deployment & { live_url: string | null }>(
          `/deployments/${encodeURIComponent(current.ids.DeploymentID)}`, { signal },
        );
        if (signal.aborted) return;
        const state = deployment.deployment_status;
        if (state === "built" || state === "live" || state === "failed" || state === "cancelled") {
          setRun({ ...current, phase: state === "built" || state === "live" ? "succeeded" : "failed",
            detail: deployment.error_message ?? (state === "built" ? "Container image pushed to ECR." : state === "cancelled" ? "Deployment cancelled." : undefined),
            url: httpUrl(deployment.live_url) ?? undefined });
          return;
        }
        if (state === "deploying") {
          setRun((previous) => previous?.phase === "publishing" ? previous : { ...current, phase: "publishing" });
        }
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
      if (!signal.aborted) setRun({ ...current, phase: "interrupted", detail: "CloudPloy is still waiting for a terminal status." });
    } catch (err) {
      if (!signal.aborted) setRun({ ...current, phase: "interrupted",
        detail: err instanceof ApiError && err.status === 401 ? "Your session expired. Sign in again to use the deployment API." : errorMessage(err),
      });
    }
  }

  function controller() {
    active.current?.abort();
    active.current = new AbortController();
    return active.current;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const config = readBuildFields(fields);
    const environmentVariables = readBuildVariables(fields);
    const repository = config.githubUrl;
    if (!isGithubRepository(repository)) {
      setError("Enter an HTTPS GitHub repository URL, such as https://github.com/owner/repo.");
      return;
    }
    if (!config.buildCommand || (kind === "service" ? !config.startCommand : !config.publishDirectory)) {
      setError(kind === "service" ? "Enter a build command and a start command." : "Enter a build command and a publish directory.");
      return;
    }
    setError("");
    const { signal } = controller();
    const current = { kind, repository, phase: "submitting" } as const;
    setRun(current);
    try {
      const ids = projectId ? await post<DeploymentIds>(kind === "frontend" ? "/service/new-static-site" : "/service/new-web-service", {
        service: { projectId, serviceName: String(fields.get("serviceName") ?? "").trim() },
        config, environmentVariables,
      }, signal) : kind === "frontend"
        ? await post<DeploymentIds>("/deploy", { ...config, environmentVariables }, signal)
        : (await post<{ data: DeploymentIds }>("/backend-deploy", { ...config, environmentVariables }, signal)).data;
      if (signal.aborted) return;
      if (!ids?.ProjectID || !ids?.ServiceID || !ids?.DeploymentID) throw new Error("The API did not return the project, service and deployment IDs.");
      const started = { ...current, ids, phase: "running" } as const;
      setRun(started);
      status.current?.scrollIntoView({ block: "nearest" });
      await monitor(started, signal);
    } catch (err) {
      if (!signal.aborted) setRun({ ...current, phase: "failed", detail: errorMessage(err) });
    }
  }

  function retryStatus() {
    if (!run?.ids) return;
    const current = { ...run, ids: run.ids, phase: "running" as const, detail: undefined };
    setRun(current);
    void monitor(current, controller().signal);
  }

  const web = kind === "service";

  return <>
    <div className="page-heading"><div><h1>New deployment</h1><p>Deploy from GitHub into a project or use Quick deployments.</p></div></div>
    <div className="deploy-layout">
      <form className="panel form-panel form deploy-form" method="post" onSubmit={submit}>
        <label>Project<select value={projectId} onChange={(event) => setProjectId(event.target.value)} disabled={busy}>
          <option value="">Quick deployments</option>
          {projects.data?.filter((project) => project.project_name !== "Quick deployments").map((project) => (
            <option key={project.project_id} value={project.project_id}>{project.project_name}</option>
          ))}
        </select></label>
        {projects.error ? <div><p className="muted">Couldn’t load your project list.</p><button type="button" className="button secondary" onClick={projects.reload}>Retry projects</button></div> : null}
        {projectId ? <label>Service name<input name="serviceName" required maxLength={80} placeholder="e.g. portfolio" disabled={busy} /></label> : null}
        <fieldset className="build-options" disabled={busy}>
          <legend>Deployment type</legend>
          <div className="option-grid">
            <label className="build-option"><input type="radio" name="kind" checked={!web} onChange={() => setKind("frontend")} /><span className="surface-icon"><Icon name="globe" /></span><span><strong>Static site</strong><small>Publish build output to S3</small></span></label>
            <label className="build-option"><input type="radio" name="kind" checked={web} onChange={() => setKind("service")} /><span className="surface-icon"><Icon name="box" /></span><span><strong>Web service</strong><small>Build and run a container on Fargate</small></span></label>
          </div>
        </fieldset>
        <fieldset className="form" aria-label="Build settings" disabled={busy}><BuildFields staticSite={!web} /><BuildVariables /></fieldset>
        {error ? <Notice message={error} /> : null}
        <div className="actions deploy-actions"><button className="button primary" disabled={busy}><Icon name="rocket" size={16} />{busy ? "Deployment in progress…" : web ? "Deploy web service" : "Deploy static site"}</button></div>
      </form>
      <aside className="build-guide"><span className="surface-icon"><Icon name="branch" /></span><h2>What happens next</h2>
        <ol><li><strong>Clone repository</strong><small>Fetch source from GitHub.</small></li><li><strong>{web ? "Build container image" : "Build static assets"}</strong><small>Run the build in a CloudPloy worker.</small></li>
          <li><strong>{web ? "Start the web service" : "Publish to Amazon S3"}</strong><small>{web ? "The URL appears after the health check passes." : "Get a URL for the published site."}</small></li></ol>
        <p className="muted">Use a repository you control and trust.</p>
      </aside>
    </div>
    {run ? <section ref={status} className="panel form-panel run-panel" aria-labelledby="run-heading">
      <div className="list-tools"><h2 id="run-heading">Deployment status</h2><span role="status" className={`status ${run.phase === "publishing" ? "running" : run.phase}`}>{statusLabels[run.phase]}</span></div>
      <p className="mono run-repository">{run.repository}</p>
      {run.ids ? <dl className="run-id"><dt>Project ID</dt><dd>{run.ids.ProjectID}</dd><dt>Deployment ID</dt><dd>{run.ids.DeploymentID}</dd></dl> : null}
      {run.detail ? <p className="field-note">{run.detail}</p> : null}
      {run.phase === "failed" && !run.detail ? <Notice message="The builder reported a failed deployment." /> : null}
      {run.url ? <a className="button secondary" href={run.url} target="_blank" rel="noreferrer">Open site <Icon name="external" size={15} /></a> : null}
      {run.ids ? <Link className="button secondary" href={`${servicePath(run.ids.ProjectID, run.ids.ServiceID)}?deployment=${encodeURIComponent(run.ids.DeploymentID)}`}>View deployment <Icon name="arrow" size={15} /></Link> : null}
      {run.phase === "interrupted" ? <button className="button secondary" onClick={retryStatus}>Retry status check</button> : null}
    </section> : null}
  </>;
}
