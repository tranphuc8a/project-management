import fs from "node:fs";
import path from "node:path";
import type { DetectionCandidate } from "./types.js";

export function detectDocker(dir: string): DetectionCandidate | null {
  const hasCompose =
    fs.existsSync(path.join(dir, "docker-compose.yml")) ||
    fs.existsSync(path.join(dir, "docker-compose.yaml"));
  const hasDockerfile = fs.existsSync(path.join(dir, "Dockerfile"));

  if (!hasCompose && !hasDockerfile) return null;

  return {
    ecosystem: "docker",
    projectType: "docker",
    language: null,
    framework: hasCompose ? "Docker Compose" : "Docker",
  };
}
