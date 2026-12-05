import { useQuery } from '@tanstack/react-query';
import type { ConnectionState } from '../design-system/ConnectionIndicator';
import { apiRequest } from './client';
import { useRealtimeStatus } from './useRealtime';
import type { RealtimeStatus } from './realtime';

/** Realtime socket status in the words of the connection indicator. */
export function realtimeIndicatorState(status: RealtimeStatus): ConnectionState {
  if (status === 'connected') return 'connected';
  if (status === 'idle') return 'offline';
  return 'reconnecting';
}

/** Backend reachability from a light `GET /health` poll (REST works even when the socket is down). */
export function useBackendIndicatorState(): ConnectionState {
  const health = useQuery({
    queryKey: ['shell', 'health'],
    queryFn: () => apiRequest<unknown>('/health'),
    refetchInterval: 15_000,
    retry: false,
  });
  if (health.isSuccess) return 'connected';
  if (health.isError) return 'offline';
  return 'reconnecting';
}

export function useRealtimeIndicatorState(): ConnectionState {
  return realtimeIndicatorState(useRealtimeStatus());
}
