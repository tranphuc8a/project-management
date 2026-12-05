import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert, Button, Dropdown, Input, Popover, Tooltip, type MenuProps } from 'antd';
import {
  EllipsisOutlined,
  QuestionCircleOutlined,
  SearchOutlined,
  UpOutlined,
  DownOutlined,
  CloseOutlined,
} from '@ant-design/icons';
import type { Terminal as XTerm } from '@xterm/xterm';
import type { FitAddon } from '@xterm/addon-fit';
import type { SearchAddon } from '@xterm/addon-search';
import { useTerminalSession, type TerminalSessionView, type TerminalSink } from '../api/terminals';
import { translate, useFormat, useT, type PlainKey } from '../i18n';
import type { TerminalConnection } from '../api/terminal-stream';
import { StatusTag } from './StatusTag';
import { useDwpTheme } from './ThemeProvider';
import { isFittable } from './terminal-fit';
import { terminalSearchColors, terminalTheme } from './terminal-theme';
import './terminal-pane.css';

/**
 * xterm.js terminal bound to one portal terminal session.
 *
 * - xterm and its CSS are loaded with a dynamic `import()` the first time a pane mounts, so they
 *   stay out of every chunk but the Terminals screen's.
 * - Output is replayed through `useTerminalSession` (snapshot then live frames, `resume` after a
 *   reconnect). The terminal keeps its text while the connection is down.
 * - Accessibility: the pane is a labelled region; output is NOT announced line by line (xterm's
 *   screen reader mode is an explicit opt-in); only short status messages go to a polite live
 *   region. xterm captures Tab and Esc for the shell, so Ctrl+Shift+M leaves the terminal.
 */

export type TerminalPaneSettings = {
  scrollback: number;
  fontSize: number;
  copyOnSelect: boolean;
  screenReaderMode: boolean;
};

export type TerminalPaneProps = {
  sessionId: string;
  /** Session name, used for the region label. */
  title: string;
  settings: TerminalPaneSettings;
  /** The pane is the one that receives keyboard shortcuts of the screen. */
  focused?: boolean;
  /** Focus the terminal once it is ready (a session the user has just opened). */
  autoFocus?: boolean;
  onFocusPane?: () => void;
  /** Ctrl+Shift+← / → inside the terminal. */
  onSwitchPane?: (delta: 1 | -1) => void;
  onConnectionChange?: (connection: TerminalConnection, view: TerminalSessionView) => void;
  /** Downloads the server log; `raw` keeps escape sequences. Errors are reported by the owner. */
  onDownloadLog?: (raw: boolean) => Promise<void>;
  /** Draws the focus ring of the pane (a split view); defaults to `focused`. */
  showFocusRing?: boolean;
  /** Project and directory, shown in the footer next to the connection state. */
  meta?: ReactNode;
  /** Buttons added to the overlay toolbar (rename, close ...). */
  actions?: ReactNode;
  /** Shown under the toolbar once the shell has exited (e.g. "open a new one"). */
  exitedActions?: ReactNode;
};

type XtermModules = {
  Terminal: typeof import('@xterm/xterm').Terminal;
  FitAddon: typeof import('@xterm/addon-fit').FitAddon;
  SearchAddon: typeof import('@xterm/addon-search').SearchAddon;
};

/** Label of the match-case toggle: a glyph, not a word, so it is the same in every language. */
const CASE_SENSITIVE_GLYPH = 'Aa';
const RESIZE_DEBOUNCE_MS = 120;
const DOUBLE_ESCAPE_MS = 600;

/** Keys a phone keyboard lacks (or that a screen reader user cannot type into xterm). */
const SPECIAL_KEYS: Array<{
  key: string;
  label: string | PlainKey;
  data: string;
  translated?: true;
}> = [
  { key: 'esc', label: 'Esc', data: '\u001b' },
  { key: 'tab', label: 'Tab', data: '\t' },
  { key: 'ctrl-c', label: 'terminal.key.ctrlC', data: '\u0003', translated: true },
  { key: 'ctrl-d', label: 'terminal.key.ctrlD', data: '\u0004', translated: true },
  { key: 'up', label: 'terminal.key.up', data: '\u001b[A', translated: true },
  { key: 'down', label: 'terminal.key.down', data: '\u001b[B', translated: true },
];

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}

