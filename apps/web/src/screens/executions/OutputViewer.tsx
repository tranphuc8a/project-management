import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { Alert, Button, Radio, Tooltip, Typography } from 'antd';
import { AimOutlined, PauseOutlined, VerticalAlignBottomOutlined } from '@ant-design/icons';
import { describeError, useT } from '../../i18n';
import { InlineError, LoadingState, statusTokens, useDwpTheme } from '../../design-system';
import {
  entryText,
  RENDER_LIMIT,
  viewOutput,
  type OutputChannelFilter,
  type OutputState,
} from './output-model';
import { describeMissingFocus, locateFocus, renderLimitFor } from './output-focus';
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
  /** Output line (by `seq`) to mark and scroll to, e.g. the first error of a failed execution. */
  focusSeq?: number | null;
  /** Visible text on the focused line (not colour alone). */
  focusLabel?: string;
  /** Controls placed before the channel filter in the same toolbar row (e.g. an execution picker). */
  toolbarStart?: ReactNode;
  /** Controls placed after the follow button in the same toolbar row. */
  toolbarEnd?: ReactNode;
  /**
   * One thin row for narrow hosts such as the bottom panel: the follow button is an icon with a
   * tooltip and the channel filter drops its counts. The accessible names do not change.
   */
  compact?: boolean;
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
  focusSeq = null,
  focusLabel,
  toolbarStart,
  toolbarEnd,
  compact = false,
}: Props) {
  const { t } = useT();
  const { mode } = useDwpTheme();
  const selectedLabel = focusLabel ?? t('exec.output.focusDefault');
  const [filter, setFilter] = useState<OutputChannelFilter>('all');
  // A focused line stops the tail-following so the page opens on that line, not on the end.
  const [following, setFollowing] = useState(focusSeq === null);
  const logRef = useRef<HTMLDivElement>(null);
  const focus = useMemo(() => locateFocus(output, filter, focusSeq), [output, filter, focusSeq]);
  const view = useMemo(
    () => viewOutput(output, filter, renderLimitFor(renderLimit, focus)),
    [output, filter, renderLimit, focus],
  );
  const scrolledFor = useRef<number | null>(null);

  const scrollToFocus = () => {
    const row = logRef.current?.querySelector('[data-focus="true"]');
    if (row && typeof (row as HTMLElement).scrollIntoView === 'function') {
      (row as HTMLElement).scrollIntoView({ block: 'center' });
    }
  };

  useEffect(() => {
    if (focusSeq === null) {
      scrolledFor.current = null;
      return;
    }
    if (focus.kind !== 'found' || scrolledFor.current === focusSeq) return;
    scrolledFor.current = focusSeq;
    setFollowing(false);
    scrollToFocus();
  }, [focus, focusSeq]);

  useLayoutEffect(() => {
    const element = logRef.current;
    if (following && element) element.scrollTop = element.scrollHeight;
  }, [view.rows.length, following, filter]);

  const style = {
    '--dwp-output-stderr': statusTokens[mode].execution.Failed.color,
  } as CSSProperties;

  const emptyText =
    filter !== 'all' && output.entries.length > 0
      ? t('exec.output.emptyChannel', { channel: filter })
      : live
        ? t('exec.output.emptyLive')
        : t('exec.output.empty');

  return (
    <div className="dwp-output" style={style}>
      <div className="dwp-output-toolbar" data-compact={compact || undefined}>
        {toolbarStart}
        <div role="group" aria-label={t('exec.output.channelGroup')}>
          <Radio.Group
            size="small"
            optionType="button"
            buttonStyle="solid"
            value={filter}
            onChange={(event) => setFilter(event.target.value as OutputChannelFilter)}
            options={[
              {
                value: 'all',
                label: compact
                  ? t('exec.output.all')
                  : t('exec.output.allCount', { n: view.counts.stdout + view.counts.stderr }),
              },
              { value: 'stdout', label: compact ? 'stdout' : `stdout (${view.counts.stdout})` },
              { value: 'stderr', label: compact ? 'stderr' : `stderr (${view.counts.stderr})` },
            ]}
          />
        </div>
        <span className="dwp-projects-toolbar-spacer" />
        {focus.kind === 'found' ? (
          <Button size="small" icon={<AimOutlined aria-hidden="true" />} onClick={scrollToFocus}>
            {t('exec.output.goto', { seq: focusSeq ?? 0 })}
          </Button>
        ) : null}
        {(() => {
          const label = following ? t('exec.output.pause') : t('exec.output.resume');
          const button = (
            <Button
              size="small"
              aria-pressed={!following}
              {...(compact ? { 'aria-label': label } : {})}
              icon={
                following ? (
                  <PauseOutlined aria-hidden="true" />
                ) : (
                  <VerticalAlignBottomOutlined aria-hidden="true" />
                )
              }
              onClick={() => setFollowing((current) => !current)}
            >
              {compact ? null : label}
            </Button>
          );
          return compact ? <Tooltip title={label}>{button}</Tooltip> : button;
        })()}
        {toolbarEnd}
      </div>

      {output.truncated ? (
        <Alert
          type="warning"
          showIcon
          title={t('exec.output.truncatedTitle')}
          description={t('exec.output.truncatedDesc')}
        />
      ) : null}
      {view.hidden > 0 ? (
        <Typography.Text type="secondary" role="status">
          {t('exec.output.hidden', { n: view.hidden, shown: view.rows.length })}
          {logUrl ? (
            <>
              . <a href={logUrl}>{t('exec.output.downloadFull')}</a>
            </>
          ) : (
            '.'
          )}
        </Typography.Text>
      ) : null}
      {filter !== 'all' && view.evicted > 0 ? (
        <Typography.Text type="secondary">
          {t('exec.output.evicted', { n: view.evicted })}
        </Typography.Text>
      ) : null}

      {focusSeq !== null && focus.kind === 'missing'
        ? (() => {
            const note = describeMissingFocus(focusSeq, output, loading);
            return note ? (
              <Alert
                type="info"
                showIcon
                role="status"
                title={note}
                {...(logUrl
                  ? { description: <a href={logUrl}>{t('exec.output.downloadFull')}</a> }
                  : {})}
              />
            ) : null;
          })()
        : null}

      {error ? (
        <InlineError
          title={t('exec.output.loadError')}
          description={describeError(error).description}
          {...(onRetry ? { onRetry } : {})}
        />
      ) : null}
      {loading && output.entries.length === 0 && !error ? (
        <LoadingState label={t('exec.output.loading')} />
      ) : (
        <div
          ref={logRef}
          className="dwp-output-log"
          role="log"
          aria-live="off"
          aria-label={t('exec.output.log')}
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
            view.rows.map((entry) => {
              const focused = focusSeq !== null && entry.seq === focusSeq;
              return (
                <div
                  key={entry.seq}
                  className={`dwp-output-line is-${entry.stream}${focused ? ' is-focus' : ''}`}
                  {...(focused
                    ? { 'data-focus': 'true', 'aria-current': 'location' as const }
                    : {})}
                  data-seq={entry.seq}
                >
                  <span className="dwp-output-channel">{entry.stream}</span>
                  <span className="dwp-output-text">
                    {focused ? (
                      <strong className="dwp-output-focus-label">{selectedLabel} · </strong>
                    ) : null}
                    {entryText(entry)}
                  </span>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
