"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { errorMessage, httpUrl, request, servicePath, type Project, type ProjectDeployment, type ServiceSummary } from "@/lib/api";
import { Icon, Notice } from "./ui";
import { useResource } from "./use-resource";
import { ServiceForm } from "./service-form";
import { DeploymentBadge, deploymentIsRunning, DeploymentTime } from "./deployment-display";

function EmptyProject({ projectId }: { projectId: string }) {
  const { data } = useResource<Project[]>("/project/get-all-projects");
  const quick = data?.find((project) => project.project_id !== projectId && project.project_name === "Quick deployments");
  return <div className="project-empty">
    <Icon name="server" size={22} />
    <h3>No services in this project</h3>
    <p className="muted">Add a static site or web service to get started.</p>
    {quick ? <Link className="button secondary" href={`/dashboard/${encodeURIComponent(quick.project_id)}`}>Open Quick deployments <Icon name="arrow" size={15} /></Link> : null}
  </div>;
}

export function ProjectDetail({ projectId }: { projectId: string }) {
  const id = encodeURIComponent(projectId);
  const project = useResource<Project>(`/project/get-project/${id}`);
  const services = useResource<ServiceSummary[]>(`/service/project/${id}`);
  const activity = useResource<ProjectDeployment[]>(`/service/project/${id}/activity`);
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [showForm, setShowForm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  const [type, setType] = useState("all");
  const serviceList = services.data;
  const entries = serviceList?.filter((service) => type === "all" || service.type === type);
  const building = serviceList?.some((service) => deploymentIsRunning(service.latest_deployment_status));
  const reloadServices = services.reload;
  const reloadActivity = activity.reload;

  useEffect(() => {
    if (!building) return;
    const timer = window.setInterval(() => { reloadServices(); reloadActivity(); }, 5000);
    return () => window.clearInterval(timer);
  }, [building, reloadServices, reloadActivity]);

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
    <nav className="project-crumbs" aria-label="Breadcrumb"><Link href="/dashboard">Projects</Link><Icon name="chevron" size={14} /><span aria-current="page">{project.data?.project_name ?? "Project"}</span></nav>
    {project.error ? <div className="panel empty"><Notice message={errorMessage(project.error)} /><button className="button secondary" onClick={project.reload}>Retry</button></div> :
      !project.data ? <p className="loading" role="status">Loading project…</p> :
      <>
        <div className="page-heading project-heading"><div className="project-title"><span className="surface-icon"><Icon name="folder" size={23} /></span><h1>{project.data.project_name}</h1></div>
          <button className="button primary" onClick={() => setShowForm(true)} disabled={showForm}><Icon name="plus" size={16} /> Add service</button>
        </div>
        {showForm ? <ServiceForm projectId={projectId} onCancel={() => setShowForm(false)} onSave={(ids) => router.push(`${servicePath(ids.ProjectID, ids.ServiceID)}?deployment=${encodeURIComponent(ids.DeploymentID)}`)} /> : null}
        <div className="project-board">
          <section className="panel console-block" aria-labelledby="project-services">
            <header className="block-header"><h2 id="project-services">Services {serviceList ? <span className="count">{serviceList.length}</span> : null}</h2>
              {Boolean(serviceList?.length) ? <select className="service-filter" aria-label="Filter by service type" value={type} onChange={(event) => setType(event.target.value)}>
                <option value="all">All types</option><option value="static_site">Static sites</option><option value="web_service">Web services</option>
              </select> : null}
            </header>
            {services.error ? <div className="empty"><Notice message={errorMessage(services.error)} /><button className="button secondary" onClick={services.reload}>Retry services</button></div> :
              !serviceList ? <p className="loading" role="status">Loading services…</p> :
              !serviceList.length ? <EmptyProject projectId={projectId} /> :
              !entries?.length ? <p className="inventory-empty muted">No services match this type.</p> :
              <table className="service-table">
                <thead><tr><th scope="col">Name</th><th scope="col">Type</th><th scope="col">Latest deploy</th><th scope="col"><span className="sr-only">Live URL</span></th></tr></thead>
                <tbody>{entries.map((service) => {
                  const url = httpUrl(service.deployment_url);
                  const staticSite = service.type === "static_site";
                  return <tr key={service.service_id}>
                    <th scope="row"><Link className="table-service-link" href={servicePath(projectId, service.service_id)}>
                      <span className="surface-icon"><Icon name={staticSite ? "globe" : "box"} size={17} /></span>
                      <span className="row-title">{service.service_name}<small><span className="mobile-service-kind">{staticSite ? "Static site" : "Web service"}</span>{service.branch ? <code>{service.branch}</code> : null}</small></span>
                    </Link></th>
                    <td>{staticSite ? "Static site" : "Web service"}</td>
                    <td><DeploymentBadge status={service.latest_deployment_status} historical={service.latest_deployment_id !== service.current_deployment_id} /></td>
                    <td>{url ? <a className="live-icon" href={url} target="_blank" rel="noreferrer" aria-label={`Open ${service.service_name} live URL`} title="Open live URL"><Icon name="external" size={16} /></a> : null}</td>
                  </tr>;
                })}</tbody>
              </table>}
          </section>
          <section className="panel console-block" aria-labelledby="recent-deployments">
            <header className="block-header"><h2 id="recent-deployments">Recent deployments</h2></header>
              {activity.error ? <div className="empty"><Notice message={errorMessage(activity.error)} /><button className="button secondary" onClick={activity.reload}>Retry deployments</button></div> :
                !activity.data ? <p className="loading" role="status">Loading deployments…</p> :
                !activity.data.length ? <p className="inventory-empty muted">No deployments in this project yet.</p> :
                <ul className="resource-list">{activity.data.map((run) => <li key={run.deployment_id}>
                  <Link className="project-event" href={`${servicePath(projectId, run.service_id)}?deployment=${encodeURIComponent(run.deployment_id)}`}>
                    <span className="row-title">{run.service_name}<small><DeploymentTime date={run.created_at} /></small></span>
                    <DeploymentBadge status={run.deployment_status} historical={!run.is_current} />
                  </Link>
                </li>)}</ul>}
          </section>
        </div>
        <details className="panel project-settings-block">
          <summary>Project settings <Icon name="chevron" size={15} /></summary>
          <div><button className="button danger" onClick={() => { setError(""); dialog.current?.showModal(); }}>Delete project</button></div>
        </details>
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
