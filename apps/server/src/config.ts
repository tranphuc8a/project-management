import { homedir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_SAMPLE_INTERVAL_MS, MIN_SAMPLE_INTERVAL_MS } from '@dwp/modules';

export interface ServerConfig {
  host: '127.0.0.1';
  port: number;
  webPort: number;
  devUiPorts: number[];
  dataDirectory: string;
  /** Executions running at once; further ones wait in the queue (FR-005). */
  maxConcurrentExecutions: number;
  /** Interval of the periodic metric sampler in ms; 0 turns the sampler off. */
  metricsIntervalMs: number;
  /** Terminal sessions running at once (`DWP_MAX_TERMINAL_SESSIONS`); omitted = the module default (16). */
  maxTerminalSessions?: number;
  /**
   * Workspace DAG canvas (`DWP_WORKSPACE_DAG`, default on). Off hides the Canvas tab so the Workspace
   * screen falls back to the list view; stored graphs and the API keep working either way.
   */
  workspaceDag?: boolean;
  /**
   * Run actions in a pseudo-terminal on request (`DWP_EXEC_TTY=on|off`; default on, but off on
   * Windows where ConPTY is unverified). Off: `tty` runs are refused and `GET /health` does not
   * announce `executions.tty`.
   */
  execTty?: boolean;
}

function parsePort(name: string, value: string | undefined, fallback?: number): number {
  if (value === undefined || value.trim().length === 0) {
    if (fallback !== undefined) {
      return fallback;
    }
    throw new Error(`${name} must be an integer TCP port between 1 and 65535.`);
  }

  const port = Number(value.trim());
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`${name} must be an integer TCP port between 1 and 65535.`);
  }
  return port;
}

function parseMaxConcurrentExecutions(value: string | undefined): number {
  // Default sized so a five-service workspace (SC-003) never queues behind its own members.
  if (value === undefined || value.trim().length === 0) return 16;
  const parsed = Number(value.trim());
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 64) {
    throw new Error('DWP_MAX_CONCURRENT_EXECUTIONS must be an integer between 1 and 64.');
  }
  return parsed;
}

function parseMaxTerminalSessions(value: string | undefined): number | undefined {
  if (value === undefined || value.trim().length === 0) return undefined;
  const parsed = Number(value.trim());
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 64) {
    throw new Error('DWP_MAX_TERMINAL_SESSIONS must be an integer between 1 and 64.');
  }
  return parsed;
}

/** On unless the variable says otherwise: `0`/`false`/`off`/`no` turn it off, `1`/`true`/`on`/`yes` keep it on. */
export function parseWorkspaceDag(value: string | undefined): boolean {
  const text = value?.trim().toLowerCase() ?? '';
  if (text === '' || ['1', 'true', 'on', 'yes'].includes(text)) return true;
  if (['0', 'false', 'off', 'no'].includes(text)) return false;
  throw new Error('DWP_WORKSPACE_DAG must be one of 1, 0, true, false, on, off, yes, no.');
}

/** `on`/`off` (also 1/0, true/false, yes/no); empty = on, except `off` on Windows. */
export function parseExecTty(
  value: string | undefined,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const text = value?.trim().toLowerCase() ?? '';
  if (text === '') return platform !== 'win32';
  if (['1', 'true', 'on', 'yes'].includes(text)) return true;
  if (['0', 'false', 'off', 'no'].includes(text)) return false;
  throw new Error('DWP_EXEC_TTY must be one of on, off, 1, 0, true, false, yes, no.');
}

function parseMetricsIntervalMs(value: string | undefined): number {
  if (value === undefined || value.trim().length === 0) return DEFAULT_SAMPLE_INTERVAL_MS;
  const parsed = Number(value.trim());
  if (
    !Number.isInteger(parsed) ||
    (parsed !== 0 && parsed < MIN_SAMPLE_INTERVAL_MS) ||
    parsed > 86_400_000
  ) {
    throw new Error(
      `DWP_METRICS_INTERVAL_MS must be 0 (off) or an integer between ${MIN_SAMPLE_INTERVAL_MS} and 86400000.`,
    );
  }
  return parsed;
}

function parseAdditionalUiPorts(value: string | undefined): number[] {
  if (!value) {
    return [];
  }

  const values = value.split(',').map((item) => item.trim());
  if (values.some((item) => item.length === 0)) {
    throw new Error('DWP_DEV_UI_PORTS must be a comma-separated list of TCP ports.');
  }
  return [...new Set(values.map((item) => parsePort('DWP_DEV_UI_PORTS', item)))];
}

export function loadServerConfig(environment: NodeJS.ProcessEnv = process.env): ServerConfig {
  const defaultDataDirectory =
    process.platform === 'win32'
      ? join(environment.APPDATA ?? homedir(), 'dev-workspace-portal')
      : join(homedir(), '.local', 'share', 'dev-workspace-portal');
  const configuredDataDirectory = environment.DWP_DATA_DIR?.trim();
  if (configuredDataDirectory === '') {
    throw new Error('DWP_DATA_DIR must be a non-empty local directory path.');
  }
  const dataDirectory = configuredDataDirectory ?? defaultDataDirectory;

  const maxTerminalSessions = parseMaxTerminalSessions(environment.DWP_MAX_TERMINAL_SESSIONS);
  return {
    host: '127.0.0.1',
    port: parsePort('DWP_PORT', environment.DWP_PORT, 7800),
    webPort: parsePort('DWP_WEB_PORT', environment.DWP_WEB_PORT, 5180),
    devUiPorts: parseAdditionalUiPorts(environment.DWP_DEV_UI_PORTS),
    dataDirectory,
    maxConcurrentExecutions: parseMaxConcurrentExecutions(
      environment.DWP_MAX_CONCURRENT_EXECUTIONS,
    ),
    metricsIntervalMs: parseMetricsIntervalMs(environment.DWP_METRICS_INTERVAL_MS),
    ...(maxTerminalSessions === undefined ? {} : { maxTerminalSessions }),
    workspaceDag: parseWorkspaceDag(environment.DWP_WORKSPACE_DAG),
    execTty: parseExecTty(environment.DWP_EXEC_TTY),
  };
}
