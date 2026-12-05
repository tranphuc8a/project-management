import { useQuery } from '@tanstack/react-query';
import { apiRequest } from './client';

/**
 * Optional server capabilities the UI feature-detects instead of calling blind.
 * The server announces them as `data.features: string[]` on `GET /api/v1/health`
 * (not implemented yet: until it is, every flag is off and the UI shows a disabled hint).
 */
export type FeatureName = 'projects.duplicate' | 'repos.clone' | 'executions.tty';

export const featureKeys = { all: ['features'] as const, flags: ['health-flags'] as const };

type HealthResponse = { data?: { features?: unknown } };

function overrides(): string[] {
  const env = (import.meta as ImportMeta & { env?: { VITE_DWP_FEATURES?: string } }).env;
  return (env?.VITE_DWP_FEATURES ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

/** Pure: which features a health payload announces. Exported for tests. */
export function parseFeatures(payload: unknown): Set<string> {
  const list = (payload as HealthResponse | null)?.data?.features;
  return new Set(Array.isArray(list) ? list.filter((item) => typeof item === 'string') : []);
}

export async function fetchFeatures(): Promise<Set<string>> {
  const found = parseFeatures(await apiRequest<HealthResponse>('/health'));
  for (const name of overrides()) found.add(name);
  return found;
}

/** Whether the server supports `name`; `ready` is false while the answer is still loading. */
export function useFeature(name: FeatureName): { supported: boolean; ready: boolean } {
  const query = useQuery({
    queryKey: featureKeys.all,
    queryFn: fetchFeatures,
    staleTime: 5 * 60_000,
    retry: false,
  });
  return { supported: query.data?.has(name) ?? false, ready: !query.isPending };
}

type FlagsResponse = { data?: { flags?: { workspaceDag?: unknown } } };

/**
 * Pure: whether the Workspace DAG canvas is on. It is on unless the server says `false`
 * (`DWP_WORKSPACE_DAG=0`); an older server or a mock that sends no flags keeps it on.
 */
export function parseWorkspaceDagFlag(payload: unknown): boolean {
  return (payload as FlagsResponse | null)?.data?.flags?.workspaceDag !== false;
}

/** Whether the Canvas tab of a Workspace is offered. True while the answer is loading or failed. */
export function useWorkspaceDagEnabled(): boolean {
  const query = useQuery({
    queryKey: featureKeys.flags,
    queryFn: async () => parseWorkspaceDagFlag(await apiRequest<FlagsResponse>('/health')),
    staleTime: 5 * 60_000,
    retry: false,
  });
  return query.data ?? true;
}
