"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError, errorMessage, httpUrl, post, request } from "@/lib/api";
import { Icon, Notice } from "./ui";

type IDs = { ProjectID: string; DeploymentID: string };
type Kind = "frontend" | "service";
type Phase = "submitting" | "running" | "succeeded" | "failed" | "interrupted";
type Run = { kind: Kind; repository: string; phase: Phase; ids?: IDs; detail?: string; url?: string };
type BuilderResult = { success: boolean; exitCode?: number; reason?: string; stoppedReason?: string };

const statusLabels = { submitting: "Submitting", running: "Building", succeeded: "Complete", failed: "Failed", interrupted: "Status unavailable" };

function publishedUrl(ids: IDs) {
  const pattern = process.env.NEXT_PUBLIC_DEPLOYMENT_URL_TEMPLATE || "http://{project}.{deployment}.localhost:8000";
  return httpUrl(pattern.replace("{project}", ids.ProjectID).replace("{deployment}", ids.DeploymentID)) ?? undefined;
}

function isGithubRepository(value: string) {
  try {
    const url = new URL(value);
    return url.origin === "https://github.com" && !url.username && !url.password && !url.search && !url.hash &&
      /^\/[\w.-]+\/[\w.-]+\/?$/.test(url.pathname);
  } catch {
    return false;
  }
}

