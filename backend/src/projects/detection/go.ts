import fs from "node:fs";
import path from "node:path";
import type { DetectionCandidate } from "./types.js";

export function detectGo(dir: string): DetectionCandidate | null {
  if (!fs.existsSync(path.join(dir, "go.mod"))) return null;
  return { ecosystem: "go", projectType: "go", language: "Go", framework: null };
}
