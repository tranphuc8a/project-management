import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert, Button, Dropdown, Input, Tooltip, type MenuProps } from 'antd';
import {
  ArrowDownOutlined,
  CaretRightOutlined,
  CopyOutlined,
  DownloadOutlined,
  PauseOutlined,
  SearchOutlined,
  SnippetsOutlined,
  UpOutlined,
  DownOutlined,
  CloseOutlined,
  EnterOutlined,
} from '@ant-design/icons';
import type { Terminal as XTerm } from '@xterm/xterm';
import type { FitAddon } from '@xterm/addon-fit';
import type { SearchAddon } from '@xterm/addon-search';
import { useTerminalSession, type TerminalSessionView, type TerminalSink } from '../api/terminals';
import type { TerminalConnection } from '../api/terminal-stream';
import { StatusTag } from './StatusTag';
import { useDwpTheme } from './ThemeProvider';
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
  /** Buttons added to the toolbar (rename, close ...). */
  actions?: ReactNode;
  /** Shown under the toolbar once the shell has exited (e.g. "open a new one"). */
  exitedActions?: ReactNode;
};

type XtermModules = {
  Terminal: typeof import('@xterm/xterm').Terminal;
  FitAddon: typeof import('@xterm/addon-fit').FitAddon;
  SearchAddon: typeof import('@xterm/addon-search').SearchAddon;
};

const RESIZE_DEBOUNCE_MS = 120;
const DOUBLE_ESCAPE_MS = 600;

