import fs from "node:fs";
import path from "node:path";
import type { DetectionCandidate } from "./types.js";

function readIfExists(filePath: string): string | null {
  return fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf-8") : null;
}

export function detectPython(dir: string): DetectionCandidate | null {
  const requirements = readIfExists(path.join(dir, "requirements.txt"));
  const pyproject = readIfExists(path.join(dir, "pyproject.toml"));
  if (requirements === null && pyproject === null) return null;

  const combined = `${requirements ?? ""}\n${pyproject ?? ""}`;

  let tool = "pip";
  if (fs.existsSync(path.join(dir, "uv.lock"))) tool = "uv";
  else if (pyproject?.includes("[tool.poetry]")) tool = "Poetry";

  let framework: string | null = null;
  if (/fastapi/i.test(combined)) framework = "FastAPI";
  else if (/django/i.test(combined)) framework = "Django";

  return {
    ecosystem: "python",
    projectType: "python",
    language: "Python",
    framework: framework ?? `Python (${tool})`,
  };
}
