import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { OutputEntryDto } from '@dwp/contracts';
import { ThemeProvider } from '../../src/design-system';
import { OutputViewer } from '../../src/screens/executions/OutputViewer';
import type { OutputState } from '../../src/screens/executions/output-model';
import { OUTPUT_PREFS_KEY } from '../../src/screens/executions/output-prefs';
import { cleanup, mount } from '../design-system/render-helpers';
import { setUpRegistryTests } from '../support-lr4d';

setUpRegistryTests();

// A stand-in for xterm: it records what the viewer writes, so the wiring (what is written, when it is
// rebuilt, which options are passed) is tested without a browser. The real xterm runs in the e2e.
const fake = vi.hoisted(() => {
  type Options = Record<string, unknown>;
  const instances: Array<{
    screen: string;
    resets: number;
    options: Options;
    textarea: HTMLTextAreaElement;
    emit: (data: string) => void;
    pasted: string[];
    focused: number;
  }> = [];
  class FakeTerminal {
    static strings: Record<string, string> = {};
    options: Options;
    buffer = { active: { viewportY: 0, baseY: 0, length: 0, getLine: () => undefined } };
    textarea = document.createElement('textarea');
    rows = 10;
    cols = 80;
    screen = '';
    resets = 0;
    pasted: string[] = [];
    focused = 0;
    private dataHandlers: Array<(data: string) => void> = [];
    constructor(options: Options) {
      this.options = options;
      instances.push(this);
    }
    loadAddon() {}
    open() {}
    write(data: string, callback?: () => void) {
      // The cursor-hide sequence is not output.
      this.screen += data.replace('\u001b[?25l', '');
      callback?.();
    }
    reset() {
      this.screen = '';
      this.resets += 1;
    }
    onData(handler: (data: string) => void) {
      this.dataHandlers.push(handler);
      return { dispose() {} };
    }
    /** What xterm does for a key: nothing while stdin is disabled, otherwise `onData`. */
    emit(data: string) {
      if (this.options.disableStdin === true) return;
      for (const handler of this.dataHandlers) handler(data);
    }
    paste(text: string) {
      this.pasted.push(text);
    }
    onScroll() {
      return { dispose() {} };
    }
    onSelectionChange() {
      return { dispose() {} };
    }
    registerLinkProvider() {
      return { dispose() {} };
    }
    attachCustomKeyEventHandler() {}
    scrollToBottom() {}
    scrollToLine() {}
    hasSelection() {
      return false;
    }
    getSelection() {
      return '';
    }
    focus() {
      this.focused += 1;
    }
    dispose() {}
  }
  class FakeFit {
    fit() {}
  }
  class FakeSearch {
    onDidChangeResults() {
      return { dispose() {} };
    }
    findNext() {
      return true;
    }
    findPrevious() {
      return true;
    }
    clearDecorations() {}
  }
  return { instances, FakeTerminal, FakeFit, FakeSearch };
});

// The shared realtime client: a connected socket that records what the viewer sends.
const rt = vi.hoisted(() => {
  const sent: Array<Record<string, unknown>> = [];
  return {
    sent,
    client: {
      getStatus: () => 'connected' as const,
      onStatus: () => () => undefined,
      send: (message: Record<string, unknown>) => {
        sent.push(message);
        return true;
      },
      subscribe: () => () => undefined,
    },
  };
});
vi.mock('../../src/api/realtime', async (original) => ({
  ...(await original<typeof import('../../src/api/realtime')>()),
  getRealtimeClient: () => rt.client,
}));

vi.mock('@xterm/xterm', () => ({ Terminal: fake.FakeTerminal }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: fake.FakeFit }));
vi.mock('@xterm/addon-search', () => ({ SearchAddon: fake.FakeSearch }));
vi.mock('@xterm/xterm/css/xterm.css', () => ({}));

const at = '2026-12-05T00:00:00.000Z';
const entry = (seq: number, stream: 'stdout' | 'stderr', text: string): OutputEntryDto => ({
  seq,
  at,
  stream,
  text,
});
const state = (entries: OutputEntryDto[]): OutputState => ({
  entries,
  lastSeq: entries.at(-1)?.seq ?? 0,
  evicted: 0,
  truncated: false,
});

