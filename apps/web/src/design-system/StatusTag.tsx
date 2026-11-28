import {
  CheckCircleFilled,
  CloseCircleFilled,
  ExclamationCircleFilled,
  FieldTimeOutlined,
  HourglassOutlined,
  LoadingOutlined,
  LockOutlined,
  MinusCircleOutlined,
  PauseCircleOutlined,
  QuestionCircleOutlined,
  StopOutlined,
  WarningFilled,
} from '@ant-design/icons';
import { Tag, Tooltip } from 'antd';
import type { CSSProperties, ReactNode } from 'react';
import { useT, type PlainKey } from '../i18n';
import { statusTint, statusTokens, type StatusKind, type StatusState } from './theme';
import { useDwpTheme } from './ThemeProvider';

const icons = {
  CheckCircleFilled,
  CloseCircleFilled,
  ExclamationCircleFilled,
  FieldTimeOutlined,
  HourglassOutlined,
  LoadingOutlined,
  LockOutlined,
  MinusCircleOutlined,
  PauseCircleOutlined,
  QuestionCircleOutlined,
  StopOutlined,
  WarningFilled,
} as const;

export type StatusTagProps<K extends StatusKind = StatusKind> = {
  kind: K;
  state: StatusState<K> | string;
  label?: ReactNode;
  detail?: string;
  variant?: 'tag' | 'dot' | 'icon';
  size?: 'sm' | 'md';
  pulse?: boolean;
};

export function StatusTag<K extends StatusKind>({
  kind,
  state,
  label,
  detail,
  variant = 'tag',
  size = 'sm',
  pulse,
}: StatusTagProps<K>) {
  const { mode, reducedMotion } = useDwpTheme();
  const { t } = useT();
  const collection = statusTokens[mode][kind] as Record<
    string,
    {
      color: string;
      labelKey: string;
      icon?: keyof typeof icons;
      spin?: boolean;
      pulse?: boolean;
      strike?: boolean;
    }
  >;
  const config = (collection[state] ?? collection.Unknown)!;
  const resolvedLabel = label ?? t(config.labelKey as PlainKey);
  const Icon = config.icon ? icons[config.icon] : null;
  const shouldPulse = (pulse ?? config.pulse) && !reducedMotion;
  const style = {
    '--dwp-status-color': config.color,
    '--dwp-status-tint': statusTint(mode, config.color),
  } as CSSProperties;
  const labelText =
    typeof resolvedLabel === 'string'
      ? resolvedLabel
      : t('status.unnamed', { state: String(state) });

  if (variant === 'icon') {
    return (
      <Tooltip title={`${labelText}${detail ? ` · ${detail}` : ''}`}>
        <span
          className={`dwp-status-icon${shouldPulse ? ' is-pulsing' : ''}`}
          style={style}
          role="img"
          aria-label={t('status.aria', { label: labelText })}
        >
          {Icon ? (
            <Icon spin={Boolean(config.spin && !reducedMotion)} aria-hidden="true" />
          ) : (
            <span className="dwp-status-dot" />
          )}
        </span>
      </Tooltip>
    );
  }

  if (variant === 'dot') {
    return (
      <span
        className={`dwp-status dwp-status-dot-variant${shouldPulse ? ' is-pulsing' : ''}`}
        style={style}
        aria-label={t('status.aria', { label: `${labelText}${detail ? `, ${detail}` : ''}` })}
      >
        <span className="dwp-status-dot" aria-hidden="true" />
        <span>{resolvedLabel}</span>
        {detail ? <span className="dwp-status-detail">{detail}</span> : null}
      </span>
    );
  }

  return (
    <Tag
      className={`dwp-status dwp-status-tag dwp-status-${size}${shouldPulse ? ' is-pulsing' : ''}${config.strike ? ' is-struck' : ''}`}
      style={style}
      icon={
        Icon ? (
          <Icon spin={Boolean(config.spin && !reducedMotion)} aria-hidden="true" />
        ) : (
          <span className="dwp-status-dot" aria-hidden="true" />
        )
      }
      aria-label={t('status.aria', { label: `${labelText}${detail ? `, ${detail}` : ''}` })}
    >
      <span>{resolvedLabel}</span>
      {detail ? <span className="dwp-status-detail">{detail}</span> : null}
    </Tag>
  );
}
