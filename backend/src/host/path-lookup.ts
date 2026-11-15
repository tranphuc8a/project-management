import fs from "node:fs";
import path from "node:path";

/**
 * Generic "is this executable name findable on PATH" scan, shared by both
 * platform adapters (it does not itself branch on platform — each adapter
 * supplies its own list of candidate names/extensions per Constitution III).
 * Read-only filesystem checks only; never spawns or runs anything.
 */
export function isOnPath(candidateNames: string[]): boolean {
  const pathEnv = process.env.PATH ?? process.env.Path ?? "";
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);

  for (const dir of dirs) {
    for (const name of candidateNames) {
      try {
        if (fs.existsSync(path.join(dir, name))) return true;
      } catch {
        // unreadable PATH entry — skip it, don't fail the whole check
      }
    }
  }
  return false;
}
