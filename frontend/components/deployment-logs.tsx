"use client";

import { useEffect, useRef, useState } from "react";
import { errorMessage, openEventStream, request, type Deployment } from "@/lib/api";
import { deploymentIsRunning } from "./deployment-display";
import { Notice } from "./ui";

type LogEvent = { timestamp?: number; message: string };
type LogPage = { configured: boolean; events: LogEvent[]; nextCursor: string | null; hasMore: boolean };

function RuntimeLogStream({ run }: { run: Deployment }) {
  const [page, setPage] = useState<LogPage>();
  const [events, setEvents] = useState<LogEvent[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [revision, setRevision] = useState(0);
  const following = deploymentIsRunning(run.deployment_status) || run.deployment_status === "live";
  const id = run.deployment_id;

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let cursor: string | null = null;
    let pages = 0;

    async function load() {
      const query = new URLSearchParams({ phase: "runtime" });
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
  }, [id, revision, following]);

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

const historyRanges = {
  "15m": { label: "Last 15 minutes", minutes: 15 },
  "30m": { label: "Last 30 minutes", minutes: 30 },
  "1h": { label: "Last hour", minutes: 60 },
  "24h": { label: "Last 24 hours", minutes: 1440 },
};
type HistoryRange = keyof typeof historyRanges;
type BuildLogEvent = { id: string; timestamp: number; message: string };
type BuildLogPage = Omit<LogPage, "events"> & { events: BuildLogEvent[] };

function BuildLogStream({ run }: { run: Deployment }) {
  const [range, setRange] = useState<HistoryRange>("1h");
  const [revision, setRevision] = useState(0);
  const [history, setHistory] = useState<{ range: HistoryRange; revision: number; from: number; page: BuildLogPage }>();
  const [historyError, setHistoryError] = useState("");
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [liveEvents, setLiveEvents] = useState<BuildLogEvent[]>([]);
  const [liveStatus, setLiveStatus] = useState("Connecting to live logs…");
  const historyRequest = useRef<AbortController | null>(null);
  const path = `/deployments/${encodeURIComponent(run.deployment_id)}/logs`;

  useEffect(() => {
    let stream: EventSource;
    let retry: ReturnType<typeof setTimeout> | undefined;

    function connect() {
      stream = openEventStream(`${path}/stream`);
      stream.addEventListener("ready", () => {
        setLiveStatus("Live");
        // Refresh history after subscribing, including on reconnect.
        setRevision((value) => value + 1);
      });
      stream.addEventListener("logs", (event: MessageEvent<string>) => {
        try {
          const batch = JSON.parse(event.data) as { events: BuildLogEvent[] };
          if (Array.isArray(batch.events)) {
            setLiveEvents((current) => [...current, ...batch.events].slice(-2000));
          }
        } catch {
          setLiveStatus("A live log batch could not be read.");
        }
      });
      stream.onerror = () => {
        setLiveStatus("Live logs disconnected. Reconnecting…");
        // EventSource retries dropped connections itself. Retry HTTP failures too.
        if (stream.readyState === EventSource.CLOSED) retry = setTimeout(connect, 5000);
      };
    }

    connect();
    return () => { clearTimeout(retry); stream?.close(); };
  }, [path]);

  useEffect(() => {
    const controller = new AbortController();
    historyRequest.current = controller;
    const from = Date.now() - historyRanges[range].minutes * 60_000;
    const query = new URLSearchParams({ range });

    void request<BuildLogPage>(`${path}?${query}`, { signal: controller.signal }).then((page) => {
      if (controller.signal.aborted) return;
      setHistory({ range, revision, from, page });
      setHistoryError("");
    }).catch((error) => {
      if (!controller.signal.aborted) setHistoryError(errorMessage(error));
    });

    return () => controller.abort();
  }, [path, range, revision]);

  const activeHistory = history?.range === range ? history : undefined;
  const page = activeHistory?.page;
  const events = new Map<string, BuildLogEvent>();
  for (const event of page?.events ?? []) events.set(event.id, event);
  for (const event of liveEvents) {
    if (!activeHistory || event.timestamp >= activeHistory.from) events.set(event.id, event);
  }
  const ordered = [...events.values()].sort((a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id));

  async function loadOlder() {
    const cursor = page?.nextCursor;
    const signal = historyRequest.current?.signal;
    if (!cursor || !signal || loadingOlder) return;

    setLoadingOlder(true);
    try {
      const query = new URLSearchParams({ range, cursor });
      const older = await request<BuildLogPage>(`${path}?${query}`, { signal });
      if (signal.aborted) return;
      setHistory((current) => current?.page.nextCursor === cursor
        ? { ...current, page: { ...older, events: [...current.page.events, ...older.events] } }
        : current);
      setHistoryError("");
    } catch (error) {
      if (!signal.aborted) setHistoryError(errorMessage(error));
    } finally {
      setLoadingOlder(false);
    }
  }

  return <>
    <div className="settings-body form fields">
      <label>History range<select value={range} onChange={(event) => setRange(event.target.value as HistoryRange)}>
        {Object.entries(historyRanges).map(([value, option]) => <option key={value} value={value}>{option.label}</option>)}
      </select></label>
      <p className="muted" role="status">{liveStatus}</p>
    </div>
    {historyError ? <div className="settings-body"><Notice message={historyError} /></div> : null}
    {ordered.length ? <pre className="deployment-log-output" tabIndex={0} aria-label="Log output">
      {ordered.map((event) => event.message.trimEnd()).join("\n")}
    </pre> : <p className="log-empty muted">
      {historyError ? "Log history could not be read." : page ? "No log entries in this range." : "Loading logs…"}
    </p>}
    <div className="settings-body">
      <button className="button secondary" onClick={() => setRevision((value) => value + 1)}>Refresh logs</button>
      {page?.hasMore ? <button className="button secondary" disabled={loadingOlder || activeHistory?.revision !== revision} onClick={() => void loadOlder()}>
        {loadingOlder ? "Loading…" : "Load older logs"}
      </button> : null}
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
      {phase === "build"
        ? <BuildLogStream key={selected.deployment_id} run={selected} />
        : <RuntimeLogStream key={selected.deployment_id} run={selected} />}
    </> : <p className="log-empty muted">Start a deployment to see its build output.</p>}
  </section>;
}
