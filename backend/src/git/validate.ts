import path from "node:path";

/**
 * Developer-supplied values that become Git arguments (FR-039). Paths always go
 * after `--`; everything else is refused if Git could read it as an option.
 */
export class GitArgumentError extends Error {}

/** A path inside the repository, as Git prints it ("src/a.ts"); never absolute, never escaping it. */
export function repoPath(repoRoot: string, value: unknown): string {
  if (typeof value !== "string" || value === "" || value.includes("\0")) {
    throw new GitArgumentError("A file path is required");
  }
  if (path.isAbsolute(value) || /^[a-zA-Z]:/.test(value)) throw new GitArgumentError(`Not a path inside the repository: ${value}`);
  const root = path.resolve(repoRoot);
  const resolved = path.resolve(root, value);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new GitArgumentError(`Not a path inside the repository: ${value}`);
  }
  return value;
}

export function repoPaths(repoRoot: string, value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0) throw new GitArgumentError("At least one path is required");
  return value.map((p) => repoPath(repoRoot, p));
}

/** A ref, remote name, or URL: non-empty, one line, and not something Git would parse as an option. */
export function plainValue(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim() === "") throw new GitArgumentError(`${label} is required`);
  if (value.startsWith("-")) throw new GitArgumentError(`${label} must not start with "-"`);
  if (/[\0\r\n]/.test(value)) throw new GitArgumentError(`${label} must be a single line`);
  return value;
}

/** A full or abbreviated commit id. */
export function commitId(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f]{4,64}$/i.test(value)) throw new GitArgumentError("A commit id is required");
  return value;
}

/** A single folder name to clone into: no separators, no "." or "..". */
export function folderName(value: unknown): string {
  const name = plainValue(value, "Folder name");
  if (/[\\/:*?"<>|]/.test(name) || name === "." || name === "..") {
    throw new GitArgumentError("Folder name must be a single folder, without path separators");
  }
  return name;
}
