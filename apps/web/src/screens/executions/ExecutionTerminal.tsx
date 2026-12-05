import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { Alert } from 'antd';
import type { Terminal as XTerm } from '@xterm/xterm';
import type { FitAddon } from '@xterm/addon-fit';
import type { SearchAddon } from '@xterm/addon-search';
import { translate, useT } from '../../i18n';
import { useDwpTheme } from '../../design-system';
import { copyText } from '../../design-system/clipboard';
import { isFittable } from '../../design-system/terminal-fit';
import { terminalSearchColors, terminalTheme } from '../../design-system/terminal-theme';
import { parseSettings, SETTINGS_STORAGE_KEY } from '../terminals/terminal-model';
import type { OutputLine } from './output-lines';
import type { OutputState } from './output-model';
import { terminalLinks } from './terminal-links';
import { needsPasteConfirm } from './tty-model';
import { planFiltered, planLive, sliceForWrite, type WriterMemory } from './terminal-writer';

/**
 * The execution log in xterm.js. Read-only for pipe executions (no TTY, nothing to type into); for
 * a `tty` execution ("Run in Terminal") it also takes keys once `allowInput` is on (default off,
 * docs/design/14 §2.3). It shows the same data as the Text view: live it appends the chunks as they arrive;
 * with a filter it shows the matching lines; "clear screen" hides everything up to a cut-off.
 *
 * - xterm and its CSS are loaded with `import()` the first time the view mounts.
 * - Keys: while nothing can be typed, Tab/Shift+Tab/Esc are released to the page (xterm would
 *   swallow them); with `allowInput` they go to the program and Esc Esc / Ctrl+Shift+M leave the
 *   terminal instead (`onLeave`). Ctrl+Shift+C copies the selection; Ctrl+Shift+S and the
 *   focus/fullscreen chords bubble to the viewer / the shell.
 * - Pasting several lines asks first (`onPasteRequest`); the owner sends the text with `paste()`.
 * - Screen readers: the Text view is the accessible way to read output (xterm's screen reader mode
 *   follows the Terminals setting); the view only announces its state through the viewer.
 */

export type TerminalFindOptions = { regex: boolean; caseSensitive: boolean };

export type ExecutionTerminalHandle = {
  findNext(text: string, options: TerminalFindOptions, incremental?: boolean): boolean;
  findPrevious(text: string, options: TerminalFindOptions): boolean;
  clearSearch(): void;
  hasSelection(): boolean;
  getSelection(): string;
  /** Everything in the terminal buffer as plain text (wrapped rows joined). */
  bufferText(): string;
  scrollToBottom(): void;
  focus(): void;
  /** Types text into the program as a paste (bracketed when the program asked for it). */
  paste(text: string): void;
};

export type ExecutionTerminalProps = {
  output: OutputState;
  /** Lines that match the filter (used only while `filtering`). */
  visible: readonly OutputLine[];
  filtering: boolean;
  /** Changes whenever the filter or the clear cut-off changes (forces a rebuild). */
  signature: string;
  clearedAt: number;
  tintStderr: boolean;
  following: boolean;
  onFollowingChange: (following: boolean) => void;
  onSearchResults: (results: { index: number; count: number } | null) => void;
  onCopySelection: (text: string) => void;
  /** A link was activated (URL text; the receiver validates it and may ask first). */
  onOpenLink: (url: string) => void;
  label: string;
  /** Interactive (pseudo-terminal) execution: raw PTY output, program-controlled cursor. */
  tty?: boolean;
  /** Keys are sent to the program (`onInput`). Only meaningful with `tty`. */
  allowInput?: boolean;
  onInput?: (data: string) => void;
  /** Size in characters after each fit (debounced); the owner forwards it to the PTY. */
  onResize?: (cols: number, rows: number) => void;
  /** A paste with several lines was held back; show a confirmation, then call `paste()`. */
  onPasteRequest?: (text: string) => void;
  /** Esc Esc / Ctrl+Shift+M: move focus out of the terminal. */
  onLeave?: () => void;
  /** Screen-reader hint tied to the terminal's input element. */
  hint?: string;
};

type XtermModules = {
  Terminal: typeof import('@xterm/xterm').Terminal;
  FitAddon: typeof import('@xterm/addon-fit').FitAddon;
  SearchAddon: typeof import('@xterm/addon-search').SearchAddon;
};

