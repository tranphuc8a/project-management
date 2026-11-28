import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LightMyRequestResponse } from 'fastify';
import { expect } from 'vitest';
import type { ApiFixture } from './api-fixture';

export async function waitUntil<T>(
  read: () => Promise<T | undefined | false> | T | undefined | false,
  timeoutMs = 15_000,
  what = 'condition',
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}.`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Asserts an API error: HTTP status, `error.code` and the domain `details.errorCode`. */
export function expectApiError(
  response: LightMyRequestResponse,
  status: number,
  code: string,
  errorCode?: string,
): Record<string, unknown> {
  expect(response.statusCode, response.body).toBe(status);
  const error = response.json().error as {
    code: string;
    details?: Record<string, unknown>;
  };
  expect(error.code).toBe(code);
  if (errorCode !== undefined) expect(error.details?.errorCode).toBe(errorCode);
  return error.details ?? {};
}

export interface ServiceMarker {
  pid: number;
  at: number;
  greeting: string | null;
}

/**
 * Creates projects, actions and marker directories for orchestration tests, and removes
 * everything (including any process a test left behind) in `cleanup`.
 */
export class OrchestrationHelper {
  readonly markerDir: string;
  private readonly directories: string[] = [];
  private readonly pids = new Set<number>();

  private readonly fixture: ApiFixture;

  private constructor(fixture: ApiFixture, markerDir: string) {
    this.fixture = fixture;
    this.markerDir = markerDir;
    this.directories.push(markerDir);
  }

  static async create(fixture: ApiFixture): Promise<OrchestrationHelper> {
    return new OrchestrationHelper(
      fixture,
      await mkdtemp(join(tmpdir(), 'dwp-server-orch-markers-')),
    );
  }

  api(...args: Parameters<ApiFixture['api']>): ReturnType<ApiFixture['api']> {
    return this.fixture.api(...args);
  }

  async addProject(name: string): Promise<string> {
    const path = await mkdtemp(join(tmpdir(), 'dwp-server-orch-project-'));
    this.directories.push(path);
    await mkdir(join(path, 'sub'), { recursive: true });
    const response = await this.api('POST', '/api/v1/projects', { name, path });
    if (response.statusCode !== 201) throw new Error(`Project setup failed: ${response.body}`);
    return response.json().data.id as string;
  }

  async addAction(
    projectId: string,
    name: string,
    script: string,
    extra: Record<string, unknown> = {},
  ): Promise<string> {
    const response = await this.api('POST', `/api/v1/projects/${projectId}/actions`, {
      category: 'run',
      name,
      executable: process.execPath,
      args: ['-e', script],
      ...extra,
    });
    if (response.statusCode !== 201) throw new Error(`Action setup failed: ${response.body}`);
    return response.json().data.id as string;
  }

  /**
   * A long-running "service". It records its pid, the time it began and the value of `WS_GREETING`
   * in `<name>.up`, after the markers of its dependencies exist (it waits up to 10 s for them and
   * exits 9 otherwise, so a start order that never honours dependencies cannot pass unnoticed).
   * `at` is taken before the wait: the workspace must not spawn a dependent before its dependency.
   */
  serviceScript(name: string, dependsOn: string[] = []): string {
    return (
      `const fs=require('fs'),path=require('path');const begin=Date.now();` +
      `const dir=${JSON.stringify(this.markerDir)};` +
      `for(const d of ${JSON.stringify(dependsOn)}){while(!fs.existsSync(path.join(dir,d+'.up'))){` +
      `if(Date.now()-begin>10000)process.exit(9);` +
      `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20)}}` +
      `fs.writeFileSync(path.join(dir,${JSON.stringify(name + '.up')}),` +
      `JSON.stringify({pid:process.pid,at:begin,greeting:process.env.WS_GREETING??null}));` +
      `console.log('ready');setInterval(()=>{},1000)`
    );
  }

  failingScript(): string {
    return "console.error('boom');process.exit(3)";
  }

  async marker(name: string): Promise<ServiceMarker | null> {
    try {
      const marker = JSON.parse(
        await readFile(join(this.markerDir, `${name}.up`), 'utf8'),
      ) as ServiceMarker;
      this.pids.add(marker.pid);
      return marker;
    } catch {
      return null;
    }
  }

  async cleanup(): Promise<void> {
    // Whatever a test failed to stop: every pid recorded in a marker file.
    for (const file of await readdir(this.markerDir).catch(() => [] as string[])) {
      await this.marker(file.replace(/\.up$/, ''));
    }
    for (const pid of this.pids) {
      if (isAlive(pid)) {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          // already gone
        }
      }
    }
    await Promise.all(this.directories.map((dir) => rm(dir, { recursive: true, force: true })));
  }
}
