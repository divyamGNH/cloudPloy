import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { appError } from "../../errors/appError.js";
import type { BuildConfig } from "../../types/serviceTypes.js";

const runGit = promisify(execFile);

// Resolve the branch once so every deployment builds a fixed commit.
export async function resolveCommit(config: BuildConfig) {
  const ref = config.branch === "HEAD" ? "HEAD" : `refs/heads/${config.branch}`;
  try {
    const { stdout } = await runGit("git", ["ls-remote", "--exit-code", "--", config.githubUrl, ref], {
      timeout: 15_000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    for (const line of stdout.trim().split(/\r?\n/)) {
      const [commit, matchedRef] = line.split("\t");
      if (matchedRef === ref && commit && /^[a-f0-9]{40}$/i.test(commit)) return commit;
    }
  } catch (error) {
    if (typeof error === "object" && error && "code" in error && error.code === "ENOENT") throw error;
  }
  throw appError("COMMIT_NOT_FOUND");
}
