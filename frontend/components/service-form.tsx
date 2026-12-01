"use client";

import { useState, type FormEvent } from "react";
import { errorMessage, post } from "@/lib/api";
import { Notice } from "./ui";

export function ServiceForm({ projectId, onCancel, onSave }: { projectId: string; onCancel: () => void; onSave: () => void }) {
  const [type, setType] = useState("static_site");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [variables, setVariables] = useState<number[]>([]);
  const web = type === "web_service";

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const field = (name: string) => String(fields.get(name) ?? "").trim();
    const environmentVariables = variables.map((id) => ({ key: field(`key-${id}`), value: String(fields.get(`value-${id}`) ?? "") }));
    const required = ["serviceName", "githubUrl", "branch", "buildCommand", ...(web ? ["language", "region", "startCommand"] : [])];
    if (required.some((name) => !field(name)) || environmentVariables.some(({ key }) => !key)) {
      setError("Fill in the required fields before saving.");
      return;
    }
    if (new Set(environmentVariables.map(({ key }) => key)).size !== environmentVariables.length) {
      setError("Each variable needs a different name.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await post(web ? "/service/new-web-service" : "/service/new-static-site", {
        service: { serviceName: field("serviceName"), projectId },
        config: {
          githubUrl: field("githubUrl"), branch: field("branch"), rootDirectory: field("rootDirectory") || null,
          buildCommand: field("buildCommand"), ...(web ? { language: field("language"), region: field("region"), startCommand: field("startCommand") } : {}),
        },
        environmentVariables,
      });
      onSave();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return <section className="panel form-panel service-form" aria-labelledby="service-form-heading">
    <h2 id="service-form-heading">Add service configuration</h2>
    <p className="muted">Save repository and build settings to this project.</p>
    <form className="form" method="post" onSubmit={save}>
      <div className="fields">
        <label>Service type<select value={type} onChange={(event) => setType(event.target.value)} disabled={busy} autoFocus><option value="static_site">Static site</option><option value="web_service">Web service</option></select></label>
        <label>Service name<input name="serviceName" placeholder="e.g. frontend" maxLength={80} required /></label>
      </div>
      <label>Repository URL<input name="githubUrl" type="url" placeholder="https://github.com/owner/repo" required /></label>
      <div className="fields"><label>Branch<input name="branch" defaultValue="main" required /></label><label>Root directory <span className="field-optional">Optional</span><input name="rootDirectory" placeholder="e.g. apps/web" /></label></div>
      {web ? <div className="fields"><label>Language<input name="language" placeholder="e.g. Node.js" required /></label><label>AWS region<input name="region" defaultValue="ap-south-1" required /></label></div> : null}
      <label>Build command<input className="mono" name="buildCommand" placeholder="npm run build" required /></label>
      {web ? <label>Start command<input className="mono" name="startCommand" placeholder="npm start" required /></label> : null}
      <fieldset className="variables"><legend>Environment variables</legend><p className="muted">For non-secret configuration values.</p>
        {variables.map((id) => <div className="variable-row" key={id}>
          <input name={`key-${id}`} aria-label="Variable name" placeholder="KEY" required />
          <input name={`value-${id}`} aria-label="Variable value" placeholder="Value" />
          <button type="button" className="button secondary" disabled={busy} onClick={() => setVariables((rows) => rows.filter((row) => row !== id))}>Remove</button>
        </div>)}
        <button type="button" className="button secondary" disabled={busy} onClick={() => setVariables((rows) => [...rows, (rows.at(-1) ?? 0) + 1])}>Add variable</button>
      </fieldset>
      {error ? <Notice message={error} /> : null}
      <div className="actions"><button type="button" className="button secondary" onClick={onCancel} disabled={busy}>Cancel</button><button className="button primary" disabled={busy}>{busy ? "Saving…" : "Save service"}</button></div>
    </form>
  </section>;
}