export function TerminalPane({
  sessionId,
  title,
  settings,
  focused = false,
  showFocusRing,
  meta,
  autoFocus = false,
  onFocusPane,
  onSwitchPane,
  onConnectionChange,
  onDownloadLog,
  actions,
  exitedActions,
}: TerminalPaneProps) {
  const { mode, reducedMotion } = useDwpTheme();
  const { t } = useT();
  const format = useFormat();
  const hintId = useId();
  const sectionRef = useRef<HTMLElement | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  const suppressInput = useRef(0);
  const [term, setTerm] = useState<XTerm | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [status, setStatus] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [results, setResults] = useState<{ index: number; count: number } | null>(null);

  const sink = useMemo<TerminalSink | null>(
    () =>
      term
        ? {
            reset: () => term.reset(),
            write: (data, replay) => {
              if (replay) {
                // Text replayed from a snapshot may contain queries; the answers must not reach the PTY.
                suppressInput.current += 1;
                term.write(data, () => {
                  suppressInput.current -= 1;
                });
              } else {
                term.write(data);
              }
            },
          }
        : null,
    [term],
  );
  const view = useTerminalSession(sessionId, sink);

  // The handlers given to xterm once must always reach the latest props and hook functions.
  const latest = useRef({ view, settings, onFocusPane, onSwitchPane, mode });
  latest.current = { view, settings, onFocusPane, onSwitchPane, mode };

  /** Moves keyboard focus out of xterm (which captures Tab and Esc) to the pane's toolbar. */
  const leaveTerminal = useCallback(() => {
    sectionRef.current?.querySelector<HTMLElement>('.dwp-terminal-toolbar button')?.focus();
  }, []);

  const announce = useCallback((message: string) => {
    setStatus('');
    window.setTimeout(() => setStatus(message), 30);
  }, []);

  const searchOptions = useCallback(
    (incremental: boolean) => ({
      caseSensitive,
      incremental,
      decorations: terminalSearchColors(latest.current.mode),
    }),
    [caseSensitive],
  );

  const runSearch = useCallback(
    (direction: 'next' | 'previous', incremental = false) => {
      const addon = searchRef.current;
      if (!addon || query.length === 0) {
        setResults(null);
        return;
      }
      const needle = query.normalize('NFC');
      const found =
        direction === 'next'
          ? addon.findNext(needle, searchOptions(incremental))
          : addon.findPrevious(needle, searchOptions(false));
      if (!found) setResults({ index: -1, count: 0 });
    },
    [query, searchOptions],
  );

  const closeSearch = useCallback(() => {
    searchRef.current?.clearDecorations();
    setSearchOpen(false);
    setResults(null);
    term?.focus();
  }, [term]);

  const doCopy = useCallback(async () => {
    const text = term?.getSelection() ?? '';
    if (text.length === 0) {
      announce(t('terminal.copy.empty'));
      return;
    }
    announce(t((await copyText(text)) ? 'terminal.copy.done' : 'terminal.copy.blocked'));
  }, [term, announce, t]);

  const doPaste = useCallback(async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text.length > 0) term?.paste(text);
    } catch {
      announce(t('terminal.paste.blocked'));
    }
    term?.focus();
  }, [term, announce, t]);

  // --- load xterm and mount it -----------------------------------------------------------------
  useEffect(() => {
    let disposed = false;
    let teardown: (() => void) | null = null;

    void Promise.all([
      import('@xterm/xterm'),
      import('@xterm/addon-fit'),
      import('@xterm/addon-search'),
      import('@xterm/xterm/css/xterm.css'),
    ])
      .then(([xtermModule, fitModule, searchModule]) => {
        const host = hostRef.current;
        if (disposed || !host) return;
        const modules: XtermModules = {
          Terminal: xtermModule.Terminal,
          FitAddon: fitModule.FitAddon,
          SearchAddon: searchModule.SearchAddon,
        };
        const current = latest.current;
        modules.Terminal.strings.promptLabel = translate('terminal.xterm.prompt');
        modules.Terminal.strings.tooMuchOutput = translate('terminal.xterm.tooMuchOutput');
        const fontFamily =
          getComputedStyle(host).getPropertyValue('--dwp-font-family-code').trim() || 'monospace';
        const blink =
          !reducedMotion && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const terminal = new modules.Terminal({
          allowProposedApi: true,
          cursorBlink: blink,
          fontFamily,
          fontSize: current.settings.fontSize,
          lineHeight: 1.2,
          scrollback: current.settings.scrollback,
          screenReaderMode: current.settings.screenReaderMode,
          smoothScrollDuration: 0,
          minimumContrastRatio: 4.5,
          theme: { ...terminalTheme(current.mode) },
        });
        const fit = new modules.FitAddon();
        const search = new modules.SearchAddon();
        terminal.loadAddon(fit);
        terminal.loadAddon(search);
        terminal.open(host);
        // The keyboard hints belong to the input the screen reader lands on.
        terminal.textarea?.setAttribute('aria-describedby', hintId);
        fitRef.current = fit;
        searchRef.current = search;

        const disposables = [
          terminal.onData((data) => {
            if (suppressInput.current > 0) return;
            latest.current.view.sendInput(data);
          }),
          search.onDidChangeResults((event) =>
            setResults({ index: event.resultIndex, count: event.resultCount }),
          ),
        ];

        let copyTimer: number | undefined;
        disposables.push(
          terminal.onSelectionChange(() => {
            if (!latest.current.settings.copyOnSelect) return;
            window.clearTimeout(copyTimer);
            copyTimer = window.setTimeout(() => {
              const text = terminal.getSelection();
              if (text.length > 0) void copyText(text);
            }, 200);
          }),
        );

        let lastEscape = 0;
        terminal.attachCustomKeyEventHandler((event) => {
          if (event.type !== 'keydown') return true;
          // Fallback exit: Esc twice in a row. The first Esc still reaches the shell.
          const plain = !event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey;
          if (event.code === 'Escape' && plain) {
            const now = Date.now();
            if (now - lastEscape < DOUBLE_ESCAPE_MS) {
              lastEscape = 0;
              event.preventDefault();
              event.stopPropagation();
              leaveTerminal();
              return false;
            }
            lastEscape = now;
            return true;
          }
          if (!['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) lastEscape = 0;
          const chord = event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey;
          if (chord) {
            const handled = (action: () => void) => {
              event.preventDefault();
              // The screen also listens for these chords; handle each press once.
              event.stopPropagation();
              action();
              return false;
            };
            switch (event.code) {
              case 'KeyC':
                return handled(() => {
                  const text = terminal.getSelection();
                  if (text.length > 0) void copyText(text);
                });
              case 'KeyV':
                return handled(() => {
                  void navigator.clipboard
                    .readText()
                    .then((text) => text.length > 0 && terminal.paste(text))
                    .catch(() => undefined);
                });
              case 'KeyS':
                return handled(() => {
                  setSearchOpen(true);
                  window.setTimeout(() => searchInputRef.current?.select(), 0);
                });
              case 'KeyF':
                // Focus chord of the shell (docs/design/10 §B5): not for the shell, and the event
                // still bubbles to the window listener (see view-mode.ts).
                return false;
              case 'KeyM':
                return handled(leaveTerminal);
              case 'Enter':
              case 'NumpadEnter':
                // Fullscreen chord of the shell: xterm must not send it to the shell as a line
                // feed; the event still bubbles to the window listener (see view-mode.ts).
                return false;
              case 'ArrowLeft':
                return handled(() => latest.current.onSwitchPane?.(-1));
              case 'ArrowRight':
                return handled(() => latest.current.onSwitchPane?.(1));
              default:
                return true;
            }
          }
          if (event.metaKey && !event.ctrlKey && !event.altKey && event.code === 'KeyC') {
            if (terminal.hasSelection()) {
              void copyText(terminal.getSelection());
              return false;
            }
          }
          return true;
        });

        const onFocusIn = () => latest.current.onFocusPane?.();
        host.addEventListener('focusin', onFocusIn);

        // Fit to the container; the PTY learns the new size through the debounced resize message.
        let resizeTimer: number | undefined;
        const refit = () => {
          // A hidden host (Focus, maximised panel, inactive tab) measures 0x0: keep the size.
          if (!isFittable(host.clientWidth, host.clientHeight)) return;
          try {
            fit.fit();
          } catch {
            return;
          }
          if (terminal.cols > 0 && terminal.rows > 0) {
            latest.current.view.sendResize(terminal.cols, terminal.rows);
          }
        };
        const observer = new ResizeObserver(() => {
          window.clearTimeout(resizeTimer);
          resizeTimer = window.setTimeout(refit, RESIZE_DEBOUNCE_MS);
        });
        observer.observe(host);
        refit();

        teardown = () => {
          window.clearTimeout(resizeTimer);
          window.clearTimeout(copyTimer);
          observer.disconnect();
          host.removeEventListener('focusin', onFocusIn);
          for (const disposable of disposables) disposable.dispose();
          fitRef.current = null;
          searchRef.current = null;
          terminal.dispose();
        };
        setTerm(terminal);
      })
      .catch(() => {
        if (!disposed) setLoadFailed(true);
      });

    return () => {
      disposed = true;
      setTerm(null);
      teardown?.();
    };
    // Mounted once per session; later changes reach xterm through the effects below.
  }, []);

  // --- keep xterm in step with settings and theme ----------------------------------------------
  useEffect(() => {
    if (!term) return;
    term.options.theme = { ...terminalTheme(mode) };
  }, [term, mode]);

  useEffect(() => {
    if (!term) return;
    term.options.scrollback = settings.scrollback;
    term.options.screenReaderMode = settings.screenReaderMode;
    if (term.options.fontSize !== settings.fontSize) {
      term.options.fontSize = settings.fontSize;
      try {
        const host = hostRef.current;
        if (host && !isFittable(host.clientWidth, host.clientHeight)) return;
        fitRef.current?.fit();
        view.sendResize(term.cols, term.rows);
      } catch {
        // Not laid out yet; the resize observer fits it later.
      }
    }
    // `view.sendResize` is stable across renders.
  }, [term, settings.scrollback, settings.fontSize, settings.screenReaderMode]);

  // Focus follows the pane when the user moves between panes, never on first render (it would
  // pull keyboard focus into the terminal, which captures Tab).
  const wasFocused = useRef(focused);
  useEffect(() => {
    if (focused && !wasFocused.current) term?.focus();
    wasFocused.current = focused;
  }, [focused, term]);

  useEffect(() => {
    if (autoFocus) term?.focus();
  }, [autoFocus, term]);

  const { connection } = view;
  useEffect(() => {
    onConnectionChange?.(connection, view);
    // Report only real changes of the connection.
  }, [connection, view.session?.state]);

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);

  // Re-run the search when its options change.
  useEffect(() => {
    if (!searchOpen) return;
    if (query.length === 0) {
      searchRef.current?.clearDecorations();
      setResults(null);
      return;
    }
    runSearch('next', true);
    // Only the query and options start a search; `runSearch` follows them.
  }, [query, caseSensitive, searchOpen]);

  const scrollToEnd = () => {
    term?.scrollToBottom();
    term?.focus();
  };

  const session = view.session;
  const running = connection !== 'exited' && connection !== 'closed' && connection !== 'lost';
  const live = connection === 'live';

  // One menu behind the overlay's "more" button; the frequent action (search) stays on the surface.
  const moreMenu: MenuProps = {
    triggerSubMenuAction: 'click',
    items: [
      { key: 'copy', label: t('terminal.copy') },
      { key: 'paste', label: t('terminal.paste'), disabled: !running || !live },
      {
        key: 'pause',
        label: view.paused ? t('terminal.pause.resumeLabel') : t('terminal.pause.pauseLabel'),
      },
      { key: 'scrollEnd', label: t('terminal.scrollEnd') },
      { key: 'leave', label: t('terminal.leave'), disabled: !term },
      ...(onDownloadLog
        ? [
            {
              key: 'download',
              label: t('terminal.download'),
              children: [
                { key: 'download:text', label: t('terminal.download.text') },
                { key: 'download:raw', label: t('terminal.download.raw') },
              ],
            },
          ]
        : []),
      ...(running
        ? [
            {
              key: 'keys',
              label: t('terminal.keys'),
              disabled: !live,
              children: SPECIAL_KEYS.map((entry) => ({
                key: `key:${entry.key}`,
                label: entry.translated ? t(entry.label as PlainKey) : entry.label,
              })),
            },
          ]
        : []),
    ],
    onClick: ({ key }) => {
      if (key === 'copy') void doCopy();
      else if (key === 'paste') void doPaste();
      else if (key === 'pause') {
        view.setPaused(!view.paused);
        announce(view.paused ? t('terminal.pause.resumed') : t('terminal.pause.paused'));
      } else if (key === 'scrollEnd') scrollToEnd();
      else if (key === 'leave') leaveTerminal();
      else if (key.startsWith('download:')) void onDownloadLog?.(key === 'download:raw');
      else if (key.startsWith('key:')) {
        const entry = SPECIAL_KEYS.find((item) => `key:${item.key}` === key);
        if (entry) view.sendInput(entry.data);
        term?.focus();
      }
    },
  };

  const connectionTag = (() => {
    switch (connection) {
      case 'live':
        return (
          <StatusTag
            kind="process"
            variant="dot"
            state="Running"
            label={t('terminal.connection.live')}
          />
        );
      case 'connecting':
        return (
          <StatusTag
            kind="process"
            variant="dot"
            state="Starting"
            label={t('terminal.connection.connecting')}
          />
        );
      case 'reconnecting':
        return (
          <StatusTag
            kind="process"
            variant="dot"
            state="Orphan"
            label={t('terminal.connection.reconnecting')}
          />
        );
      case 'exited':
        return (
          <StatusTag
            kind="process"
            variant="dot"
            state="Exited"
            label={t('terminal.connection.exited')}
          />
        );
      case 'closed':
        return (
          <StatusTag
            kind="process"
            variant="dot"
            state="Stopped"
            label={t('terminal.connection.closed')}
          />
        );
      case 'lost':
        return (
          <StatusTag
            kind="process"
            variant="dot"
            state="Orphan"
            label={t('terminal.connection.lost')}
          />
        );
    }
  })();

  const resultText = results
    ? results.count === 0 || results.index < 0
      ? t('terminal.search.none')
      : `${results.index + 1}/${results.count}`
    : '';
  const ring = showFocusRing ?? focused;
  const size = session?.cols && session?.rows ? `${session.cols}×${session.rows}` : null;

  return (
    <section
      ref={sectionRef}
      className={ring ? 'dwp-terminal-pane is-focused' : 'dwp-terminal-pane'}
      role="region"
      aria-label={t('terminal.region', { title })}
      aria-describedby={hintId}
    >
      <div className="dwp-terminal-stage">
        <div
          className="dwp-terminal-host"
          ref={hostRef}
          style={{ ['--dwp-terminal-bg' as string]: terminalTheme(mode).background }}
        />

        <div className="dwp-terminal-banners">
          {connection === 'reconnecting' ? (
            <Alert
              className="dwp-terminal-banner"
              type="warning"
              showIcon
              role="status"
              title={t('terminal.reconnecting.title')}
              description={t('terminal.reconnecting.description')}
            />
          ) : null}
          {view.paused ? (
            <Alert
              className="dwp-terminal-banner"
              type="info"
              showIcon
              role="status"
              title={t('terminal.paused.title')}
              description={
                <div className="dwp-terminal-alert-body">
                  <span>{t('terminal.paused.description')}</span>
                  <div>
                    <Button size="small" onClick={() => view.setPaused(false)}>
                      {t('terminal.paused.resume')}
                    </Button>
                  </div>
                </div>
              }
            />
          ) : null}
          {view.truncated ? (
            <Alert
              className="dwp-terminal-banner"
              type="info"
              showIcon
              closable={{
                onClose: view.dismissTruncated,
                'aria-label': t('terminal.truncated.dismiss'),
              }}
              title={t('terminal.truncated.title')}
              description={
                view.droppedBytes > 0
                  ? t('terminal.truncated.descriptionBytes', {
                      bytes: format.number(view.droppedBytes),
                    })
                  : t('terminal.truncated.description')
              }
            />
          ) : null}
          {connection === 'exited' ? (
            <Alert
              className="dwp-terminal-banner"
              type="info"
              showIcon
              role="status"
              title={
                session?.exitCode !== null && session?.exitCode !== undefined
                  ? t('terminal.exited.titleCode', { code: session.exitCode })
                  : session?.exitSignal
                    ? t('terminal.exited.titleSignal', { signal: session.exitSignal })
                    : t('terminal.exited.title')
              }
              description={
                <div className="dwp-terminal-alert-body">
                  <span>{t('terminal.exited.description')}</span>
                  {exitedActions}
                </div>
              }
            />
          ) : null}
          {view.notice ? (
            <Alert
              key={view.notice.id}
              className="dwp-terminal-banner"
              type={view.notice.kind === 'error' ? 'warning' : 'info'}
              showIcon
              closable={{
                onClose: view.dismissNotice,
                'aria-label': t('terminal.notice.dismiss'),
              }}
              title={view.notice.message}
            />
          ) : null}
          {loadFailed ? (
            <Alert
              className="dwp-terminal-banner"
              type="error"
              showIcon
              role="alert"
              title={t('terminal.loadFailed.title')}
              description={t('terminal.loadFailed.description')}
            />
          ) : null}
        </div>

        <div
          className="dwp-terminal-overlay"
          data-pinned={searchOpen || menuOpen ? 'true' : undefined}
        >
          {searchOpen ? (
            <div
              className="dwp-terminal-search"
              role="search"
              aria-label={t('terminal.searchBar.region')}
            >
              <Input
                ref={(node) => {
                  searchInputRef.current = node?.input ?? null;
                }}
                size="small"
                value={query}
                placeholder={t('terminal.searchBar.placeholder')}
                aria-label={t('terminal.searchBar.keyword')}
                onChange={(event) => setQuery(event.target.value)}
                onPressEnter={(event) => runSearch(event.shiftKey ? 'previous' : 'next')}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    closeSearch();
                  }
                }}
              />
              <Button
                size="small"
                icon={<UpOutlined aria-hidden="true" />}
                aria-label={t('terminal.searchBar.previous')}
                onClick={() => runSearch('previous')}
              />
              <Button
                size="small"
                icon={<DownOutlined aria-hidden="true" />}
                aria-label={t('terminal.searchBar.next')}
                onClick={() => runSearch('next')}
              />
              <Button
                size="small"
                aria-pressed={caseSensitive}
                aria-label={t('terminal.searchBar.caseSensitive')}
                type={caseSensitive ? 'primary' : 'default'}
                onClick={() => setCaseSensitive((value) => !value)}
              >
                {CASE_SENSITIVE_GLYPH}
              </Button>
              <span className="dwp-terminal-search-result" role="status">
                {resultText}
              </span>
              <Button
                size="small"
                icon={<CloseOutlined aria-hidden="true" />}
                aria-label={t('terminal.searchBar.close')}
                onClick={closeSearch}
              />
            </div>
          ) : null}
          <div
            className="dwp-terminal-toolbar"
            role="toolbar"
            aria-label={t('terminal.toolbar', { title })}
          >
            <Tooltip title={t('terminal.find.tooltip')}>
              <Button
                size="small"
                icon={<SearchOutlined aria-hidden="true" />}
                aria-label={t('terminal.find')}
                aria-pressed={searchOpen}
                onClick={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
              />
            </Tooltip>
            <Dropdown
              menu={moreMenu}
              trigger={['click']}
              placement="bottomRight"
              onOpenChange={setMenuOpen}
            >
              <Button
                size="small"
                icon={<EllipsisOutlined aria-hidden="true" />}
                aria-label={t('terminals.pane.more')}
                aria-haspopup="menu"
              />
            </Dropdown>
            {actions}
          </div>
        </div>
      </div>

      <footer className="dwp-terminal-footer">
        {connectionTag}
        {meta}
        {size ? <span className="dwp-terminal-size">{size}</span> : null}
        <Popover
          trigger="click"
          placement="topRight"
          title={t('terminals.pane.helpTitle')}
          content={<p className="dwp-terminal-hint-text">{t('terminal.hint')}</p>}
        >
          <button type="button" className="dwp-terminal-help" aria-label={t('terminals.pane.help')}>
            <QuestionCircleOutlined aria-hidden="true" />
          </button>
        </Popover>
      </footer>
      <p className="dwp-visually-hidden" id={hintId}>
        {t('terminal.hint')}
      </p>
      <div className="dwp-visually-hidden" role="status" aria-live="polite" aria-atomic="true">
        {status}
      </div>
    </section>
  );
}

export default TerminalPane;
