import fs from "node:fs";
import path from "node:path";

export interface GitInfo {
  defaultBranch: string | null;
  gitRemoteUrl: string | null;
}

/**
 * Reads `.git/HEAD` and `.git/config` directly rather than taking a
 * `simple-git` dependency or shelling out to `git` (research.md "Git
 * branch/remote detection without simple-git") — this phase only ever
 * displays this information, it never performs a real Git operation.
 */
export function detectGit(dir: string): GitInfo | null {
  const gitDir = path.join(dir, ".git");
  if (!fs.existsSync(gitDir)) return null;

  return {
    defaultBranch: readBranch(gitDir),
    gitRemoteUrl: readOriginUrl(gitDir),
  };
}

function readBranch(gitDir: string): string | null {
  const headPath = path.join(gitDir, "HEAD");
  if (!fs.existsSync(headPath)) return null;

  const content = fs.readFileSync(headPath, "utf-8").trim();
  const match = content.match(/^ref:\s*refs\/heads\/(.+)$/);
  if (match) return match[1];
  // Detached HEAD: content is a raw commit SHA — no branch name to report.
  return null;
}

function readOriginUrl(gitDir: string): string | null {
  const configPath = path.join(gitDir, "config");
  if (!fs.existsSync(configPath)) return null;

  const lines = fs.readFileSync(configPath, "utf-8").split(/\r?\n/);
  let inOriginSection = false;

  for (const line of lines) {
    const sectionMatch = line.match(/^\s*\[([^\]\s"]+)(?:\s+"([^"]+)")?\]\s*$/);
    if (sectionMatch) {
      inOriginSection = sectionMatch[1] === "remote" && sectionMatch[2] === "origin";
      continue;
    }
    if (inOriginSection) {
      const urlMatch = line.match(/^\s*url\s*=\s*(.+?)\s*$/);
      if (urlMatch) return urlMatch[1];
    }
  }
  return null;
}
