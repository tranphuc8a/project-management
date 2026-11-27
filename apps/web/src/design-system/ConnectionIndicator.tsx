import { Tooltip } from 'antd';
import { useDwpTheme } from './ThemeProvider';
import { StatusTag } from './StatusTag';

export type ConnectionState = 'connected' | 'reconnecting' | 'resyncing' | 'offline';

const copy: Record<
  ConnectionState,
  { label: string; detail: string; kind: 'service' | 'process'; state: string }
> = {
  connected: {
    label: 'Đã kết nối',
    detail: 'Kết nối hoạt động.',
    kind: 'service',
    state: 'Ready',
  },
  reconnecting: {
    label: 'Đang kết nối lại',
    detail: 'Đang thử khôi phục kết nối.',
    kind: 'process',
    state: 'Stopping',
  },
  resyncing: {
    label: 'Đang đồng bộ',
    detail: 'Đang đồng bộ lại trạng thái.',
    kind: 'process',
    state: 'Starting',
  },
  offline: {
    label: 'Chưa kết nối',
    detail: 'Backend chưa được kết nối.',
    kind: 'service',
    state: 'Unknown',
  },
};

export function ConnectionIndicator({ state, label }: { state: ConnectionState; label?: string }) {
  const { reducedMotion } = useDwpTheme();
  const stateCopy = copy[state];

  return (
    <Tooltip title={stateCopy.detail}>
      <span
        className="dwp-connection-indicator"
        aria-live="polite"
        aria-label={`${label ?? 'Kết nối'}: ${stateCopy.label}`}
      >
        <StatusTag
          kind={stateCopy.kind}
          state={stateCopy.state}
          label={label ? `${label}: ${stateCopy.label}` : stateCopy.label}
          variant="dot"
          pulse={state === 'connected' && !reducedMotion}
        />
      </span>
    </Tooltip>
  );
}
