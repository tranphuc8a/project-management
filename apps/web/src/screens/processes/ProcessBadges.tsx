import {
  DisconnectOutlined,
  ExclamationCircleOutlined,
  LockOutlined,
  QuestionCircleOutlined,
  SafetyCertificateOutlined,
  WarningFilled,
} from '@ant-design/icons';
import { Tag } from 'antd';
import { useT } from '../../i18n';
import type { ProcessStatusDto } from '@dwp/contracts';
import type { OwnerKind } from '../ports/port-model';
import { ownerKindLabels } from '../ports/port-model';
import { processStatusLabel } from './process-model';
import './processes.css';

const statusIcons = {
  managed: SafetyCertificateOutlined,
  orphan: WarningFilled,
  lost: DisconnectOutlined,
  unmanaged: ExclamationCircleOutlined,
} as const;

const ownerIcons = {
  managed: SafetyCertificateOutlined,
  unmanaged: ExclamationCircleOutlined,
  unknown: QuestionCircleOutlined,
} as const;

/** Managed / Orphan / Lost / Unmanaged: text label + icon + border, never color alone. */
export function ProcessStatusBadge({ status }: { status: ProcessStatusDto }) {
  const Icon = statusIcons[status] ?? QuestionCircleOutlined;
  return (
    <Tag className={`dwp-pp-tag dwp-pp-tag-${status}`} icon={<Icon aria-hidden="true" />}>
      {processStatusLabel(status)}
    </Tag>
  );
}

/** Who holds a port: managed / unmanaged / unknown (insufficient permission to read the owner). */
export function OwnerBadge({ kind }: { kind: OwnerKind }) {
  const Icon = ownerIcons[kind];
  return (
    <Tag className={`dwp-pp-tag dwp-pp-tag-${kind}`} icon={<Icon aria-hidden="true" />}>
      {ownerKindLabels[kind]}
    </Tag>
  );
}

export function ProtectedBadge() {
  const { t } = useT();
  return (
    <Tag className="dwp-pp-tag dwp-pp-tag-protected" icon={<LockOutlined aria-hidden="true" />}>
      {t('pp.badge.protected')}
    </Tag>
  );
}
