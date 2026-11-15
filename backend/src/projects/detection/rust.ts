import fs from "node:fs";
import path from "node:path";
import type { DetectionCandidate } from "./types.js";

export function detectRust(dir: string): DetectionCandidate | null {
  if (!fs.existsSync(path.join(dir, "Cargo.toml"))) return null;
  return { ecosystem: "rust", projectType: "rust", language: "Rust", framework: null };
}
