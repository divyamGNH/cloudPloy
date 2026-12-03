export function isGithubRepository(value: string) {
  try {
    const url = new URL(value);
    return url.origin === "https://github.com" && !url.username && !url.password && !url.search && !url.hash &&
      /^\/[\w.-]+\/[\w.-]+\/?$/.test(url.pathname);
  } catch {
    return false;
  }
}

type BuildFieldsProps = {
  staticSite: boolean;
  initial?: {
    githubUrl?: string | null;
    branch?: string | null;
    rootDirectory?: string | null;
    buildCommand?: string | null;
    publishDirectory?: string | null;
    startCommand?: string | null;
  };
};

export function BuildFields({ staticSite, initial }: BuildFieldsProps) {
  return <>
    <label>GitHub repository URL<input name="githubUrl" type="url" autoComplete="url" defaultValue={initial?.githubUrl ?? ""} placeholder="https://github.com/owner/repo" required /><small>Use the repo URL, such as github.com/owner/repo.</small></label>
    <div className="fields">
      <label>Branch<input name="branch" defaultValue={initial?.branch === "HEAD" ? "" : initial?.branch ?? ""} placeholder="Repository default" /></label>
      <label>Root directory<input name="rootDirectory" defaultValue={initial?.rootDirectory ?? ""} placeholder="Repository root" /></label>
    </div>
    <label>Build command<input key={String(staticSite)} className="mono" name="buildCommand" defaultValue={initial?.buildCommand ?? (staticSite ? "npm run build" : "")} required /></label>
    {staticSite ?
      <label>Publish directory<input className="mono" name="publishDirectory" defaultValue={initial?.publishDirectory ?? "dist"} required /><small>Relative to the build root. Must contain an index.html file.</small></label> :
      <label>Start command<input className="mono" name="startCommand" defaultValue={initial?.startCommand ?? ""} placeholder="npm start" required /><small>Railpack detects the runtime from the repository.</small></label>}
  </>;
}

export function readBuildFields(fields: FormData) {
  const read = (name: string) => String(fields.get(name) ?? "").trim();
  return {
    githubUrl: read("githubUrl"), branch: read("branch"), rootDirectory: read("rootDirectory"),
    buildCommand: read("buildCommand"), publishDirectory: read("publishDirectory"), startCommand: read("startCommand"),
  };
}
