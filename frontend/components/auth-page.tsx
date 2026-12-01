"use client";

import type { FormEvent } from "react";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { errorMessage, post } from "@/lib/api";
import { Brand, Icon, Notice, Pipeline } from "./ui";
import { ThemeSwitch } from "./theme-switch";

export function AuthPage({ mode, created = false }: { mode: "login" | "signup"; created?: boolean }) {
  const signup = mode === "signup";
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const fields = new FormData(event.currentTarget);
    try {
      await post(`/auth/${mode}`, Object.fromEntries(fields));
      router.replace(signup ? "/login?created=1" : "/dashboard");
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return <main className="auth-layout">
    <section className="auth-content">
      <header className="auth-header"><Brand /><ThemeSwitch /></header>
      <div className="auth-form-wrap">
        <h1>{signup ? "Create your account" : "Sign in to CloudPloy"}</h1>
        <p className="muted">{signup ? "Set up your workspace for projects and deployments." : "Open your workspace to manage projects and builds."}</p>
        {created ? <p className="success-note" role="status">Account created. Sign in to open your workspace.</p> : null}
        <form className="form" method="post" onSubmit={submit}>
          {signup ? <label>Name<input name="name" autoComplete="name" required /></label> : null}
          <label>Email<input name="email" type="email" autoComplete="email" placeholder="you@example.com" required /></label>
          <label>Password<input name="password" type="password" autoComplete={signup ? "new-password" : "current-password"} required /></label>
          {error ? <Notice message={error} /> : null}
          <button className="button primary auth-submit" disabled={busy}>{busy ? (signup ? "Creating account…" : "Signing in…") : (signup ? "Create account" : "Sign in")}<Icon name="arrow" size={16} /></button>
        </form>
        <p className="auth-switch">{signup ? "Already have an account?" : "New to CloudPloy?"} <Link href={signup ? "/login" : "/signup"}>{signup ? "Sign in" : "Create an account"}</Link></p>
      </div>
      <span className="auth-footer">CloudPloy Console</span>
    </section>
    <section className="auth-aside" aria-label="Deployment overview">
      <div><h2>From repository<br />to deployment.</h2><p>Publish a static site or build a container image from your GitHub repository.</p><Pipeline dark /></div>
    </section>
  </main>;
}
