import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { runMigrations } from "../../src/config/migrations.js";
import {
  DuplicateNameError,
  TerminalProfileRepository,
  ValidationError,
} from "../../src/terminal-profiles/repository.js";

describe("TerminalProfileRepository", () => {
  let db: DatabaseSync;
  let repo: TerminalProfileRepository;

  beforeEach(() => {
    db = new DatabaseSync(":memory:");
    runMigrations(db);
    repo = new TerminalProfileRepository(db);
  });

  it("rejects an unrecognized shell value", () => {
    expect(() =>
      // @ts-expect-error intentionally invalid for this test
      repo.create({ name: "bad", shell: "ms-dos", arguments: [], envVars: {} }),
    ).toThrow(ValidationError);
  });

  it("enforces unique names", () => {
    repo.create({ name: "Default", shell: "powershell", arguments: [], envVars: {} });
    expect(() =>
      repo.create({ name: "Default", shell: "zsh", arguments: [], envVars: {} }),
    ).toThrow(DuplicateNameError);
  });

  it("round-trips arguments and envVars through JSON (de)serialization", () => {
    const created = repo.create({
      name: "With args",
      shell: "git-bash",
      arguments: ["-l", "-i"],
      envVars: { FOO: "bar" },
    });
    const fetched = repo.get(created.id);
    expect(fetched.arguments).toEqual(["-l", "-i"]);
    expect(fetched.envVars).toEqual({ FOO: "bar" });
  });
});
