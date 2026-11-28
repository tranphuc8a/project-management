import { Tooltip } from 'antd';
import { useT, type PlainKey } from '../i18n';
import { useDwpTheme } from './ThemeProvider';
import { StatusTag } from './StatusTag';

export type ConnectionState = 'connected' | 'reconnecting' | 'resyncing' | 'offline';

const copy: Record<
  ConnectionState,
  { label: PlainKey; detail: PlainKey; kind: 'service' | 'process'; state: string }
> = {
  connected: {
    label: 'connection.connected',
    detail: 'connection.connected.detail',
    kind: 'service',
    state: 'Ready',
  },
  reconnecting: {
    label: 'connection.reconnecting',
    detail: 'connection.reconnecting.detail',
    kind: 'process',
    state: 'Stopping',
  },
  resyncing: {
    label: 'connection.resyncing',
    detail: 'connection.resyncing.detail',
    kind: 'process',
    state: 'Starting',
  },
  offline: {
    label: 'connection.offline',
    detail: 'connection.offline.detail',
    kind: 'service',
    state: 'Unknown',
  },
};

export function ConnectionIndicator({ state, label }: { state: ConnectionState; label?: string }) {
  const { reducedMotion } = useDwpTheme();
  const { t } = useT();
  const stateCopy = copy[state];
  const stateLabel = t(stateCopy.label);

  return (
    <Tooltip title={t(stateCopy.detail)}>
      <span
        className="dwp-connection-indicator"
        aria-live="polite"
        aria-label={`${label ?? t('connection.default')}: ${stateLabel}`}
      >
        <StatusTag
          kind={stateCopy.kind}
          state={stateCopy.state}
          label={label ? `${label}: ${stateLabel}` : stateLabel}
          variant="dot"
          pulse={state === 'connected' && !reducedMotion}
        />
      </span>
    </Tooltip>
  );
}