const wrap = (output: OutputState, extra: Record<string, unknown> = {}) => (
  <QueryClientProvider client={new QueryClient()}>
    <ThemeProvider>
      <OutputViewer output={output} live={false} executionId="e1" {...extra} />
    </ThemeProvider>
  </QueryClientProvider>
);

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  fake.instances.length = 0;
  rt.sent.length = 0;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('OutputViewer: Text view', () => {
  const output = state([
    entry(1, 'stdout', 'Local: http://localhost:5173/\n'),
    entry(2, 'stdout', 'Network: http://192.168.1.20:5173/\n'),
    entry(3, 'stdout', 'bad javascript:alert(1) and http://user:pw@localhost:9/\n'),
    entry(4, 'stdout', '\u001b[32mgreen\u001b[0m text\n'),
  ]);

  it('renders lines without escapes and links only what passes the safe-link policy', () => {
    const { container } = mount(wrap(output));
    const rows = [...container.querySelectorAll('.dwp-output-line')];
    expect(rows).toHaveLength(4);
    expect(rows[3]?.textContent).toContain('green text');
    expect(rows[3]?.textContent).not.toContain('[32m');

    const loopback = rows[0]!.querySelector('a');
    expect(loopback?.getAttribute('href')).toBe('http://localhost:5173/');
    expect(loopback?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(loopback?.getAttribute('target')).toBe('_blank');

    const external = rows[1]!.querySelector('a');
    expect(external?.hasAttribute('href')).toBe(false);
    expect(external?.getAttribute('role')).toBe('link');
    expect(external?.getAttribute('data-dwp-link')).toBe('http://192.168.1.20:5173/');

    expect(rows[2]!.querySelector('a')).toBeNull();
  });

  it('starts in Text mode and offers the switch', () => {
    const { container } = mount(wrap(output));
    const group = container.querySelector('[role="group"][aria-label="Chế độ hiển thị output"]');
    expect(group).not.toBeNull();
    expect((group?.querySelector('input[value="text"]') as HTMLInputElement).checked).toBe(true);
    expect(container.querySelector('.dwp-output-terminal')).toBeNull();
    expect(fake.instances).toHaveLength(0);
  });

  it('the Terminal option is disabled while a line is focused from a link', () => {
    const { container } = mount(wrap(output, { focusSeq: 2 }));
    expect((container.querySelector('input[value="terminal"]') as HTMLInputElement).disabled).toBe(
      true,
    );
    expect(container.querySelector('.dwp-output-terminal')).toBeNull();
  });
});

describe('OutputViewer: Terminal view', () => {
  const saved = () => localStorage.setItem(OUTPUT_PREFS_KEY, '{"mode":"terminal"}');
  const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 30))));

  it('writes the log into xterm, appends only new chunks, and keeps links on the safe path', async () => {
    saved();
    const first = state([entry(1, 'stdout', 'one\n'), entry(2, 'stderr', 'two\n')]);
    const view = mount(wrap(first));
    await flush();
    expect(fake.instances).toHaveLength(1);
    const term = fake.instances[0]!;
    expect(term.screen).toBe('one\n\u001b[91mtwo\n\u001b[39m');
    expect(term.options.disableStdin).toBe(true);
    expect(term.options.convertEol).toBe(true);
    const linkHandler = term.options.linkHandler as { allowNonHttpProtocols: boolean };
    expect(linkHandler.allowNonHttpProtocols).toBe(false);
    expect(view.container.querySelector('.dwp-output-log')).toBeNull();
    expect(view.container.querySelector('.dwp-output-terminal')).not.toBeNull();

    const resetsBefore = term.resets;
    const grown = state([...first.entries, entry(3, 'stdout', 'three\n')]);
    act(() => view.root.render(wrap(grown)));
    await flush();
    expect(term.resets).toBe(resetsBefore);
    expect(term.screen.endsWith('three\n')).toBe(true);
    expect(term.screen.match(/one/g)).toHaveLength(1);
  });

  it('rebuilds the screen from the matching lines when a filter is typed', async () => {
    saved();
    const output = state([
      entry(1, 'stdout', 'alpha\n'),
      entry(2, 'stdout', 'beta\n'),
      entry(3, 'stdout', 'alphabet soup\n'),
    ]);
    const view = mount(wrap(output));
    await flush();
    const term = fake.instances[0]!;
    const filterToggle = view.container.querySelector<HTMLElement>(
      'button[aria-label="Lọc output"]',
    )!;
    act(() => filterToggle.click());
    const input = view.container.querySelector<HTMLInputElement>(
      'input[aria-label="Lọc theo nội dung dòng"]',
    )!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      setter.call(input, 'alpha');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => void (await new Promise((r) => setTimeout(r, 300))));
    expect(term.resets).toBeGreaterThan(0);
    expect(term.screen).toBe('alpha\r\nalphabet soup\r\n');
    expect(view.container.textContent).toContain('Terminal đang hiển thị phần đã lọc');
  });
});