export function DeploymentForm() {
  const [kind, setKind] = useState<Kind>("frontend");
  const [runtime, setRuntime] = useState("go");
  const [run, setRun] = useState<Run>();
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  const status = useRef<HTMLElement>(null);
  const busy = run?.phase === "submitting" || run?.phase === "running";

  useEffect(() => () => active.current?.abort(), []);

  async function monitor(current: Run & { ids: IDs }, signal: AbortSignal) {
    try {
      if (current.kind === "service") {
        const { data } = await post<{ data: BuilderResult }>("/backend-deploy/status", { data: current.ids }, signal);
        if (signal.aborted) return;
        setRun({
          ...current, phase: data.success ? "succeeded" : "failed",
          detail: data.success ? "The build task completed and pushed the image to ECR." :
            data.reason || data.stoppedReason || `Build task stopped${data.exitCode === undefined ? "." : ` with exit code ${data.exitCode}.`}`,
        });
        return;
      }

      const params = new URLSearchParams(current.ids);
      const deadline = Date.now() + 15 * 60 * 1000;
      while (!signal.aborted && Date.now() < deadline) {
        const { status: deploymentStatus } = await request<{ status: string }>(`/deploymentStatus?${params}`, { signal });
        if (signal.aborted) return;
        if (deploymentStatus === "Success" || deploymentStatus === "Failed") {
          setRun({ ...current, phase: deploymentStatus === "Success" ? "succeeded" : "failed",
            url: deploymentStatus === "Success" ? publishedUrl(current.ids) : undefined });
          return;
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
    const field = (name: string) => String(fields.get(name) ?? "").trim();
    const repository = field("repository");
    if (!isGithubRepository(repository)) {
      setError("Enter an HTTPS GitHub repository URL, such as https://github.com/owner/repo.");
      return;
    }
    if (kind === "service" && (!field("buildCommand") || !field("startCommand"))) {
      setError("Enter a build command and a start command.");
      return;
    }
    setError("");
    const { signal } = controller();
    const current = { kind, repository, phase: "submitting" } as const;
    setRun(current);
    try {
      const ids = kind === "frontend"
        ? await post<IDs>("/deploy", { githubUrl: repository }, signal)
        : (await post<{ data: IDs }>("/backend-deploy", {
            GITHUB_URL: repository, RUNTIME: runtime, BUILD_COMMAND: field("buildCommand"),
            START_COMMAND: field("startCommand"), PROJECT_ROOT: `/${field("projectRoot").replace(/^\/+/, "")}`,
          }, signal)).data;
      if (signal.aborted) return;
      if (!ids?.ProjectID || !ids?.DeploymentID) throw new Error("The API did not return a deployment ID.");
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
    <div className="page-heading"><div><h1>New deployment</h1><p>Choose how CloudPloy should build your GitHub repository.</p></div></div>
    <div className="deploy-layout">
      <form className="panel form-panel form deploy-form" method="post" onSubmit={submit}>
        <fieldset className="build-options" disabled={busy}>
          <legend>Deployment type</legend>
          <div className="option-grid">
            <label className="build-option"><input type="radio" name="kind" checked={!web} onChange={() => setKind("frontend")} /><span className="surface-icon"><Icon name="globe" /></span><span><strong>Static site</strong><small>Publish build output to S3</small></span></label>
            <label className="build-option"><input type="radio" name="kind" checked={web} onChange={() => setKind("service")} /><span className="surface-icon"><Icon name="box" /></span><span><strong>Container build</strong><small>Build and push an image to ECR</small></span></label>
          </div>
        </fieldset>
        <label>GitHub repository<input name="repository" type="url" autoComplete="url" placeholder="https://github.com/owner/repo" required disabled={busy} /></label>
        {web ? <>
          <div className="fields"><label>Runtime<select value={runtime} onChange={(event) => setRuntime(event.target.value)} disabled={busy}><option value="go">Go</option><option value="node">Node.js</option><option value="python">Python</option><option value="rust">Rust</option></select></label>
            <label>Root directory<input name="projectRoot" defaultValue="/backend" placeholder="/backend" disabled={busy} /><small>Leave blank for the repository root.</small></label></div>
          <label>Build command<input className="mono" name="buildCommand" defaultValue="go build -o server ." required disabled={busy} /></label>
          <label>Start command<input className="mono" name="startCommand" defaultValue="./server" required disabled={busy} /></label>
        </> : <p className="field-note">Static sites use <code>npm install</code> and <code>npm run build</code>, then publish the <code>dist</code> directory.</p>}
        {error ? <Notice message={error} /> : null}
        <div className="actions deploy-actions"><button className="button primary" disabled={busy}><Icon name="rocket" size={16} />{busy ? "Deployment in progress…" : web ? "Build container" : "Deploy static site"}</button></div>
      </form>
      <aside className="build-guide"><span className="surface-icon"><Icon name="branch" /></span><h2>What happens next</h2>
        <ol><li><strong>Clone repository</strong><small>Fetch source from GitHub.</small></li><li><strong>{web ? "Build container image" : "Build static assets"}</strong><small>Run the build in a CloudPloy worker.</small></li>
          <li><strong>{web ? "Push to Amazon ECR" : "Publish to Amazon S3"}</strong><small>{web ? "The image is available in the registry." : "Get a URL for the published site."}</small></li></ol>
        <p className="muted">{web ? "This workflow ends at the image push." : "Use a repository you control and trust."}</p>
      </aside>
    </div>
    {run ? <section ref={status} className="panel form-panel run-panel" aria-labelledby="run-heading">
      <div className="list-tools"><h2 id="run-heading">Deployment status</h2><span role="status" className={`status ${run.phase}`}>{statusLabels[run.phase]}</span></div>
      <p className="mono run-repository">{run.repository}</p>
      {run.ids ? <dl className="run-id"><dt>Project ID</dt><dd>{run.ids.ProjectID}</dd><dt>Deployment ID</dt><dd>{run.ids.DeploymentID}</dd></dl> : null}
      {run.detail ? <p className="field-note">{run.detail}</p> : null}
      {run.phase === "failed" && !run.detail ? <Notice message="The builder reported a failed deployment." /> : null}
      {run.url ? <a className="button secondary" href={run.url} target="_blank" rel="noreferrer">Open site <Icon name="external" size={15} /></a> : null}
      {run.phase === "interrupted" ? <button className="button secondary" onClick={retryStatus}>Retry status check</button> : null}
    </section> : null}
  </>;
}