/** Keys a phone keyboard lacks (or that a screen reader user cannot type into xterm). */
const SPECIAL_KEYS: Array<{ key: string; label: string; data: string }> = [
  { key: 'esc', label: 'Esc', data: '\u001b' },
  { key: 'tab', label: 'Tab', data: '\t' },
  { key: 'ctrl-c', label: 'Ctrl+C (ngắt lệnh)', data: '\u0003' },
  { key: 'ctrl-d', label: 'Ctrl+D (kết thúc nhập)', data: '\u0004' },
  { key: 'up', label: 'Mũi tên lên', data: '\u001b[A' },
  { key: 'down', label: 'Mũi tên xuống', data: '\u001b[B' },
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
  autoFocus = false,
  onFocusPane,
  onSwitchPane,
  onConnectionChange,
  onDownloadLog,
  actions,
  exitedActions,
}: TerminalPaneProps) {
  const { mode, reducedMotion } = useDwpTheme();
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
      announce('Chưa chọn văn bản để sao chép.');
      return;
    }
    announce((await copyText(text)) ? 'Đã sao chép vùng chọn.' : 'Trình duyệt chặn sao chép.');
  }, [term, announce]);

  const doPaste = useCallback(async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text.length > 0) term?.paste(text);
    } catch {
      announce('Trình duyệt chặn đọc clipboard. Hãy dán bằng phím tắt của trình duyệt.');
    }
    term?.focus();
  }, [term, announce]);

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
        modules.Terminal.strings.promptLabel = 'Nhập lệnh cho terminal';
        modules.Terminal.strings.tooMuchOutput = 'Quá nhiều output nên đọc từng dòng bị tạm dừng.';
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
              case 'KeyF':
                return handled(() => {
                  setSearchOpen(true);
                  window.setTimeout(() => searchInputRef.current?.select(), 0);
                });
              case 'KeyM':
                return handled(leaveTerminal);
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

  const downloadMenu: MenuProps = {
    items: [
      { key: 'text', label: 'Tải log văn bản (bỏ màu và escape)' },
      { key: 'raw', label: 'Tải log gốc (giữ escape ANSI)' },
    ],
    onClick: ({ key }) => {
      void onDownloadLog?.(key === 'raw');
    },
  };

  const keysMenu: MenuProps = {
    items: SPECIAL_KEYS.map((entry) => ({ key: entry.key, label: entry.label })),
    onClick: ({ key }) => {
      const entry = SPECIAL_KEYS.find((item) => item.key === key);
      if (entry) view.sendInput(entry.data);
      term?.focus();
    },
  };

  const session = view.session;
  const running = connection !== 'exited' && connection !== 'closed' && connection !== 'lost';
  const connectionTag = (() => {
    switch (connection) {
      case 'live':
        return <StatusTag kind="process" state="Running" label="Đang chạy" />;
      case 'connecting':
        return <StatusTag kind="process" state="Starting" label="Đang kết nối" />;
      case 'reconnecting':
        return <StatusTag kind="process" state="Orphan" label="Mất kết nối" />;
      case 'exited':
        return <StatusTag kind="process" state="Exited" label="Shell đã thoát" />;
      case 'closed':
        return <StatusTag kind="process" state="Stopped" label="Đã đóng" />;
      case 'lost':
        return <StatusTag kind="process" state="Orphan" label="Không khôi phục được" />;
    }
  })();

  const resultText = results
    ? results.count === 0 || results.index < 0
      ? 'Không có kết quả'
      : `${results.index + 1}/${results.count}`
    : '';

  return (
    <section
      ref={sectionRef}
      className={focused ? 'dwp-terminal-pane is-focused' : 'dwp-terminal-pane'}
      role="region"
      aria-label={`Terminal ${title}`}
      aria-describedby={hintId}
    >
      <div className="dwp-terminal-toolbar" role="toolbar" aria-label={`Công cụ terminal ${title}`}>
        {connectionTag}
        <Tooltip title="Tìm trong output (Ctrl+Shift+F)">
          <Button
            size="small"
            icon={<SearchOutlined aria-hidden="true" />}
            aria-label="Tìm trong output"
            aria-pressed={searchOpen}
            onClick={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
          />
        </Tooltip>
        <Tooltip title="Sao chép vùng chọn (Ctrl+Shift+C)">
          <Button
            size="small"
            icon={<CopyOutlined aria-hidden="true" />}
            aria-label="Sao chép vùng chọn"
            onClick={() => void doCopy()}
          />
        </Tooltip>
        <Tooltip title="Dán từ clipboard (Ctrl+Shift+V)">
          <Button
            size="small"
            icon={<SnippetsOutlined aria-hidden="true" />}
            aria-label="Dán từ clipboard"
            disabled={!running || connection !== 'live'}
            onClick={() => void doPaste()}
          />
        </Tooltip>
        <Tooltip
          title={
            view.paused
              ? 'Tiếp tục: hiện phần output đã bỏ lỡ'
              : 'Tạm dừng: đóng băng màn hình để đọc (output vẫn được lưu trên máy chủ)'
          }
        >
          <Button
            size="small"
            icon={
              view.paused ? (
                <CaretRightOutlined aria-hidden="true" />
              ) : (
                <PauseOutlined aria-hidden="true" />
              )
            }
            aria-label={view.paused ? 'Tiếp tục cập nhật màn hình' : 'Tạm dừng cập nhật màn hình'}
            aria-pressed={view.paused}
            onClick={() => {
              view.setPaused(!view.paused);
              announce(
                view.paused ? 'Đã tiếp tục cập nhật output.' : 'Đã tạm dừng cập nhật output.',
              );
            }}
          />
        </Tooltip>
        <Tooltip title="Rời khỏi terminal (Ctrl+Shift+M hoặc Esc hai lần)">
          <Button size="small" aria-label="Rời terminal" disabled={!term} onClick={leaveTerminal}>
            Rời terminal
          </Button>
        </Tooltip>
        <Tooltip title="Cuộn xuống cuối">
          <Button
            size="small"
            icon={<ArrowDownOutlined aria-hidden="true" />}
            aria-label="Cuộn xuống cuối"
            onClick={scrollToEnd}
          />
        </Tooltip>
        {onDownloadLog ? (
          <Dropdown menu={downloadMenu} trigger={['click']}>
            <Button
              size="small"
              icon={<DownloadOutlined aria-hidden="true" />}
              aria-label="Tải output"
            >
              Tải output
            </Button>
          </Dropdown>
        ) : null}
        {running ? (
          <Dropdown menu={keysMenu} trigger={['click']} disabled={connection !== 'live'}>
            <Button size="small" aria-label="Gửi phím đặc biệt" disabled={connection !== 'live'}>
              Phím đặc biệt
            </Button>
          </Dropdown>
        ) : null}
        {actions}
      </div>

      {connection === 'reconnecting' ? (
        <Alert
          className="dwp-terminal-banner"
          type="warning"
          showIcon
          role="status"
          title="Mất kết nối, đang thử lại…"
          description="Nội dung đã có vẫn giữ nguyên; phím gõ lúc này chưa được gửi. Khi nối lại, output bị lỡ sẽ được tải bổ sung."
        />
      ) : null}
      {view.paused ? (
        <Alert
          className="dwp-terminal-banner"
          type="info"
          showIcon
          role="status"
          title="Đã tạm dừng cập nhật màn hình"
          description={
            <div className="dwp-terminal-alert-body">
              <span>
                Output vẫn được lưu trên máy chủ; bấm Tiếp tục để hiện phần còn thiếu. Phím bạn gõ
                vẫn được gửi tới shell nhưng chưa hiện ra trên màn hình lúc này.
              </span>
              <div>
                <Button size="small" onClick={() => view.setPaused(false)}>
                  Tiếp tục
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
          closable={{ onClose: view.dismissTruncated, 'aria-label': 'Ẩn ghi chú cắt output' }}
          title="Một phần output cũ đã bị cắt"
          description={`Scrollback của máy chủ có giới hạn nên đoạn đầu đã bị bỏ${
            view.droppedBytes > 0 ? ` (${view.droppedBytes.toLocaleString('vi-VN')} byte)` : ''
          }.`}
        />
      ) : null}
      {connection === 'exited' ? (
        <Alert
          className="dwp-terminal-banner"
          type="info"
          showIcon
          role="status"
          title={`Shell đã thoát${
            session?.exitCode !== null && session?.exitCode !== undefined
              ? ` (mã ${session.exitCode})`
              : session?.exitSignal
                ? ` (tín hiệu ${session.exitSignal})`
                : ''
          }`}
          description={
            <div className="dwp-terminal-alert-body">
              <span>
                Bạn vẫn xem, tìm và tải được output đã lưu, nhưng không nhập thêm được. Xóa phiên sẽ
                xóa luôn output này: hãy &quot;Tải output&quot; trước nếu cần.
              </span>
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
          closable={{ onClose: view.dismissNotice, 'aria-label': 'Ẩn thông báo' }}
          title={view.notice.message}
        />
      ) : null}
      {loadFailed ? (
        <Alert
          className="dwp-terminal-banner"
          type="error"
          showIcon
          role="alert"
          title="Không tải được thành phần terminal"
          description="Tải lại trang để thử lại."
        />
      ) : null}

      {searchOpen ? (
        <div className="dwp-terminal-search" role="search" aria-label="Tìm trong output terminal">
          <Input
            ref={(node) => {
              searchInputRef.current = node?.input ?? null;
            }}
            size="small"
            value={query}
            placeholder="Tìm trong output"
            aria-label="Từ khóa tìm trong output"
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
            aria-label="Kết quả trước"
            onClick={() => runSearch('previous')}
          />
          <Button
            size="small"
            icon={<DownOutlined aria-hidden="true" />}
            aria-label="Kết quả sau"
            onClick={() => runSearch('next')}
          />
          <Button
            size="small"
            aria-pressed={caseSensitive}
            aria-label="Phân biệt chữ hoa thường"
            type={caseSensitive ? 'primary' : 'default'}
            onClick={() => setCaseSensitive((value) => !value)}
          >
            Aa
          </Button>
          <span className="dwp-terminal-search-result" role="status">
            {resultText}
          </span>
          <Button
            size="small"
            icon={<CloseOutlined aria-hidden="true" />}
            aria-label="Đóng tìm kiếm"
            onClick={closeSearch}
          />
        </div>
      ) : null}

      <div
        className="dwp-terminal-host"
        ref={hostRef}
        style={{ ['--dwp-terminal-bg' as string]: terminalTheme(mode).background }}
      />

      <p className="dwp-terminal-hint" id={hintId}>
        <EnterOutlined aria-hidden="true" /> Tab và Esc được gửi tới shell. Rời khỏi terminal:
        Ctrl+Shift+M hoặc Esc hai lần liên tiếp (Esc đầu vẫn gửi tới shell). Tìm: Ctrl+Shift+F · Sao
        chép/Dán: Ctrl+Shift+C / V · Đổi pane: Ctrl+Shift+← / →.
      </p>
      <div className="dwp-visually-hidden" role="status" aria-live="polite" aria-atomic="true">
        {status}
      </div>
    </section>
  );
}

export default TerminalPane;
