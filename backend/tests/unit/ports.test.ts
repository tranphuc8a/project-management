import os from "node:os";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { buildPortEntries, describeConflict, isPortFree, suggestPorts } from "../../src/ports/ports.js";
import type { ListeningSocket, ProcessInfo } from "../../src/host/types.js";
import type { ManagedNode } from "../../src/processes/tree.js";
import { runMigrations } from "../../src/config/migrations.js";
import { ProjectRepository } from "../../src/projects/repository.js";
import { ActionRepository, ValidationError } from "../../src/actions/repository.js";

const socket = (port: number, address: string, pid: number | null, family: 4 | 6 = 4): ListeningSocket => ({
  protocol: "tcp",
  family,
  address,
  port,
  pid,
});
const info = (pid: number, name: string): ProcessInfo => ({
  pid,
  ppid: 1,
  pgid: null,
  name,
  commandLine: null,
  startedAt: 1_000 + pid,
  cpuTimeMs: 0,
  memoryBytes: 0,
});

describe("buildPortEntries", () => {
  const dev = info(10, "node.exe");
  const stranger = info(20, "java.exe");
  const devNode: ManagedNode = {
    info: dev,
    role: "execution-root",
    status: "running",
    owner: { kind: "execution", executionId: 3, actionId: 4, actionName: "Dev", projectId: 5, projectName: "web" },
    children: [],
  };
  const view = { snapshot: [dev, stranger], managed: new Map([["10:1010", devNode]]) };

  it("groups sockets by port and tells managed holders from the rest", () => {
    const entries = buildPortEntries(
      [socket(8080, "0.0.0.0", 20), socket(3000, "127.0.0.1", 10), socket(3000, "::1", 10, 6)],
      view,
      [],
    );
    expect(entries.map((e) => e.port)).toEqual([3000, 8080]);
    expect(entries[0].sockets).toHaveLength(2);
    expect(entries[0].holders).toEqual([
      { pid: 10, name: "node.exe", startedAt: 1010, managed: true, owner: devNode.owner },
    ]);
    expect(entries[1].holders).toEqual([{ pid: 20, name: "java.exe", startedAt: 1020, managed: false, owner: null }]);
  });

  it("lists the actions that expect a port, and reports unknown owners without inventing one", () => {
    const [entry] = buildPortEntries([socket(5432, "0.0.0.0", null)], view, [
      { port: 5432, actionId: 9, actionName: "DB", projectId: 2, projectName: "api" },
      { port: 6379, actionId: 8, actionName: "Cache", projectId: 2, projectName: "api" },
    ]);
    expect(entry.holders).toEqual([]);
    expect(entry.expectedBy).toEqual([{ actionId: 9, actionName: "DB", projectId: 2, projectName: "api" }]);
  });

  it("still reports holders by PID when no process view is available", () => {
    const [entry] = buildPortEntries([socket(3000, "127.0.0.1", 10)], null, []);
    expect(entry.holders).toEqual([{ pid: 10, name: null, startedAt: null, managed: false, owner: null }]);
  });

  it("offers a local URL for loopback and wildcard addresses", () => {
    const entries = buildPortEntries(
      [socket(1, "0.0.0.0", 1), socket(2, "::1", 1, 6), socket(3, "192.168.1.5", 1), socket(4, "fe80::1%5", 1, 6)],
      null,
      [],
    );
    expect(entries.map((e) => e.url)).toEqual([
      "http://localhost:1",
      "http://localhost:2",
      "http://192.168.1.5:3",
      null,
    ]);
  });
});

describe("availability and suggestions", () => {
  const sockets = [socket(3000, "0.0.0.0", 1), socket(3001, "::", 2, 6), socket(3003, "127.0.0.1", 3)];

  it("treats a port as taken when anything listens on it, on any address", () => {
    expect(isPortFree(3001, sockets)).toBe(false);
    expect(isPortFree(3002, sockets)).toBe(true);
  });

  it("suggests the next free ports, never below 1024", () => {
    expect(suggestPorts(3000, sockets)).toEqual([3002, 3004, 3005]);
    expect(suggestPorts(80, [])).toEqual([1024, 1025, 1026]);
  });

  it("summarizes a conflict by its holder", () => {
    const [entry] = buildPortEntries([socket(3000, "0.0.0.0", 10)], { snapshot: [info(10, "node.exe")], managed: new Map() }, []);
    expect(describeConflict({ conflicts: [{ port: 3000, entry }], suggestions: {} })).toBe(
      "Port 3000 is in use by node.exe (PID 10)",
    );
  });
});

describe("expected ports on actions", () => {
  function repository() {
    const db = new DatabaseSync(":memory:");
    runMigrations(db);
    const project = new ProjectRepository(db).create({ name: "web", workingDirectory: os.tmpdir() });
    return { actions: new ActionRepository(db), projectId: project.id };
  }

  it("stores them and lists them per action and project", () => {
    const { actions, projectId } = repository();
    const action = actions.create(projectId, { name: "Dev", category: "run", command: "npm", expectedPorts: [3000, 5173] });
    expect(action.expectedPorts).toEqual([3000, 5173]);
    expect(actions.listPortExpectations()).toEqual([
      { port: 3000, actionId: action.id, actionName: "Dev", projectId, projectName: "web" },
      { port: 5173, actionId: action.id, actionName: "Dev", projectId, projectName: "web" },
    ]);
  });

  it("rejects duplicates, out-of-range ports, and too many", () => {
    const { actions, projectId } = repository();
    const create = (expectedPorts: number[]) =>
      actions.create(projectId, { name: `a${Math.random()}`, category: "run", command: "x", expectedPorts });
    expect(() => create([3000, 3000])).toThrow(ValidationError);
    expect(() => create([0])).toThrow(ValidationError);
    expect(() => create([70_000])).toThrow(ValidationError);
    expect(() => create([1.5])).toThrow(ValidationError);
    expect(() => create(Array.from({ length: 21 }, (_, i) => 3000 + i))).toThrow(ValidationError);
  });
});