const RESIZE_DEBOUNCE_MS = 120;
const FILTERED_DEBOUNCE_MS = 150;
const HIDE_CURSOR = '\u001b[?25l';
const DOUBLE_ESCAPE_MS = 600;

function writeAll(terminal: XTerm, slices: readonly string[]): Promise<void> {
  return new Promise((resolve) => {
    let index = 0;
    const next = () => {
      if (index >= slices.length) {
        resolve();
        return;
      }
      terminal.write(slices[index++]!, next);
    };
    next();
  });
}

/** The terminal buffer as text; rows that are only the wrap of the previous one are joined. */
export function bufferToText(terminal: XTerm): string {
  const buffer = terminal.buffer.active;
  const rows: string[] = [];
  for (let index = 0; index < buffer.length; index += 1) {
    const line = buffer.getLine(index);
    if (!line) continue;
    const text = line.translateToString(true);
    if (line.isWrapped && rows.length > 0) rows[rows.length - 1] += text;
    else rows.push(text);
  }
  while (rows.length > 0 && rows[rows.length - 1] === '') rows.pop();
  return rows.join('\n');
}

export const ExecutionTerminal = forwardRef<ExecutionTerminalHandle, ExecutionTerminalProps>(
  function ExecutionTerminal(props, ref) {
    const { t } = useT();
    const { mode, reducedMotion } = useDwpTheme();
    const hintId = useId();
    const hostRef = useRef<HTMLDivElement | null>(null);
    const fitRef = useRef<FitAddon | null>(null);
    const searchRef = useRef<SearchAddon | null>(null);
    const [term, setTerm] = useState<XTerm | null>(null);
    const [loadFailed, setLoadFailed] = useState(false);

    const latest = useRef(props);
    latest.current = props;
    const modeRef = useRef(mode);
    modeRef.current = mode;
    const memory = useRef<WriterMemory | null>(null);
    const queue = useRef<Promise<void>>(Promise.resolve());
    const generation = useRef(0);
    const busy = useRef(0);

    // --- load xterm and mount it -------------------------------------------------------------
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
          modules.Terminal.strings.promptLabel = translate('terminal.xterm.prompt');
          modules.Terminal.strings.tooMuchOutput = translate('terminal.xterm.tooMuchOutput');
          const settings = parseSettings(
            (() => {
              try {
                return localStorage.getItem(SETTINGS_STORAGE_KEY);
              } catch {
                return null;
              }
            })(),
          );
          const fontFamily =
            getComputedStyle(host).getPropertyValue('--dwp-font-family-code').trim() || 'monospace';
          const terminal = new modules.Terminal({
            allowProposedApi: true,
            disableStdin: true,
            // The pipe log has bare line feeds: show them as line breaks (a PTY already sends CRLF).
            convertEol: latest.current.tty !== true,
            cursorBlink: false,
            cursorInactiveStyle: 'none',
            fontFamily,
            fontSize: settings.fontSize,
            lineHeight: 1.2,
            scrollback: settings.scrollback,
            screenReaderMode: settings.screenReaderMode,
            smoothScrollDuration: 0,
            minimumContrastRatio: 4.5,
            theme: { ...terminalTheme(modeRef.current) },
            // OSC 8 hyperlinks go through the same safe-link policy as the detected URLs.
            linkHandler: {
              activate: (_event, text) => latest.current.onOpenLink(text),
              allowNonHttpProtocols: false,
            },
          });
          const fit = new modules.FitAddon();
          const search = new modules.SearchAddon();
          terminal.loadAddon(fit);
          terminal.loadAddon(search);
          terminal.open(host);
          if (latest.current.tty !== true) terminal.write(HIDE_CURSOR);
          fitRef.current = fit;
          searchRef.current = search;
          if (terminal.textarea) terminal.textarea.setAttribute('aria-describedby', hintId);

          const disposables = [
            terminal.registerLinkProvider({
              provideLinks: (y, callback) => {
                const links = terminalLinks(terminal.buffer.active, y);
                callback(
                  links.length === 0
                    ? undefined
                    : links.map((link) => ({
                        range: { start: link.start, end: link.end },
                        text: link.text,
                        decorations: { underline: true, pointerCursor: true },
                        activate: () => latest.current.onOpenLink(link.href),
                      })),
                );
              },
            }),
            search.onDidChangeResults((event) =>
              latest.current.onSearchResults(
                event.resultCount === 0
                  ? { index: -1, count: 0 }
                  : { index: event.resultIndex, count: event.resultCount },
              ),
            ),
            terminal.onData((data) => latest.current.onInput?.(data)),
            terminal.onScroll(() => {
              if (busy.current > 0) return;
              const buffer = terminal.buffer.active;
              latest.current.onFollowingChange(buffer.viewportY >= buffer.baseY);
            }),
          ];
          let copyTimer: number | undefined;
          if (settings.copyOnSelect) {
            disposables.push(
              terminal.onSelectionChange(() => {
                window.clearTimeout(copyTimer);
                copyTimer = window.setTimeout(() => {
                  const text = terminal.getSelection();
                  if (text.length > 0) void copyText(text);
                }, 200);
              }),
            );
          }

          // A paste with line breaks would run commands at once: hold it back and ask first.
          const onPaste = (event: ClipboardEvent) => {
            const current = latest.current;
            if (current.allowInput !== true || !current.onPasteRequest) return;
            const text = event.clipboardData?.getData('text') ?? '';
            if (!needsPasteConfirm(text)) return;
            event.preventDefault();
            event.stopPropagation();
            current.onPasteRequest(text);
          };
          const pasteTarget = terminal.textarea;
          pasteTarget?.addEventListener('paste', onPaste, true);

          let lastEscape = 0;
          terminal.attachCustomKeyEventHandler((event) => {
            if (event.type !== 'keydown') return true;
            const plain = !event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey;
            const typing = latest.current.allowInput === true;
            if (typing) {
              // Tab and Esc belong to the program, so focus leaves by Esc Esc or Ctrl+Shift+M.
              if (plain && event.code === 'Escape') {
                const now = Date.now();
                if (now - lastEscape < DOUBLE_ESCAPE_MS) {
                  lastEscape = 0;
                  event.preventDefault();
                  event.stopPropagation();
                  latest.current.onLeave?.();
                  return false;
                }
                lastEscape = now;
                return true;
              }
              if (!['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) lastEscape = 0;
              if (
                event.ctrlKey &&
                event.shiftKey &&
                !event.altKey &&
                !event.metaKey &&
                event.code === 'KeyM'
              ) {
                event.preventDefault();
                event.stopPropagation();
                latest.current.onLeave?.();
                return false;
              }
            } else {
              // Nothing can be typed here, so keys that would trap focus go back to the page.
              if (plain && (event.code === 'Tab' || event.code === 'Escape')) return false;
              if (event.shiftKey && !event.ctrlKey && !event.altKey && event.code === 'Tab')
                return false;
            }
            if (event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey) {
              if (event.code === 'KeyC') {
                event.preventDefault();
                event.stopPropagation();
                const text = terminal.getSelection();
                latest.current.onCopySelection(text);
                return false;
              }
              // Search, focus and fullscreen chords belong to the viewer / the shell: let them bubble.
              if (['KeyS', 'KeyF', 'Enter', 'NumpadEnter', 'KeyM'].includes(event.code))
                return false;
            }
            if (event.metaKey && !event.ctrlKey && !event.altKey && event.code === 'KeyC') {
              if (terminal.hasSelection()) {
                latest.current.onCopySelection(terminal.getSelection());
                return false;
              }
            }
            return true;
          });

          let resizeTimer: number | undefined;
          const refit = () => {
            // A hidden host (Focus, maximised panel, inactive tab) measures 0x0: keep the size.
            if (!isFittable(host.clientWidth, host.clientHeight)) return;
            try {
              fit.fit();
            } catch {
              // Not laid out yet: the observer fits it again.
              return;
            }
            if (terminal.cols > 0 && terminal.rows > 0) {
              latest.current.onResize?.(terminal.cols, terminal.rows);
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
            pasteTarget?.removeEventListener('paste', onPaste, true);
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
        memory.current = null;
      };
      // Mounted once; later changes reach xterm through the effects below.
    }, []);

    // Reduced motion needs no cursor animation: the cursor is hidden anyway. Theme follows the app.
    useEffect(() => {
      if (!term) return;
      term.options.theme = { ...terminalTheme(mode) };
    }, [term, mode, reducedMotion]);

    // Keys only reach the program while typing is allowed; a PTY keeps its own cursor visible.
    const typing = props.tty === true && props.allowInput === true;
    useEffect(() => {
      if (!term) return;
      term.options.disableStdin = !typing;
      term.options.cursorBlink = typing && !reducedMotion;
      term.options.cursorInactiveStyle = props.tty === true ? 'outline' : 'none';
    }, [term, typing, reducedMotion, props.tty]);

    // --- feed the terminal -------------------------------------------------------------------
    const sync = useCallback(() => {
      const terminal = term;
      if (!terminal) return;
      const current = latest.current;
      const plan = current.filtering
        ? planFiltered(memory.current, current.visible, {
            tintStderr: current.tintStderr,
            signature: current.signature,
          })
        : planLive(memory.current, current.output, {
            tintStderr: current.tintStderr,
            clearedAt: current.clearedAt,
          });
      if (plan.action === 'noop') return;
      memory.current = {
        key: plan.key,
        lastSeq: plan.lastSeq,
        ...(current.filtering ? { source: current.visible } : {}),
      };
      const rebuild = plan.action === 'rebuild';
      const rebuildGeneration = rebuild ? ++generation.current : generation.current;
      const slices = sliceForWrite(plan.text);
      queue.current = queue.current.then(async () => {
        if (rebuild && rebuildGeneration !== generation.current) return;
        busy.current += 1;
        try {
          const buffer = terminal.buffer.active;
          const viewportY = buffer.viewportY;
          if (rebuild) {
            terminal.reset();
            if (latest.current.tty !== true) terminal.write(HIDE_CURSOR);
          }
          await writeAll(terminal, slices);
          if (latest.current.following || rebuild) terminal.scrollToBottom();
          else terminal.scrollToLine(viewportY);
        } finally {
          busy.current -= 1;
        }
      });
    }, [term]);

    useEffect(() => {
      if (!props.filtering) {
        sync();
        return undefined;
      }
      // Typing in the filter must not rebuild a large terminal on every key.
      const timer = window.setTimeout(sync, FILTERED_DEBOUNCE_MS);
      return () => window.clearTimeout(timer);
    }, [
      sync,
      props.output,
      props.visible,
      props.filtering,
      props.signature,
      props.clearedAt,
      props.tintStderr,
    ]);

    // Following again jumps to the end (the user pressed the button or scrolled down).
    useEffect(() => {
      if (term && props.following) term.scrollToBottom();
    }, [term, props.following]);

    useImperativeHandle(
      ref,
      () => ({
        findNext: (text, options, incremental = false) => {
          const addon = searchRef.current;
          if (!addon || text === '') return false;
          return addon.findNext(text.normalize('NFC'), {
            ...options,
            incremental,
            decorations: terminalSearchColors(modeRef.current),
          });
        },
        findPrevious: (text, options) => {
          const addon = searchRef.current;
          if (!addon || text === '') return false;
          return addon.findPrevious(text.normalize('NFC'), {
            ...options,
            decorations: terminalSearchColors(modeRef.current),
          });
        },
        clearSearch: () => {
          searchRef.current?.clearDecorations();
          latest.current.onSearchResults(null);
        },
        hasSelection: () => term?.hasSelection() ?? false,
        getSelection: () => term?.getSelection() ?? '',
        bufferText: () => (term ? bufferToText(term) : ''),
        scrollToBottom: () => term?.scrollToBottom(),
        focus: () => term?.focus(),
        paste: (text) => term?.paste(text),
      }),
      [term],
    );

    const background = terminalTheme(mode).background;
    return (
      <div
        className="dwp-output-terminal"
        role="group"
        aria-label={props.label}
        style={{ background }}
      >
        <span id={hintId} className="dwp-visually-hidden">
          {props.hint ?? t('exec.out.terminal.hint')}
        </span>
        {loadFailed ? (
          <Alert type="error" showIcon role="alert" title={t('exec.out.terminal.loadFailed')} />
        ) : (
          <div ref={hostRef} className="dwp-output-terminal-host" />
        )}
      </div>
    );
  },
);
