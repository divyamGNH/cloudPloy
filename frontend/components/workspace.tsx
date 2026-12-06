"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ApiError, errorMessage, post } from "@/lib/api";
import { Brand, Icon, Notice } from "./ui";
import { ThemeSwitch } from "./theme-switch";
import { useResource } from "./use-resource";

export function Workspace({ children, section }: { children: React.ReactNode; section: "projects" | "deploy" }) {
  const router = useRouter();
  const session = useResource<{ userId: string }>("/auth/me", 60_000);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState("");
  const unauthorized = session.error instanceof ApiError && session.error.status === 401;

  useEffect(() => {
    if (unauthorized) router.replace("/login");
  }, [router, unauthorized]);

  async function logout() {
    setSigningOut(true);
    setError("");
    try {
      await post("/auth/logout");
      router.replace("/login");
    } catch (err) {
      setError(errorMessage(err));
      setSigningOut(false);
    }
  }

  return <div className="workspace">
    <a className="skip-link" href="#main">Skip to content</a>
    <aside className="sidebar">
      <div className="sidebar-brand"><Brand /></div>
      <div className="sidebar-body">
        <div className="workspace-name"><span className="workspace-glyph">P</span><span>Personal workspace<small>CloudPloy Console</small></span></div>
        <nav aria-label="Workspace">
          <Link className="nav-item" aria-current={section === "projects" ? "page" : undefined} href="/dashboard"><Icon name="folder" /> Projects</Link>
          <Link className="nav-item" aria-current={section === "deploy" ? "page" : undefined} href="/new-service"><Icon name="rocket" /> Deploy</Link>
        </nav>
      </div>
      <div className="sidebar-footer">
        <ThemeSwitch />
        {session.data ? <button type="button" className="nav-item" disabled={signingOut} onClick={logout}><Icon name="logout" /> {signingOut ? "Signing out…" : "Sign out"}</button> : null}
      </div>
    </aside>
    <div className="workspace-main">
      <header className="topbar"><span>Workspace</span><Icon name="chevron" size={13} /><strong>{section === "projects" ? "Projects" : "Deploy"}</strong></header>
      <main id="main" className="main-content">
        {error ? <Notice message={error} /> : null}
        {session.data ? children : session.error && !unauthorized ? <div className="panel empty"><Notice message={errorMessage(session.error)} /><button className="button secondary" onClick={session.reload}>Retry</button></div> : <p className="loading" role="status">{unauthorized ? "Opening sign in…" : "Loading workspace…"}</p>}
      </main>
    </div>
  </div>;
}
