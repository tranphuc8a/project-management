import type { ReactNode } from 'react';
import { Alert, Button, Modal, Tag, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import type { GitGraphRef, GitOperationResult, GitRepoState } from '@dwp/contracts';
import { getRepoState, gitAdvancedKeys } from '../../../api/git-advanced';
import type { GitTarget } from '../../../api/git-target';
import { useT } from '../../../i18n';
import { lockReason, refChip } from './advanced-model';
import { translateGitText } from '../git-consequences';
import './advanced.css';

/** The repository state (idle / merging / rebasing ...), shared by every tab through the cache. */
export function useRepoState(target: GitTarget) {
  return useQuery({
    queryKey: gitAdvancedKeys.state(target),
    queryFn: () => getRepoState(target),
  });
}

/** Reason a history-changing write is locked, from the cached repository state. */
export function useLockReason(target: GitTarget): {
  state: GitRepoState | undefined;
  reason: string | null;
} {
  const query = useRepoState(target);
  return { state: query.data, reason: lockReason(query.data) };
}

/** Text of the lock reason where a write is disabled, so the lock is never silent. */
export function LockNotice({ reason }: { reason: string | null }) {
  const { t } = useT();
  if (!reason) return null;
  return (
    <Alert
      type="warning"
      showIcon
      role="status"
      className="dwp-adv-block"
      title={t('adv.shared.lockedTitle')}
      description={reason}
    />
  );
}

/** A ref (branch, tag, remote, HEAD) as a chip whose text names its kind. */
export function RefChip({ gitRef }: { gitRef: GitGraphRef }) {
  const chip = refChip(gitRef);
  return (
    <Tag
      className={`dwp-adv-ref is-${chip.kind}${chip.current ? ' is-current' : ''}`}
      data-ref-kind={chip.kind}
      title={chip.label}
    >
      {chip.text}
    </Tag>
  );
}

/** What a safe write did, and whether it left the repository mid-way. */
export function ResultNotice({
  result,
  onClose,
}: {
  result: GitOperationResult | null;
  onClose?: () => void;
}) {
  const { t } = useT();
  if (!result) return null;
  const busy = result.repoState && result.repoState.state !== 'idle';
  return (
    <Alert
      type={busy ? 'warning' : 'success'}
      showIcon
      role="status"
      className="dwp-adv-block"
      closable={onClose ? { onClose } : false}
      title={translateGitText(result.summary)}
      description={
        busy ? (
          t('adv.shared.stoppedMidway')
        ) : result.output ? (
          <pre className="dwp-git-stderr">{result.output}</pre>
        ) : undefined
      }
    />
  );
}

/** A confirmation that spells out consequences; the focused default is always "keep". */
export function ConsequenceDialog({
  open,
  title,
  consequences,
  confirmLabel,
  busy = false,
  danger = true,
  children,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  consequences: string[];
  confirmLabel: string;
  busy?: boolean;
  danger?: boolean;
  children?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useT();
  return (
    <Modal
      open={open}
      title={title}
      onCancel={onCancel}
      mask={{ closable: false }}
      keyboard={!busy}
      closable={!busy}
      footer={
        <>
          <Button autoFocus disabled={busy} onClick={onCancel}>
            {t('adv.shared.keep')}
          </Button>
          <Button danger={danger} type="primary" loading={busy} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
      <Typography.Text strong>{t('adv.shared.consequences')}</Typography.Text>
      <ul className="dwp-git-consequences" aria-label={t('adv.shared.consequencesAria')}>
        {consequences.map((item, index) => (
          <li key={`${index}:${item}`}>{translateGitText(item)}</li>
        ))}
      </ul>
    </Modal>
  );
}
