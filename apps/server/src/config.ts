import { homedir } from 'node:os';
import { join } from 'node:path';

export interface ServerConfig {
  host: '127.0.0.1';
  port: number;
  webPort: number;
  devUiPorts: number[];
  dataDirectory: string;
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

  return {
    host: '127.0.0.1',
    port: parsePort('DWP_PORT', environment.DWP_PORT, 7800),
    webPort: parsePort('DWP_WEB_PORT', environment.DWP_WEB_PORT, 5180),
    devUiPorts: parseAdditionalUiPorts(environment.DWP_DEV_UI_PORTS),
    dataDirectory,
  };
}
