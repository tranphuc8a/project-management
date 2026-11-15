import fs from "node:fs";
import path from "node:path";
import type { DetectionCandidate } from "./types.js";

function readIfExists(filePath: string): string | null {
  return fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf-8") : null;
}

const SPRING_BOOT_MARKER = "org.springframework.boot";

export function detectJavaMaven(dir: string): DetectionCandidate | null {
  const content = readIfExists(path.join(dir, "pom.xml"));
  if (content === null) return null;
  const framework = content.includes(SPRING_BOOT_MARKER) ? "Spring Boot" : null;
  return { ecosystem: "java-maven", projectType: "java-maven", language: "Java", framework };
}

export function detectJavaGradle(dir: string): DetectionCandidate | null {
  const content =
    readIfExists(path.join(dir, "build.gradle")) ?? readIfExists(path.join(dir, "build.gradle.kts"));
  if (content === null) return null;
  const framework = content.includes(SPRING_BOOT_MARKER) ? "Spring Boot" : null;
  return { ecosystem: "java-gradle", projectType: "java-gradle", language: "Java", framework };
}
