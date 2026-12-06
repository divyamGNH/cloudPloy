"use client";

import { useEffect, useState } from "react";
import { errorMessage, request, type Deployment } from "@/lib/api";
import { deploymentIsRunning } from "./deployment-display";
import { Notice } from "./ui";

type LogEvent = { timestamp?: number; message: string };
type LogPage = { configured: boolean; events: LogEvent[]; nextCursor: string | null; hasMore: boolean };

function LogStream({ run, phase }: { run: Deployment; phase: "build" | "runtime" }) {
  const [page, setPage] = useState<LogPage>();
  const [events, setEvents] = useState<LogEvent[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [revision, setRevision] = useState(0);
  const following = deploymentIsRunning(run.deployment_status) || (phase === "runtime" && run.deployment_status === "live");
  const id = run.deployment_id;

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let cursor: string | null = null;
    let pages = 0;

    async function load() {
      const query = new URLSearchParams({ phase });
      if (cursor) query.set("cursor", cursor);
      try {
        const next = await request<LogPage>(`/deployments/${encodeURIComponent(id)}/logs?${query}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setPage(next);
        setError("");
        const isFirstPage = pages === 0;
        setEvents((previous) => [...(isFirstPage ? [] : previous), ...next.events].slice(-2000));
        pages++;
        cursor = next.nextCursor;
        if (next.hasMore && pages % 10 !== 0) timer = setTimeout(load, 125);
        else if (following) timer = setTimeout(load, 4000);
        else setLoading(false);
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(errorMessage(err));
        setLoading(false);
      }
    }

    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [id, phase, revision, following]);

  return <>
    {error ? <div className="settings-body"><Notice message={error} /></div> : null}
    {events.length ? <pre className="deployment-log-output" tabIndex={0} aria-label="Log output">{events.map((event) => event.message.trimEnd()).join("\n")}</pre> :
      <p className="log-empty muted">{error ? "Log output could not be read." : !page ? "Loading logs…" :
        !page.configured ? "This deployment has no configured CloudWatch log stream." : "No log entries are available yet."}</p>}
    <div className="settings-body">
      <button className="button secondary" disabled={loading} onClick={() => { setLoading(!following); setRevision((value) => value + 1); }}>Refresh logs</button>
    </div>
  </>;
}

export function DeploymentLogs({ deployments, initialDeployment, web }: {
  deployments: Deployment[];
  initialDeployment?: string;
  web: boolean;
}) {
  const [selection, setSelection] = useState(initialDeployment ?? "");
  const [phase, setPhase] = useState<"build" | "runtime">("build");
  const selected = deployments.find((run) => run.deployment_id === selection) ?? deployments[0];

  return <section className="panel log-view" aria-labelledby="logs-heading">
    <div className="log-header"><h2 id="logs-heading">Deployment logs</h2></div>
    {selected ? <>
      <div className="settings-body form fields">
        <label>Deployment<select value={selected.deployment_id} onChange={(event) => setSelection(event.target.value)}>
          {deployments.map((run) => <option key={run.deployment_id} value={run.deployment_id}>{run.commit_sha.slice(0, 7)} • {new Date(run.created_at).toLocaleString()}</option>)}
        </select></label>
        {web ? <label>Stream<select value={phase} onChange={(event) => setPhase(event.target.value === "runtime" ? "runtime" : "build")}><option value="build">Build</option><option value="runtime">Runtime</option></select></label> : null}
      </div>
      <LogStream key={`${selected.deployment_id}:${phase}`} run={selected} phase={phase} />
    </> : <p className="log-empty muted">Start a deployment to see its build output.</p>}
  </section>;
}
