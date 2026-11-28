import { CloseCircleFilled, InfoCircleFilled, WarningFilled } from '@ant-design/icons';
import { Tag } from 'antd';
import type { CSSProperties } from 'react';
import type { EventSeverityDto } from '@dwp/contracts';
import { statusTint, statusTokens, useDwpTheme } from '../../design-system';
import { severityLabels } from './notifications-model';

/** Severity as icon + text + colour (never colour alone), on the shared status tokens. */
export function SeverityTag({ severity }: { severity: EventSeverityDto }) {
  const { mode } = useDwpTheme();
  const tokens = statusTokens[mode];
  const color =
    severity === 'error'
      ? tokens.execution.Failed.color
      : severity === 'warning'
        ? tokens.process.Orphan.color
        : tokens.execution.Starting.color;
  const Icon =
    severity === 'error'
      ? CloseCircleFilled
      : severity === 'warning'
        ? WarningFilled
        : InfoCircleFilled;
  const style = {
    '--dwp-status-color': color,
    '--dwp-status-tint': statusTint(mode, color),
  } as CSSProperties;
  return (
    <Tag
      className="dwp-status dwp-status-tag dwp-status-sm"
      style={style}
      icon={<Icon aria-hidden="true" />}
    >
      {severityLabels[severity]}
    </Tag>
  );
}
