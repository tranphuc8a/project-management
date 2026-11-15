import fs from "node:fs";
import path from "node:path";
import type { DetectionCandidate } from "./types.js";

function findTopLevel(dir: string, extension: string): string | null {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const match = entries.find((e) => e.isFile() && e.name.endsWith(extension));
  return match ? path.join(dir, match.name) : null;
}

export function detectDotnet(dir: string): DetectionCandidate | null {
  const csproj = findTopLevel(dir, ".csproj");
  const sln = findTopLevel(dir, ".sln");
  if (!csproj && !sln) return null;

  let framework: string | null = "Console Application";
  if (csproj) {
    const content = fs.readFileSync(csproj, "utf-8");
    if (content.includes("Microsoft.AspNetCore")) framework = "ASP.NET Core";
  }

  return { ecosystem: "dotnet", projectType: "dotnet", language: "C#", framework };
}
