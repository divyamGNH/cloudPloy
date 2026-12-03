"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { errorMessage, post, servicePath, type Project } from "@/lib/api";
import { Notice } from "./ui";
import { useResource } from "./use-resource";

export function MoveService({ projectId, serviceId, active }: { projectId: string; serviceId: string; active: boolean }) {
  const router = useRouter();
  const projects = useResource<Project[]>("/project/get-all-projects");
  const [target, setTarget] = useState("");
  const [moving, setMoving] = useState(false);
  const [error, setError] = useState("");
  const candidates = projects.data?.filter((project) => project.project_id !== projectId);

  async function move(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!target || moving || active) return;
    setMoving(true);
    setError("");
    try {
      const result = await post<{ projectId: string; serviceId: string }>(
        `/service/project/${encodeURIComponent(projectId)}/services/${encodeURIComponent(serviceId)}/move`,
        { projectId: target },
      );
      router.replace(servicePath(result.projectId, result.serviceId));
    } catch (err) {
      setError(errorMessage(err));
      setMoving(false);
    }
  }

  return <section className="panel console-block" aria-labelledby="move-title">
    <header className="block-header"><h2 id="move-title">Move to project</h2></header>
    <div className="settings-body">
      <p className="muted">The service keeps its deployment history and existing live URL.</p>
      {projects.error ? <><Notice message={errorMessage(projects.error)} /><button className="button secondary" onClick={projects.reload}>Retry</button></> :
        !candidates ? <p className="muted" role="status">Loading projects…</p> :
        !candidates.length ? <p className="muted">Create another project to move this service.</p> :
        <form className="form move-form" method="post" onSubmit={move}>
          <label>Destination project
            <select required value={target} disabled={moving || active} onChange={(event) => setTarget(event.target.value)}>
              <option value="">Select a project</option>
              {candidates.map((project) => <option value={project.project_id} key={project.project_id}>{project.project_name}</option>)}
            </select>
          </label>
          {active ? <p className="muted">Wait for the deployment to finish before moving this service.</p> : null}
          {error ? <Notice message={error} /> : null}
          <button className="button primary" disabled={!target || moving || active}>{moving ? "Moving…" : "Move service"}</button>
        </form>}
    </div>
  </section>;
}
