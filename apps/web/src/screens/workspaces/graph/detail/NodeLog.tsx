import { Button } from 'antd';
import { LinkOutlined } from '@ant-design/icons';
import { useT } from '../../../../i18n';
import { navigateTo } from '../../../../shell/navigation';
import { OutputViewer } from '../../../executions/OutputViewer';
import { executionPath } from '../../../executions/ExecutionRow';
import { useExecutionOutput } from '../../../executions/useExecutionOutput';

/** Number of lines the tail keeps on screen (docs/design/15 §5.4). */
export const LOG_TAIL_LINES = 200;

/**
 * The log of a node's current execution: the output viewer of the Executions screen (live over the
 * `execution:<id>` topic while the node runs, REST catch-up otherwise), cut to the last lines, with
 * a link to the full execution. Loaded lazily: the viewer and its terminal view are not in the
 * main bundle.
 */
export default function NodeLog({
  executionId,
  live,
  name,
}: {
  executionId: string | null;
  live: boolean;
  name: string;
}) {
  const { t } = useT();
  const { output, loading, error, reload } = useExecutionOutput(executionId ?? undefined, live);
  if (executionId === null) {
    return <p className="dwp-dag-detail-hint">{t('wsdag.detail.log.none')}</p>;
  }
  return (
    <div className="dwp-dag-log" data-testid="dag-detail-log">
      <div className="dwp-dag-log-head">
        <span className="dwp-dag-detail-hint">
          {t('wsdag.detail.log.tail', { n: LOG_TAIL_LINES })}
        </span>
        <Button
          type="link"
          size="small"
          icon={<LinkOutlined aria-hidden="true" />}
          aria-label={t('wsdag.detail.log.openAria', { name })}
          onClick={() => navigateTo(executionPath(executionId))}
        >
          {t('wsdag.detail.log.open')}
        </Button>
      </div>
      <div className="dwp-dag-log-body">
        <OutputViewer
          output={output}
          loading={loading}
          error={error}
          onRetry={reload}
          live={live}
          renderLimit={LOG_TAIL_LINES}
          executionId={executionId}
          compact
        />
      </div>
    </div>
  );
}
