import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Alert, Button, Modal, Radio, Typography } from 'antd';
import { VerticalAlignBottomOutlined } from '@ant-design/icons';
import { describeError, useT } from '../../i18n';
import { InlineError, LoadingState, statusTokens, useDwpTheme } from '../../design-system';
import { copyText } from '../../design-system/clipboard';
import { RENDER_LIMIT, type OutputState } from './output-model';
import { describeMissingFocus, locateFocusLine, renderLimitFor } from './output-focus';
import { LineStore, linesToText, type OutputLine } from './output-lines';
import {
  compilePattern,
  countLines,
  defaultQuery,
  filterLines,
  isFilterActive,
  type OutputQuery,
} from './output-filter';
import { ExecutionTerminal, type ExecutionTerminalHandle } from './ExecutionTerminal';
import { MAX_FILTERED_LINES } from './terminal-writer';
import { findLinks, parseSafeUrl } from './output-links';
import { OpenAppMenu, useOpenLink } from './OpenAppMenu';
import { useExecutionEndpoints } from './useExecutionEndpoints';
import { findMatches, segmentLine, stepMatch, type LineLink, type LineMark } from './output-search';
import { readClearedAt, useOutputPrefs, writeClearedAt, type OutputMode } from './output-prefs';
import {
  FilterBar,
  OutputToolbar,
  SearchBar,
  type CopyKind,
  type DownloadKind,
} from './OutputToolbar';
import { TtyInputBar, type TtyInputBarHandle } from './TtyInputBar';
import {
  canType,
  isWindowsClient,
  lineCount,
  pastePreview,
  ttyBanners,
  type TtyBanner,
  type TtyInfo,
} from './tty-model';
import { useTtyInput } from './useTtyInput';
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
   * One thin row for narrow hosts such as the bottom panel: buttons are icons with tooltips and
   * the less frequent actions move to a "⋯" menu. The accessible names do not change.
   */
  compact?: boolean;
  /** Execution shown; scopes "clear screen" and the app links to it. */
  executionId?: string | undefined;
  /** Project framework (hints which documentation paths to suggest in the "Open" menu). */
  framework?: string | null | undefined;
  /** Port the action is configured to use (listed first in the "Open" menu). */
  configuredPort?: number | null | undefined;
  /**
   * Kind and state of the execution shown. A `tty` execution ("Run in Terminal") gets the key bar
   * and notices, and loses the channel filter (a PTY has only stdout). Omit it for a plain log.
   */
  interactive?: TtyInfo | undefined;
};

const BANNER_KEYS: Record<
  TtyBanner,
  'tty.banner.pipe' | 'tty.banner.ended' | 'tty.banner.lost' | 'tty.banner.windows'
> = {
  pipe: 'tty.banner.pipe',
  ended: 'tty.banner.ended',
  lost: 'tty.banner.lost',
  windows: 'tty.banner.windows',
};

/** Distance from the bottom (px) within which the viewer counts as "following the tail". */
const FOLLOW_THRESHOLD = 24;

type SearchState = { open: boolean; text: string; regex: boolean; caseSensitive: boolean };
const closedSearch: SearchState = { open: false, text: '', regex: false, caseSensitive: false };

type RowProps = {
  line: OutputLine;
  text: string;
  focused: boolean;
  focusLabel: string;
  marks: readonly LineMark[] | undefined;
  links: readonly LineLink[] | undefined;
};

