import type { DetectionCandidate, Detector } from "./types.js";
import { detectJavaMaven, detectJavaGradle } from "./java.js";
import { detectDotnet } from "./dotnet.js";
import { detectNode } from "./node.js";
import { detectPython } from "./python.js";
import { detectGo } from "./go.js";
import { detectRust } from "./rust.js";
import { detectDocker } from "./docker.js";

/**
 * One independent, pure, read-only detector per ecosystem (Constitution IV —
 * adding an 8th ecosystem is adding one function here, not editing a
 * monolithic conditional). None of these execute a package manager or build
 * tool (Constitution V); they only read well-known marker files.
 *
 * Detectors never descend into node_modules/, .git/objects/, target/, dist/,
 * build/, bin/, obj/ — those hold copies of manifests from dependencies or
 * build output, not the project's own (research.md "Detection
 * implementation").
 */
const DETECTORS: Detector[] = [
  detectJavaMaven,
  detectJavaGradle,
  detectDotnet,
  detectNode,
  detectPython,
  detectGo,
  detectRust,
  detectDocker,
];

export function detectEcosystems(dir: string): DetectionCandidate[] {
  const candidates: DetectionCandidate[] = [];
  for (const detect of DETECTORS) {
    const candidate = detect(dir);
    if (candidate) candidates.push(candidate);
  }
  return candidates;
}
