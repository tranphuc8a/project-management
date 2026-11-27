import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Alert, Button, Radio, Typography } from 'antd';
import { PauseOutlined, VerticalAlignBottomOutlined } from '@ant-design/icons';
import { InlineError, LoadingState, statusTokens, useDwpTheme } from '../../design-system';
import {
  entryText,
  RENDER_LIMIT,
  viewOutput,
  type OutputChannelFilter,
  type OutputState,
} from './output-model';
import './executions.css';

type Props = {
  output: OutputState;
  loading?: boolean;
  error?: Error | null;
  onRetry?: (() => void) | undefined;
  /** The execution can still produce output (drives the live hint and the empty text). */
  live?: boolean;
  renderLimit?: number;
  /** Where the full log can be downloaded; shown in the "hidden rows" note. */
  logUrl?: string;
};

/** Distance from the bottom (px) within which the viewer counts as "following the tail". */
const FOLLOW_THRESHOLD = 24;

/**
 * Output of one execution. stdout/stderr keep their identity through a text label and a left
 * marker (not colour alone); the rendered window is bounded; auto-scroll can be paused.
 */
export function OutputViewer({
  output,
  loading = false,
  error = null,
  onRetry,
  live = false,
  renderLimit = RENDER_LIMIT,
  logUrl,
}: Props) {
  const { mode } = useDwpTheme();
  const [filter, setFilter] = useState<OutputChannelFilter>('all');
  const [following, setFollowing] = useState(true);
  const logRef = useRef<HTMLDivElement>(null);
  const view = useMemo(
    () => viewOutput(output, filter, renderLimit),
    [output, filter, renderLimit],
  );

  useLayoutEffect(() => {
    const element = logRef.current;
    if (following && element) element.scrollTop = element.scrollHeight;
  }, [view.rows.length, following, filter]);

  const style = {
    '--dwp-output-stderr': statusTokens[mode].execution.Failed.color,
  } as CSSProperties;

  const emptyText =
    filter !== 'all' && output.entries.length > 0
      ? `(không có dòng nào ở kênh ${filter})`
      : live
        ? '(chưa có output; đang chờ dữ liệu)'
        : '(chưa có output)';

  return (
    <div className="dwp-output" style={style}>
      <div className="dwp-output-toolbar">
        <div role="group" aria-label="Lọc theo kênh output">
          <Radio.Group
            size="small"
            optionType="button"
            buttonStyle="solid"
            value={filter}
            onChange={(event) => setFilter(event.target.value as OutputChannelFilter)}
            options={[
              { value: 'all', label: `Tất cả (${view.counts.stdout + view.counts.stderr})` },
              { value: 'stdout', label: `stdout (${view.counts.stdout})` },
              { value: 'stderr', label: `stderr (${view.counts.stderr})` },
            ]}
          />
        </div>
        <span className="dwp-projects-toolbar-spacer" />
        <Button
          size="small"
          aria-pressed={!following}
          icon={
            following ? (
              <PauseOutlined aria-hidden="true" />
            ) : (
              <VerticalAlignBottomOutlined aria-hidden="true" />
            )
          }
          onClick={() => setFollowing((current) => !current)}
        >
          {following ? 'Tạm dừng tự cuộn' : 'Tiếp tục tự cuộn'}
        </Button>
      </div>

      {output.truncated ? (
        <Alert
          type="warning"
          showIcon
          title="Phần đầu output đã bị xoay vòng"
          description="Log lưu trữ giữ tối đa 5 × 1 MiB cho mỗi execution nên các dòng cũ nhất không còn để xem."
        />
      ) : null}
      {view.hidden > 0 ? (
        <Typography.Text type="secondary" role="status">
          Đã ẩn {view.hidden} dòng cũ hơn; đang hiển thị {view.rows.length} dòng cuối
          {logUrl ? (
            <>
              . <a href={logUrl}>Tải log đầy đủ</a>
            </>
          ) : (
            '.'
          )}
        </Typography.Text>
      ) : null}
      {filter !== 'all' && view.evicted > 0 ? (
        <Typography.Text type="secondary">
          {view.evicted} dòng cũ nhất đã bị loại khỏi bộ nhớ đệm của trình duyệt (chưa tính vào bộ
          lọc).
        </Typography.Text>
      ) : null}

      {error ? (
        <InlineError
          title="Không tải được output"
          description={error.message}
          {...(onRetry ? { onRetry } : {})}
        />
      ) : null}
      {loading && output.entries.length === 0 && !error ? (
        <LoadingState label="Đang tải output" />
      ) : (
        <div
          ref={logRef}
          className="dwp-output-log"
          role="log"
          aria-live="off"
          aria-label="Output"
          tabIndex={0}
          onScroll={(event) => {
            const element = event.currentTarget;
            const gap = element.scrollHeight - element.scrollTop - element.clientHeight;
            setFollowing(gap < FOLLOW_THRESHOLD);
          }}
        >
          {view.rows.length === 0 ? (
            <div className="dwp-output-empty">{emptyText}</div>
          ) : (
            view.rows.map((entry) => (
              <div key={entry.seq} className={`dwp-output-line is-${entry.stream}`}>
                <span className="dwp-output-channel">{entry.stream}</span>
                <span className="dwp-output-text">{entryText(entry)}</span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
