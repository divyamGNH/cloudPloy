"use client";

import { useState, type FormEvent } from "react";
import { errorMessage, request, type ServiceSummary } from "@/lib/api";
import { BuildFields, isGithubRepository, readBuildFields } from "./build-fields";
import { Notice } from "./ui";
import { BuildVariables, readBuildVariables, type BuildVariable } from "./build-variables";
import { useResource } from "./use-resource";

export function ServiceBuildSettings({ service, endpoint, active, onSave }: {
  service: ServiceSummary;
  endpoint: string;
  active: boolean;
  onSave: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const variables = useResource<BuildVariable[]>(`${endpoint}/build-variables`);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const config = readBuildFields(form);
    if (!isGithubRepository(config.githubUrl)) {
      setError("Enter the GitHub repository URL, including both the owner and repository name.");
      return;
    }
    setSaving(true);
    setSaved(false);
    setError("");
    try {
      await request(`${endpoint}/settings`, { method: "PUT", body: JSON.stringify({
        ...config, ...(variables.data ? { environmentVariables: readBuildVariables(form) } : {}),
      }) });
      setSaved(true);
      onSave();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return <section className="panel console-block" aria-labelledby="build-settings-title">
    <header className="block-header"><h2 id="build-settings-title">Build settings</h2></header>
    <div className="settings-body">
      {active ? <p className="muted">Wait for the current deployment to finish before editing build settings.</p> : null}
      <form className="form" method="post" onSubmit={save} onChange={() => setSaved(false)}>
        <fieldset className="form" aria-label="Repository and build" disabled={saving || active}>
          <BuildFields staticSite={service.type === "static_site"} initial={{
            githubUrl: service.repository_url, branch: service.branch, rootDirectory: service.root_directory,
            buildCommand: service.build_command, publishDirectory: service.publish_directory, startCommand: service.start_command,
          }} />
          {variables.data ? <BuildVariables initial={variables.data} /> : null}
        </fieldset>
        {variables.error ? <div><p className="muted">Build variables couldn’t be loaded.</p><button type="button" className="button secondary" onClick={variables.reload}>Retry variables</button></div> : null}
        {error ? <Notice message={error} /> : null}
        {saved ? <p role="status">Build settings saved. Your next deployment will use them.</p> : null}
        <button className="button primary" disabled={saving || active}>{saving ? "Saving…" : "Save build settings"}</button>
      </form>
    </div>
  </section>;
}
