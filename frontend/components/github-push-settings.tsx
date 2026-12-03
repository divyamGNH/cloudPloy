"use client";

import { useState } from "react";
import { errorMessage, request } from "@/lib/api";
import { Notice } from "./ui";
import { useResource } from "./use-resource";

type Settings = { configured: boolean; enabled: boolean; url: string | null; secret: string | null };

export function GithubPushSettings({ endpoint }: { endpoint: string }) {
  const path = `${endpoint}/github-hook`;
  const settings = useResource<Settings>(path);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function toggle(enabled: boolean) {
    setSaving(true);
    setError("");
    try {
      await request(path, { method: "PUT", body: JSON.stringify({ enabled }) });
      settings.reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return <section className="panel console-block" aria-labelledby="github-push-title">
    <header className="block-header"><h2 id="github-push-title">GitHub push deploys</h2></header>
    <div className="settings-body">
      {error || settings.error ? <Notice message={error || errorMessage(settings.error)} /> : null}
      {settings.error ? <button className="button secondary" onClick={settings.reload}>Retry</button> : null}
      {!settings.data && !settings.error ? <p role="status" className="muted">Loading GitHub settings…</p> : null}
      {settings.data && !settings.data.configured ? <p className="muted">Configure the API’s public HTTPS webhook URL and signing secret to enable push deploys.</p> : null}
      {settings.data?.configured ? <>
        <p className="muted">Use a repository you control. Pushes to the saved branch can start AWS builds.</p>
        <button className="button secondary" disabled={saving || settings.loading} onClick={() => void toggle(!settings.data?.enabled)}>
          {saving ? "Saving…" : settings.data.enabled ? "Disable push deploys" : "Enable push deploys"}
        </button>
        {settings.data.enabled ? <div className="form move-form">
          <p>Add a GitHub repository webhook for the push event. Choose <code>application/json</code>.</p>
          <label>Payload URL<input value={settings.data.url ?? ""} readOnly /></label>
          <details><summary>Show webhook secret</summary><input aria-label="Webhook secret" value={settings.data.secret ?? ""} readOnly /></details>
        </div> : null}
      </> : null}
    </div>
  </section>;
}
