import { useId, useMemo } from 'react';
import { Button } from 'antd';
import { RedoOutlined, StopOutlined } from '@ant-design/icons';
import { useT } from '../../../../i18n';
import type { RunNodeStore } from '../run-store';
import { useRunHeader, useStoreVersion } from '../use-run-store';
import { useNodeActions } from './node-actions-context';
import './detail.css';

/**
 * What the run bar can do about the whole run (docs/design/15 §5.5): cancel it while it goes, and
 * once it failed, run again from the failed nodes (a NEW run that keeps what succeeded) or the whole
 * graph. Starting the workspace stays where it was: this only continues a run that exists.
 */
export function RunControls({ store }: { store: RunNodeStore }) {
  const { t } = useT();
  const actions = useNodeActions();
  const header = useRunHeader(store);
  const version = useStoreVersion(store);
  const hintId = useId();
  const failed = useMemo(() => {
    void version;
    return store.allViews().filter(([, view]) => view.state === 'failed' && !view.tolerated).length;
  }, [store, version]);

  if (!actions || !header || header.operation !== 'start') return null;
  const pending = actions.pendingKey !== null;
  const active = header.status === 'in_progress';
  const retryable = header.status === 'failed' || header.status === 'partial';
  if (!active && !retryable) return null;
  const busy = actions.activeRunId !== null && actions.activeRunId !== header.id;

  return (
    <span className="dwp-dag-runcontrols" role="group" aria-label={t('wsdag.runcmd.region')}>
      {active ? (
        <Button
          size="small"
          danger
          icon={<StopOutlined aria-hidden="true" />}
          loading={actions.pendingKey === 'cancel_run'}
          disabled={pending}
          onClick={() => actions.requestRun('cancel_run', header)}
        >
          {t('wsdag.runcmd.cancelRun')}
        </Button>
      ) : (
        <>
          <Button
            size="small"
            type="primary"
            icon={<RedoOutlined aria-hidden="true" />}
            loading={actions.pendingKey === 'retry_failed'}
            disabled={pending || busy}
            aria-describedby={hintId}
            onClick={() => actions.requestRun('retry_failed', header)}
          >
            {t('wsdag.runcmd.retryFailed', { n: failed })}
          </Button>
          <Button
            size="small"
            disabled={pending || busy}
            aria-describedby={hintId}
            onClick={() => actions.requestRun('retry_all', header)}
          >
            {t('wsdag.runcmd.retryAll')}
          </Button>
          <span id={hintId} className="dwp-visually-hidden">
            {t('wsdag.runcmd.retryHint')}
          </span>
        </>
      )}
    </span>
  );
}