/** One line. Plain text nodes only: program output is never interpreted as HTML. */
const OutputRow = memo(function OutputRow({
  line,
  text,
  focused,
  focusLabel,
  marks,
  links,
}: RowProps) {
  const segments = segmentLine(text, marks, links);
  return (
    <div
      className={`dwp-output-line is-${line.stream}${focused ? ' is-focus' : ''}`}
      {...(focused ? { 'data-focus': 'true', 'aria-current': 'location' as const } : {})}
      data-seq={line.seq}
    >
      <span className="dwp-output-channel">{line.stream}</span>
      <span className="dwp-output-text">
        {focused ? <strong className="dwp-output-focus-label">{focusLabel} · </strong> : null}
        {segments.map((segment, index) => {
          if (segment.href) {
            // Links to another host are not real hrefs: opening them always goes through the
            // confirmation (a middle click or "open in new tab" would skip it).
            const external = parseSafeUrl(segment.href)?.loopback === false;
            return (
              <a
                key={index}
                data-dwp-link={segment.href}
                {...(external
                  ? { role: 'link', tabIndex: 0 }
                  : { href: segment.href, target: '_blank', rel: 'noopener noreferrer' })}
                className={segment.mark ? `dwp-output-mark is-${segment.mark}` : undefined}
                {...(segment.mark === 'current' ? { 'data-current-match': 'true' } : {})}
              >
                {segment.text}
              </a>
            );
          }
          if (segment.mark) {
            return (
              <mark
                key={index}
                className={`dwp-output-mark is-${segment.mark}`}
                {...(segment.mark === 'current' ? { 'data-current-match': 'true' } : {})}
              >
                {segment.text}
              </mark>
            );
          }
          return segment.text;
        })}
      </span>
    </div>
  );
});

/** Keeps the incremental line model in step with the chunk buffer. */
function useLineStore(output: OutputState): OutputLine[] {
  const store = useRef<LineStore | null>(null);
  store.current ??= new LineStore();
  // Deterministic and idempotent, so it is safe to run while rendering (StrictMode included).
  store.current.sync(output);
  const version = store.current.version;
  // The store is mutated in place; every consumer works on an immutable snapshot per version.
  return useMemo(() => store.current!.lines.slice(), [version]);
}

