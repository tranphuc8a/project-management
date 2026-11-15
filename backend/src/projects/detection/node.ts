import fs from "node:fs";
import path from "node:path";
import type { DetectionCandidate } from "./types.js";

interface PackageJson {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

function detectPackageManager(dir: string): string {
  if (fs.existsSync(path.join(dir, "pnpm-lock.yaml"))) return "pnpm";
  if (fs.existsSync(path.join(dir, "yarn.lock"))) return "yarn";
  return "npm";
}

function detectFramework(pkg: PackageJson): string | null {
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  if (deps.next) return "Next.js";
  if (deps.react) return "React";
  if (deps.vue) return "Vue";
  return null;
}

export function detectNode(dir: string): DetectionCandidate | null {
  const pkgPath = path.join(dir, "package.json");
  if (!fs.existsSync(pkgPath)) return null;

  let pkg: PackageJson;
  try {
    pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
  } catch {
    pkg = {};
  }

  const packageManager = detectPackageManager(dir);
  const framework = detectFramework(pkg);
  const hasTypeScript = fs.existsSync(path.join(dir, "tsconfig.json"));

  return {
    ecosystem: "node",
    projectType: "node",
    language: hasTypeScript ? "TypeScript" : "JavaScript",
    framework: framework ?? `Node.js (${packageManager})`,
  };
}
