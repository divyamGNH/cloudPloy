"use client";

import { useState, type FormEvent } from "react";
import { errorMessage, post, type DeploymentIds } from "@/lib/api";
import { Notice } from "./ui";
import { BuildFields, isGithubRepository, readBuildFields } from "./build-fields";
import { BuildVariables, readBuildVariables } from "./build-variables";

export function ServiceForm({ projectId, onCancel, onSave }: { projectId: string; onCancel: () => void; onSave: (ids: DeploymentIds) => void }) {
  const [type, setType] = useState("static_site");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const web = type === "web_service";

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const field = (name: string) => String(fields.get(name) ?? "").trim();
    const environmentVariables = readBuildVariables(fields);
    const config = readBuildFields(fields);
    if (!field("serviceName") || !config.buildCommand || (web ? !config.startCommand : !config.publishDirectory) || environmentVariables.some(({ key }) => !key)) {
      setError("Fill in the required fields before saving.");
      return;
    }
    if (!isGithubRepository(config.githubUrl)) {
      setError("Enter the GitHub repository URL, including both the owner and repository name.");
      return;
    }
    if (new Set(environmentVariables.map(({ key }) => key)).size !== environmentVariables.length) {
      setError("Each variable needs a different name.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const deployment = await post<DeploymentIds>(web ? "/service/new-web-service" : "/service/new-static-site", {
        service: { serviceName: field("serviceName"), projectId },
        config,
        environmentVariables,
      });
      onSave(deployment);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return <section className="panel form-panel service-form" aria-labelledby="service-form-heading">
    <h2 id="service-form-heading">New service</h2>
    <p className="muted">Configure the repository and start its first deployment.</p>
    <form className="form" method="post" onSubmit={save}>
      <div className="fields">
        <label>Service type<select value={type} onChange={(event) => setType(event.target.value)} disabled={busy} autoFocus><option value="static_site">Static site</option><option value="web_service">Web service</option></select></label>
        <label>Service name<input name="serviceName" placeholder="e.g. frontend" maxLength={80} required /></label>
      </div>
      <BuildFields staticSite={!web} />
      <BuildVariables />
      {error ? <Notice message={error} /> : null}
      <div className="actions"><button type="button" className="button secondary" onClick={onCancel} disabled={busy}>Cancel</button><button className="button primary" disabled={busy}>{busy ? "Starting deployment…" : "Create and deploy"}</button></div>
    </form>
  </section>;
}
