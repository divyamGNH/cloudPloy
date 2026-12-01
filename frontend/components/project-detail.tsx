"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { errorMessage, httpUrl, request, type Project, type Service } from "@/lib/api";
import { Icon, Notice } from "./ui";
import { useResource } from "./use-resource";
import { ServiceForm } from "./service-form";

export function ProjectDetail({ projectId }: { projectId: string }) {
  const id = encodeURIComponent(projectId);
  const project = useResource<Project>(`/project/get-project/${id}`);
  const services = useResource<Service[]>(`/service/project/${id}`);
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [showForm, setShowForm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");

  async function deleteProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setDeleting(true);
    setError("");
    try {
      await request(`/project/delete-project/${id}`, { method: "DELETE" });
      dialog.current?.close();
      router.replace("/dashboard");
    } catch (err) {
      setError(errorMessage(err));
      setDeleting(false);
    }
  }

  return <>
    <Link className="back-link" href="/dashboard"><Icon name="back" size={16} /> All projects</Link>
    {project.error ? <div className="panel empty"><Notice message={errorMessage(project.error)} /><button className="button secondary" onClick={project.reload}>Retry</button></div> :
      !project.data ? <p className="loading" role="status">Loading project…</p> :
      <>
        <div className="page-heading"><div><h1>{project.data.project_name}</h1><p>Manage the service configurations in this project.</p></div>
          <button className="button primary" onClick={() => setShowForm(true)} disabled={showForm}><Icon name="plus" size={16} /> Add service</button>
        </div>
        {showForm ? <ServiceForm projectId={projectId} onCancel={() => setShowForm(false)} onSave={() => { setShowForm(false); services.reload(); }} /> : null}
        <section aria-labelledby="services-heading">
          <div className="list-tools"><h2 id="services-heading">Services {services.data ? <span className="count">{services.data.length}</span> : null}</h2><Link className="button secondary" href="/new-service">Open deploy console <Icon name="arrow" size={16} /></Link></div>
          <div className="panel">
            {services.error ? <div className="empty"><Notice message={errorMessage(services.error)} /><button className="button secondary" onClick={services.reload}>Retry</button></div> :
              !services.data ? <p className="loading" role="status">Loading services…</p> :
              !services.data.length ? <div className="empty"><span className="surface-icon"><Icon name="server" /></span><h3>No services yet</h3><p className="muted">Add a static site or web service configuration to this project.</p>{showForm ? null : <button className="button secondary" onClick={() => setShowForm(true)}>Add service</button>}</div> :
              <ul className="resource-list">{services.data.map((service) => {
                const url = httpUrl(service.deployment_url);
                return <li className="resource-row" key={service.service_id}>
                  <span className="surface-icon"><Icon name={service.type === "static_site" ? "globe" : "box"} /></span>
                  <span className="row-title">{service.service_name}<small>{service.type === "static_site" ? "Static site" : "Web service"}</small></span>
                  <span className="status neutral">{service.service_status}</span>
                  {url ? <a className="button secondary" href={url} target="_blank" rel="noreferrer">Open site <Icon name="external" size={14} /></a> : null}
                </li>;
              })}</ul>}
          </div>
        </section>
        <section className="project-settings"><h2>Project settings</h2><button className="button danger" onClick={() => { setError(""); dialog.current?.showModal(); }}>Delete project</button></section>
        <dialog ref={dialog} className="dialog" aria-labelledby="delete-heading" onCancel={(event) => { if (deleting) event.preventDefault(); }}>
          <h2 id="delete-heading">Delete {project.data.project_name}?</h2>
          <p className="muted">This deletes the project and its service records from CloudPloy. Manage any deployed AWS resources separately.</p>
          <form className="form" onSubmit={deleteProject}>
            {error ? <Notice message={error} /> : null}
            <div className="actions"><button type="button" className="button secondary" autoFocus disabled={deleting} onClick={() => dialog.current?.close()}>Cancel</button><button className="button danger" disabled={deleting}>{deleting ? "Deleting…" : "Delete project"}</button></div>
          </form>
        </dialog>
      </>}
  </>;
}