describe('OutputViewer: interactive (Run in Terminal) execution', () => {
  const saved = (mode: 'terminal' | 'text') =>
    localStorage.setItem(OUTPUT_PREFS_KEY, JSON.stringify({ mode }));
  const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 30))));
  const output = state([entry(1, 'stdout', '$ ')]);
  const running = { tty: true, state: 'running', signal: null } as const;
  const toggle = (container: HTMLElement) =>
    container.querySelector<HTMLButtonElement>('button[role="switch"]')!;
  const keyButton = (container: HTMLElement, label: string) =>
    container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;

  it('Text mode of a tty run has no channel filter and explains the merged output', () => {
    saved('text');
    const { container } = mount(
      wrap(output, { interactive: { tty: true, state: 'succeeded', signal: null } }),
    );
    expect(container.querySelector('[aria-label="Lọc theo kênh output"]')).toBeNull();
    expect(container.textContent).toContain('chỉ stdout');
    expect(container.textContent).toContain('Execution đã kết thúc nên không còn nhận phím');
  });

  it('a pipe execution keeps the channel filter and gets no key bar, only a note in Terminal mode', async () => {
    saved('terminal');
    const { container } = mount(
      wrap(output, { interactive: { tty: false, state: 'running', signal: null } }),
    );
    await flush();
    expect(container.querySelector('[aria-label="Lọc theo kênh output"]')).not.toBeNull();
    expect(toggle(container)).toBeNull();
    expect(container.textContent).toContain('chạy bằng pipe nên không tương tác được');
  });

  it('input is off by default: keys are not sent and the key bar is disabled', async () => {
    saved('terminal');
    const { container } = mount(wrap(output, { interactive: running }));
    await flush();
    const term = fake.instances[0]!;
    expect(term.options.convertEol).toBe(false);
    expect(term.options.disableStdin).toBe(true);
    expect(toggle(container).getAttribute('aria-checked')).toBe('false');
    expect(keyButton(container, 'Gửi Ctrl+C (ngắt chương trình)').disabled).toBe(true);
    term.emit('ls\r');
    expect(rt.sent).toEqual([]);
  });

  it('"Cho phép nhập" turns typing on; keys and the key bar reach execution_input, then it turns off', async () => {
    saved('terminal');
    const { container } = mount(wrap(output, { interactive: running }));
    await flush();
    const term = fake.instances[0]!;
    act(() => toggle(container).click());
    await flush();
    expect(toggle(container).getAttribute('aria-checked')).toBe('true');
    expect(term.options.disableStdin).toBe(false);

    term.emit('ls');
    act(() => keyButton(container, 'Gửi Ctrl+C (ngắt chương trình)').click());
    act(() => keyButton(container, 'Gửi phím mũi tên lên').click());
    expect(rt.sent).toEqual([
      { type: 'execution_input', topic: 'execution:e1', data: 'ls' },
      { type: 'execution_input', topic: 'execution:e1', data: '\u0003' },
      { type: 'execution_input', topic: 'execution:e1', data: '\u001b[A' },
    ]);

    act(() => toggle(container).click());
    await flush();
    expect(term.options.disableStdin).toBe(true);
    term.emit('x');
    expect(rt.sent).toHaveLength(3);
  });

  it('a multi-line paste asks first; one line goes straight through', async () => {
    saved('terminal');
    const { container } = mount(wrap(output, { interactive: running }));
    await flush();
    const term = fake.instances[0]!;
    act(() => toggle(container).click());
    await flush();

    const paste = (text: string) => {
      const event = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'clipboardData', { value: { getData: () => text } });
      act(() => void term.textarea.dispatchEvent(event));
      return event;
    };
    // The viewer's listener is attached to the terminal's own textarea by xterm's `open`; the fake does
    // not attach it to the page, so only the capture handler registered on it can run.
    expect(paste('single line').defaultPrevented).toBe(false);

    const held = paste('echo a\necho b');
    expect(held.defaultPrevented).toBe(true);
    await flush();
    expect(document.body.textContent).toContain('Dán nhiều dòng vào terminal?');
    expect(rt.sent).toEqual([]);
    const ok = [...document.querySelectorAll<HTMLButtonElement>('.ant-modal button')].find((b) =>
      b.textContent?.includes('Dán và gửi'),
    )!;
    act(() => ok.click());
    await flush();
    expect(rt.sent).toEqual([
      { type: 'execution_input', topic: 'execution:e1', data: 'echo a\necho b' },
    ]);
  });

  it('typing is turned off when the run ends', async () => {
    saved('terminal');
    const view = mount(wrap(output, { interactive: running }));
    await flush();
    act(() => toggle(view.container).click());
    await flush();
    expect(toggle(view.container).getAttribute('aria-checked')).toBe('true');
    act(() =>
      view.root.render(
        wrap(output, { interactive: { tty: true, state: 'succeeded', signal: null } }),
      ),
    );
    await flush();
    expect(toggle(view.container)).toBeNull();
    expect(fake.instances[0]!.options.disableStdin).toBe(true);
  });
});
