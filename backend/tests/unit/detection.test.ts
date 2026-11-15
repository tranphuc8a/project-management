import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { detectEcosystems } from "../../src/projects/detection/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(__dirname, "fixtures", "detection");

describe("detectEcosystems", () => {
  it("detects Java/Maven with a Spring Boot marker", () => {
    const candidates = detectEcosystems(path.join(FIXTURES, "java-maven"));
    expect(candidates).toEqual([
      { ecosystem: "java-maven", projectType: "java-maven", language: "Java", framework: "Spring Boot" },
    ]);
  });

  it("detects Java/Gradle without a Spring Boot marker", () => {
    const candidates = detectEcosystems(path.join(FIXTURES, "java-gradle"));
    expect(candidates).toEqual([
      { ecosystem: "java-gradle", projectType: "java-gradle", language: "Java", framework: null },
    ]);
  });

  it("detects .NET with an ASP.NET Core marker", () => {
    const candidates = detectEcosystems(path.join(FIXTURES, "dotnet"));
    expect(candidates).toEqual([
      { ecosystem: "dotnet", projectType: "dotnet", language: "C#", framework: "ASP.NET Core" },
    ]);
  });

  it("detects a React Node project via package.json + lockfile", () => {
    const candidates = detectEcosystems(path.join(FIXTURES, "node-react"));
    expect(candidates).toEqual([
      { ecosystem: "node", projectType: "node", language: "JavaScript", framework: "React" },
    ]);
  });

  it("detects a FastAPI Python project via requirements.txt", () => {
    const candidates = detectEcosystems(path.join(FIXTURES, "python-fastapi"));
    expect(candidates).toEqual([
      { ecosystem: "python", projectType: "python", language: "Python", framework: "FastAPI" },
    ]);
  });

  it("detects Go via go.mod", () => {
    const candidates = detectEcosystems(path.join(FIXTURES, "go-project"));
    expect(candidates).toEqual([{ ecosystem: "go", projectType: "go", language: "Go", framework: null }]);
  });

  it("detects Rust via Cargo.toml", () => {
    const candidates = detectEcosystems(path.join(FIXTURES, "rust-project"));
    expect(candidates).toEqual([
      { ecosystem: "rust", projectType: "rust", language: "Rust", framework: null },
    ]);
  });

  it("detects Docker via Dockerfile", () => {
    const candidates = detectEcosystems(path.join(FIXTURES, "docker-project"));
    expect(candidates).toEqual([
      { ecosystem: "docker", projectType: "docker", language: null, framework: "Docker" },
    ]);
  });

  it("returns every matching candidate for an ambiguous directory (FR-007)", () => {
    const candidates = detectEcosystems(path.join(FIXTURES, "ambiguous"));
    const ecosystems = candidates.map((c) => c.ecosystem).sort();
    expect(ecosystems).toEqual(["java-maven", "node"]);
  });

  it("returns no candidates for a directory with no known markers", () => {
    const candidates = detectEcosystems(path.join(FIXTURES, "unknown"));
    expect(candidates).toEqual([]);
  });
});