function saveTextFile(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Output of one execution. stdout/stderr keep their identity through a text label and a left
 * marker (not colour alone); the rendered window is bounded; auto-scroll can be paused. Lines can
 * be filtered (channel, level, text/regex), searched, copied, downloaded and cleared from the screen.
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
  executionId,
  framework = null,
  configuredPort = null,
  interactive,
}: Props) {
  const { t } = useT();
  const { mode: themeMode } = useDwpTheme();
  const [prefs, updatePrefs] = useOutputPrefs();
  const selectedLabel = focusLabel ?? t('exec.output.focusDefault');
  const [query, setQuery] = useState<OutputQuery>(defaultQuery);
  const [filterOpen, setFilterOpen] = useState(false);
  const [search, setSearch] = useState<SearchState>(closedSearch);
  const [currentMatch, setCurrentMatch] = useState(0);
  const [clearedAt, setClearedAt] = useState(() => readClearedAt(executionId));
  const [announcement, setAnnouncement] = useState('');
  // A focused line stops the tail-following so the page opens on that line, not on the end.
  const [following, setFollowing] = useState(focusSeq === null);
  const logRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<ExecutionTerminalHandle>(null);
  const [termResults, setTermResults] = useState<{ index: number; count: number } | null>(null);
  const [pausedAtLines, setPausedAtLines] = useState<number | null>(null);
  const scrolledFor = useRef<number | null>(null);

  // --- interactive (pseudo-terminal) execution ---------------------------------------------------
  const ttyRun = interactive?.tty === true;
  const running = canType(interactive);
  const [allowInput, setAllowInput] = useState(false);
  const [pendingPaste, setPendingPaste] = useState<string | null>(null);
  const barRef = useRef<TtyInputBarHandle>(null);
  // Typing is always off when a view opens, for another execution, and once the run is over.
  useEffect(() => setAllowInput(false), [executionId]);
  useEffect(() => {
    if (!running) setAllowInput(false);
  }, [running]);
  const typing = ttyRun && running && allowInput;
  const tty = useTtyInput(executionId ?? '', typing, ttyRun && running);
  const banners = useMemo(
    () =>
      ttyBanners({
        info: interactive,
        windows: isWindowsClient(
          typeof navigator === 'undefined' ? undefined : navigator.userAgent,
        ),
      }),
    [interactive],
  );

  useEffect(() => {
    setClearedAt(readClearedAt(executionId));
  }, [executionId]);

  const lines = useLineStore(output);
  const openLink = useOpenLink();
  const endpoints = useExecutionEndpoints({
    executionId,
    lines,
    active: live,
    configuredPort,
    framework,
  });
  const linkCache = useRef(new WeakMap<OutputLine, readonly LineLink[]>());
  const linksFor = (line: OutputLine): readonly LineLink[] | undefined => {
    if (!line.plain.includes('://')) return undefined;
    let links = linkCache.current.get(line);
    if (!links) {
      links = findLinks(line.plain).map((span) => ({
        start: span.start,
        end: span.end,
        href: span.url.href,
      }));
      linkCache.current.set(line, links);
    }
    return links.length === 0 ? undefined : links;
  };
  const pattern = useMemo(
    () =>
      compilePattern({ text: query.text, regex: query.regex, caseSensitive: query.caseSensitive }),
    [query.text, query.regex, query.caseSensitive],
  );
  const patternError = pattern.ok ? null : pattern.error;
  const visible = useMemo(
    () => filterLines(lines, query, pattern, clearedAt),
    [lines, query, pattern, clearedAt],
  );
  const counts = useMemo(() => countLines(lines, clearedAt), [lines, clearedAt]);
  const focus = useMemo(() => locateFocusLine(visible, focusSeq), [visible, focusSeq]);
  // A deep link to a line needs the Text view (the terminal has no line anchors).
  const termMode = prefs.mode === 'terminal' && focusSeq === null;
  const limit = renderLimitFor(renderLimit, focus);
  const rows = useMemo(
    () => (visible.length > limit ? visible.slice(visible.length - limit) : visible),
    [visible, limit],
  );
  const filtering = isFilterActive(query);
  const hidden =
    visible.length - rows.length + (!filtering && clearedAt === 0 ? output.evicted : 0);
  const signature = useMemo(
    () =>
      JSON.stringify([
        query.stream,
        [...query.levels].sort(),
        query.text,
        query.regex,
        query.caseSensitive,
        query.invert,
        clearedAt,
      ]),
    [query, clearedAt],
  );

  // --- search over the rendered rows ---------------------------------------------------------
  const found = useMemo(
    () =>
      search.open && !termMode
        ? findMatches(rows, {
            text: search.text,
            regex: search.regex,
            caseSensitive: search.caseSensitive,
          })
        : { matches: [], error: null },
    [search.open, termMode, search.text, search.regex, search.caseSensitive, rows],
  );
  const matchCount = found.matches.length;
  const activeMatch = matchCount === 0 ? -1 : Math.min(currentMatch, matchCount - 1);
  const marksByLine = useMemo(() => {
    const map = new Map<number, LineMark[]>();
    found.matches.forEach((match, index) => {
      const list = map.get(match.lineId) ?? [];
      list.push({ start: match.start, end: match.end, current: index === activeMatch });
      map.set(match.lineId, list);
    });
    return map;
  }, [found.matches, activeMatch]);

  // Terminal view: xterm's search addon does the work; the bar shows its result counts.
  const termPatternError = useMemo(() => {
    if (!termMode || !search.open || search.text === '') return null;
    const compiled = compilePattern({
      text: search.text,
      regex: search.regex,
      caseSensitive: search.caseSensitive,
    });
    return compiled.ok ? null : compiled.error;
  }, [termMode, search.open, search.text, search.regex, search.caseSensitive]);

  useEffect(() => {
    setTermResults(null);
  }, [termMode]);

  useEffect(() => {
    const handle = termRef.current;
    if (!termMode || !handle) return;
    if (!search.open || search.text === '' || termPatternError) {
      handle.clearSearch();
      return;
    }
    handle.findNext(
      search.text,
      { regex: search.regex, caseSensitive: search.caseSensitive },
      true,
    );
  }, [termMode, search.open, search.text, search.regex, search.caseSensitive, termPatternError]);

  useEffect(() => {
    setPausedAtLines(following ? null : lines.length);
    // Counts the lines that arrive after the view stopped following.
  }, [following]);

  useEffect(() => {
    setCurrentMatch(0);
  }, [search.text, search.regex, search.caseSensitive, search.open]);

  useEffect(() => {
    if (activeMatch < 0) return;
    const element = logRef.current?.querySelector('[data-current-match="true"]');
    if (element && typeof (element as HTMLElement).scrollIntoView === 'function') {
      setFollowing(false);
      (element as HTMLElement).scrollIntoView({ block: 'nearest' });
    }
    // Only a change of the current match moves the view, not every new line of output.
  }, [activeMatch, search.text]);

  // --- focus line -----------------------------------------------------------------------------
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
  }, [lines, rows.length, following, query, clearedAt]);

  // --- actions --------------------------------------------------------------------------------
  const patchQuery = useCallback((patch: Partial<OutputQuery>) => {
    setQuery((current) => ({ ...current, ...patch }));
  }, []);

  // A PTY has no stderr: a leftover channel filter would only show an empty log.
  useEffect(() => {
    if (ttyRun)
      setQuery((current) => (current.stream === 'all' ? current : { ...current, stream: 'all' }));
  }, [ttyRun]);

  const changeAllowInput = useCallback(
    (allow: boolean, fromPointer: boolean) => {
      setAllowInput(allow);
      setAnnouncement(t(allow ? 'tty.input.announceOn' : 'tty.input.announceOff'));
      // A click means "I want to type": the terminal takes focus. The keyboard keeps its place.
      if (allow && fromPointer) window.setTimeout(() => termRef.current?.focus(), 0);
    },
    [t],
  );

  const clearScreen = useCallback(() => {
    const seq = output.lastSeq;
    if (seq <= 0) return;
    setClearedAt(seq);
    writeClearedAt(executionId, seq);
    setAnnouncement(t('exec.out.clear.done'));
  }, [output.lastSeq, executionId, t]);

  const restoreScreen = useCallback(() => {
    setClearedAt(0);
    writeClearedAt(executionId, 0);
  }, [executionId]);

  const copySelection = useCallback(
    async (text: string) => {
      if (text === '') {
        setAnnouncement(t('exec.out.copy.empty'));
        return;
      }
      const ok = await copyText(text);
      setAnnouncement(ok ? t('exec.out.copy.selectionDone') : t('exec.out.copy.blocked'));
    },
    [t],
  );

  const copy = useCallback(
    async (kind: CopyKind) => {
      if (kind === 'selection') {
        await copySelection(termRef.current?.getSelection() ?? '');
        return;
      }
      const source = kind === 'all' ? lines : visible;
      if (source.length === 0) {
        setAnnouncement(t('exec.out.copy.empty'));
        return;
      }
      const ok = await copyText(linesToText(source));
      setAnnouncement(
        ok ? t('exec.out.copy.done', { n: source.length }) : t('exec.out.copy.blocked'),
      );
    },
    [lines, visible, t, copySelection],
  );

  const download = useCallback(
    (kind: DownloadKind) => {
      const source = kind === 'all' ? lines : visible;
      saveTextFile(`execution-${executionId ?? 'output'}-${kind}.txt`, linesToText(source));
    },
    [lines, visible, executionId],
  );

  const stepSearch = (direction: 1 | -1) => {
    if (termMode) {
      const options = { regex: search.regex, caseSensitive: search.caseSensitive };
      if (direction === 1) termRef.current?.findNext(search.text, options);
      else termRef.current?.findPrevious(search.text, options);
      return;
    }
    setCurrentMatch(stepMatch(activeMatch, matchCount, direction));
  };

  const toggleSearch = useCallback(() => {
    setSearch((current) =>
      current.open ? { ...current, open: false } : { ...current, open: true },
    );
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey && event.shiftKey && !event.altKey && event.code === 'KeyS') {
      event.preventDefault();
      toggleSearch();
      return;
    }
    if (search.open && event.key === 'F3') {
      event.preventDefault();
      stepSearch(event.shiftKey ? -1 : 1);
      return;
    }
    const inLog = (event.target as HTMLElement).closest('.dwp-output-log') !== null;
    if (inLog && event.ctrlKey && !event.shiftKey && !event.altKey && event.code === 'KeyL') {
      event.preventDefault();
      clearScreen();
    }
  };

  const style = {
    '--dwp-output-stderr': statusTokens[themeMode].execution.Failed.color,
  } as CSSProperties;

  const emptyText =
    filtering && lines.length > 0
      ? query.stream !== 'all' && query.levels.size === 0 && query.text === ''
        ? t('exec.output.emptyChannel', { channel: query.stream })
        : t('exec.out.filter.empty')
      : live
        ? t('exec.output.emptyLive')
        : t('exec.output.empty');

  const newLines = pausedAtLines === null ? 0 : Math.max(0, lines.length - pausedAtLines);
  const modeSwitch = (
    <div
      role="group"
      aria-label={t('exec.out.mode.label')}
      title={focusSeq !== null ? t('exec.out.mode.focusNote') : undefined}
    >
      <Radio.Group
        size="small"
        optionType="button"
        buttonStyle="solid"
        value={termMode ? 'terminal' : 'text'}
        onChange={(event) => updatePrefs({ mode: event.target.value as OutputMode })}
        options={[
          { value: 'text', label: t('exec.out.mode.text') },
          {
            value: 'terminal',
            label: t('exec.out.mode.terminal'),
            disabled: focusSeq !== null,
          },
        ]}
      />
    </div>
  );

  return (
    <div className="dwp-output" style={style} onKeyDown={onKeyDown}>
      <OutputToolbar
        modeSwitch={modeSwitch}
        openMenu={<OpenAppMenu endpoints={endpoints} onAnnounce={setAnnouncement} />}
        wrapDisabled={termMode}
        hideChannel={ttyRun}
        compact={compact}
        toolbarStart={toolbarStart}
        toolbarEnd={toolbarEnd}
        query={query}
        onQuery={patchQuery}
        counts={counts}
        filterOpen={filterOpen}
        onFilterOpen={setFilterOpen}
        searchOpen={search.open}
        onSearchToggle={toggleSearch}
        wrap={prefs.wrap}
        onWrap={(wrap) => updatePrefs({ wrap })}
        following={following}
        onToggleFollowing={() => setFollowing((current) => !current)}
        focusButton={
          focus.kind === 'found'
            ? { label: t('exec.output.goto', { seq: focusSeq ?? 0 }), onClick: scrollToFocus }
            : null
        }
        onClear={clearScreen}
        canCopySelection={termMode}
        onCopy={(kind) => void copy(kind)}
        logUrl={logUrl}
        onDownload={download}
      />
      {filterOpen ? (
        <FilterBar
          query={query}
          onQuery={patchQuery}
          error={patternError}
          shown={visible.length}
          total={counts.stdout + counts.stderr}
        />
      ) : null}
      {search.open ? (
        <SearchBar
          text={search.text}
          regex={search.regex}
          caseSensitive={search.caseSensitive}
          onChange={(patch) => setSearch((current) => ({ ...current, ...patch }))}
          index={termMode ? (termResults ? termResults.index + 1 : 0) : activeMatch + 1}
          count={termMode ? (termResults?.count ?? 0) : matchCount}
          capped={!termMode && matchCount >= 5000}
          error={termMode ? termPatternError : found.error}
          partial={!termMode && hidden > 0}
          onStep={stepSearch}
          onClose={() => setSearch((current) => ({ ...current, open: false }))}
        />
      ) : null}
      <span className="dwp-visually-hidden" role="status">
        {announcement}
      </span>

      {banners
        .filter((banner) => banner !== 'pipe' || termMode)
        .map((banner) => (
          <Alert
            key={banner}
            type={banner === 'lost' ? 'warning' : 'info'}
            showIcon
            role="status"
            title={t(BANNER_KEYS[banner])}
          />
        ))}
      {ttyRun && !termMode ? (
        <Typography.Text type="secondary">{t('tty.text.note')}</Typography.Text>
      ) : null}
      {clearedAt > 0 ? (
        <Alert
          type="info"
          showIcon
          role="status"
          title={t('exec.out.clear.banner', { seq: clearedAt })}
          action={
            <Button size="small" type="link" onClick={restoreScreen}>
              {t('exec.out.clear.restore')}
            </Button>
          }
        />
      ) : null}
      {output.truncated ? (
        <Alert
          type="warning"
          showIcon
          title={t('exec.output.truncatedTitle')}
          description={t('exec.output.truncatedDesc')}
        />
      ) : null}
      {hidden > 0 && !termMode ? (
        <Typography.Text type="secondary" role="status">
          {t('exec.output.hidden', { n: hidden, shown: rows.length })}
          {logUrl ? (
            <>
              . <a href={logUrl}>{t('exec.output.downloadFull')}</a>
            </>
          ) : (
            '.'
          )}
        </Typography.Text>
      ) : null}
      {(filtering || termMode) && output.evicted > 0 ? (
        <Typography.Text type="secondary">
          {t('exec.output.evicted', { n: output.evicted })}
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
      {termMode && filtering ? (
        <Typography.Text type="secondary">
          {t('exec.out.terminal.filterNote')}
          {visible.length > MAX_FILTERED_LINES
            ? ` ${t('exec.out.terminal.limited', { n: MAX_FILTERED_LINES })}`
            : ''}
        </Typography.Text>
      ) : null}
      {loading && output.entries.length === 0 && !error ? (
        <LoadingState label={t('exec.output.loading')} />
      ) : termMode ? (
        <>
          <ExecutionTerminal
            ref={termRef}
            output={output}
            visible={visible}
            filtering={filtering}
            signature={signature}
            clearedAt={clearedAt}
            tintStderr={prefs.tintStderr}
            following={following}
            onFollowingChange={setFollowing}
            onSearchResults={setTermResults}
            onCopySelection={(text) => void copySelection(text)}
            onOpenLink={openLink}
            label={ttyRun ? t('tty.region') : t('exec.out.terminal.region')}
            tty={ttyRun}
            allowInput={typing}
            onInput={(data) => void tty.send(data)}
            onResize={tty.sendResize}
            onPasteRequest={setPendingPaste}
            onLeave={() => barRef.current?.focusToggle()}
            {...(ttyRun ? { hint: t('tty.hint') } : {})}
          />
          {ttyRun && running ? (
            <TtyInputBar
              ref={barRef}
              allowInput={typing}
              onAllowInputChange={changeAllowInput}
              onKey={(key) => void tty.send(key.data)}
              notice={tty.notice}
            />
          ) : null}
          {following ? null : (
            <Button
              size="small"
              className="dwp-output-jump"
              icon={<VerticalAlignBottomOutlined aria-hidden="true" />}
              onClick={() => {
                setFollowing(true);
                termRef.current?.scrollToBottom();
              }}
            >
              {newLines > 0 ? t('exec.out.jumpNew', { n: newLines }) : t('exec.out.jump')}
            </Button>
          )}
        </>
      ) : (
        <div
          ref={logRef}
          className="dwp-output-log"
          data-wrap={prefs.wrap ? 'true' : 'false'}
          role="log"
          aria-live="off"
          aria-label={t('exec.output.log')}
          tabIndex={0}
          onClickCapture={(event) => {
            const anchor = (event.target as HTMLElement).closest<HTMLElement>('a[data-dwp-link]');
            if (!anchor) return;
            event.preventDefault();
            openLink(anchor.dataset.dwpLink ?? '');
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            const anchor = (event.target as HTMLElement).closest<HTMLElement>('a[data-dwp-link]');
            if (!anchor || anchor.hasAttribute('href')) return;
            event.preventDefault();
            openLink(anchor.dataset.dwpLink ?? '');
          }}
          onScroll={(event) => {
            const element = event.currentTarget;
            const gap = element.scrollHeight - element.scrollTop - element.clientHeight;
            setFollowing(gap < FOLLOW_THRESHOLD);
          }}
        >
          {rows.length === 0 ? (
            <div className="dwp-output-empty">{emptyText}</div>
          ) : (
            rows.map((line) => (
              <OutputRow
                key={line.id}
                line={line}
                text={line.plain}
                focused={focus.kind === 'found' && focus.lineId === line.id}
                focusLabel={selectedLabel}
                marks={marksByLine.get(line.id)}
                links={linksFor(line)}
              />
            ))
          )}
        </div>
      )}
      {pendingPaste !== null ? (
        <Modal
          open
          title={t('tty.paste.title')}
          okText={t('tty.paste.ok')}
          cancelText={t('tty.paste.cancel')}
          onOk={() => {
            tty.send(pendingPaste);
            setPendingPaste(null);
          }}
          onCancel={() => setPendingPaste(null)}
          afterClose={() => termRef.current?.focus()}
        >
          <Typography.Paragraph>
            {t('tty.paste.body', {
              lines: lineCount(pendingPaste),
              chars: pendingPaste.length,
            })}
          </Typography.Paragraph>
          <pre className="dwp-tty-paste" tabIndex={0} aria-label={t('tty.paste.preview')}>
            {pastePreview(pendingPaste)}
          </pre>
        </Modal>
      ) : null}
    </div>
  );
}
