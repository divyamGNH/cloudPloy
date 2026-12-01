"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { errorMessage, post, type Project } from "@/lib/api";
import { Icon, Notice, Pipeline } from "./ui";
import { useResource } from "./use-resource";

const dateFormat = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" });

export function Projects() {
  const projects = useResource<Project[]>("/project/get-all-projects");
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const filtered = projects.data?.filter((project) => project.project_name.toLowerCase().includes(search.trim().toLowerCase()));

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const projectName = String(new FormData(event.currentTarget).get("projectName")).trim();
    if (!projectName) {
      setError("Enter a project name.");
      return;
    }

    setBusy(true);
    setError("");
    try {
      const project = await post<Project>("/project/new-project", { projectName });
      dialog.current?.close();
      router.push(`/dashboard/${encodeURIComponent(project.project_id)}`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  function openCreate() {
    setError("");
    dialog.current?.showModal();
  }

  return <>
    <div className="page-heading">
      <div><h1>Projects</h1><p>Group and manage the services that power your applications.</p></div>
      <button className="button primary" onClick={openCreate}><Icon name="plus" size={16} /> New project</button>
    </div>

    {projects.error ? <div className="panel empty"><Notice message={errorMessage(projects.error)} /><button className="button secondary" onClick={projects.reload}>Retry</button></div> :
      !projects.data ? <p className="loading" role="status">Loading projects…</p> :
      projects.data.length === 0 ? <section className="onboarding panel">
        <div className="onboarding-copy"><span className="surface-icon"><Icon name="folder" size={21} /></span><h2>Create your first project</h2><p>Keep related services together, like a frontend and the API it talks to.</p><button className="button secondary" onClick={openCreate}>Create project <Icon name="arrow" size={16} /></button></div>
        <Pipeline />
      </section> :
      <section aria-label="Your projects">
        <div className="list-tools"><h2>Your projects <span className="count">{projects.data.length}</span></h2><label className="search"><Icon name="search" size={16} /><input aria-label="Search projects" placeholder="Search projects" type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label></div>
        <div className="panel">
          {!filtered?.length ? <p className="empty muted">No projects match that search.</p> :
            <ul className="resource-list">{filtered.map((project) => <li key={project.project_id}>
              <Link className="resource-row" href={`/dashboard/${encodeURIComponent(project.project_id)}`}>
                <span className="surface-icon"><Icon name="folder" /></span>
                <span className="row-title">{project.project_name}<small>Project</small></span>
                <span className="row-meta">Created {dateFormat.format(new Date(project.created_at))}</span><Icon name="chevron" size={16} />
              </Link>
            </li>)}</ul>}
        </div>
      </section>}

    <dialog ref={dialog} className="dialog" aria-labelledby="create-heading" onCancel={(event) => { if (busy) event.preventDefault(); }}>
      <h2 id="create-heading">New project</h2>
      <p className="muted">Give your project a name to organize its services.</p>
      <form className="form" method="post" onSubmit={create}>
        <label>Project name<input name="projectName" placeholder="e.g. Connectly" required maxLength={80} autoFocus /></label>
        {error ? <Notice message={error} /> : null}
        <div className="actions"><button type="button" className="button secondary" disabled={busy} onClick={() => dialog.current?.close()}>Cancel</button><button className="button primary" disabled={busy}>{busy ? "Creating…" : "Create project"}</button></div>
      </form>
    </dialog>
  </>;
}
