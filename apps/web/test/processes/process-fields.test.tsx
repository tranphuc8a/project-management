import { describe, expect, it } from 'vitest';
import type { ProcessDto } from '@dwp/contracts';
import {
  ListView,
  ThemeProvider,
  useListColumns,
  type ListSize,
  type ViewMode,
} from '../../src/design-system';
import { useProcessFields } from '../../src/screens/processes/process-fields';
import { mount } from '../design-system/render-helpers';
import { fieldIds, fieldUnion, setUpRegistryTests } from '../support-lr4d';

setUpRegistryTests();

const managed: ProcessDto = {
  pid: 4100,
  ppid: 1,
  startTicks: 410_000,
  startedAt: 1_700_000_000_000,
  name: 'npm',
  command: 'npm',
  args: ['run', 'dev'],
  user: 'dev',
  status: 'managed',
  managed: true,
  executionId: 'exec-1',
  projectId: 'p1',
  actionId: 'a1',
  rootPid: 4100,
  depth: 1,
  kernelState: 'S',
  cpuTimeMs: 5000,
  rssBytes: 20_000_000,
  threads: 4,
  lostReason: null,
  protected: false,
};
const lost: ProcessDto = {
  ...managed,
  pid: 4300,
  name: 'old-run',
  status: 'lost',
  managed: false,
  ppid: null,
  kernelState: null,
  cpuTimeMs: null,
  rssBytes: null,
  threads: null,
  executionId: null,
  projectId: null,
  rootPid: null,
  depth: 0,
  lostReason: 'Process không còn tồn tại.',
};
const guarded: ProcessDto = { ...managed, pid: 1, name: 'systemd', protected: true };

function Harness({ size, mode }: { size: ListSize; mode: ViewMode }) {
  const fields = useProcessFields({
    projectName: () => 'alpha',
    onOpen: () => undefined,
    onStop: () => undefined,
  });
  const columns = useListColumns('process-test', fields, size);
  return (
    <ListView
      items={[managed, lost, guarded]}
      getKey={(item) => item.pid}
      mode={mode}
      size={size}
      label="processes"
      fields={columns}
    />
  );
}

describe('Processes registry: density decides the information (C2)', () => {
  const expected: Record<ListSize, string[]> = {
    small: ['process', 'status', 'actions'],
    normal: ['process', 'status', 'rss', 'relation', 'actions'],
    large: [
      'process',
      'status',
      'rss',
      'relation',
      'cpu',
      'user',
      'threads',
      'ppid',
      'startedAt',
      'actions',
    ],
    huge: [
      'process',
      'status',
      'rss',
      'relation',
      'cpu',
      'user',
      'threads',
      'ppid',
      'startedAt',
      'command',
      'kernel',
      'execution',
      'root',
      'lost',
      'actions',
    ],
  };
  it.each(['grid', 'list'] as const)('%s: only the fields of the tier are in the DOM', (mode) => {
    for (const size of ['small', 'normal', 'large', 'huge'] as const) {
      const { container, unmount } = mount(
        <ThemeProvider>
          <Harness size={size} mode={mode} />
        </ThemeProvider>,
      );
      expect(fieldUnion(container).sort(), size).toEqual(expected[size].slice().sort());
      unmount();
    }
  });

  it('small shows at most four fields and keeps stop reachable by name', () => {
    const { container } = mount(
      <ThemeProvider>
        <Harness size="small" mode="list" />
      </ThemeProvider>,
    );
    const item = container.querySelector('li') as HTMLElement;
    expect(fieldIds(item).length).toBeLessThanOrEqual(4);
    const stop = item.querySelector('button[aria-label="Dừng process 4100 npm"]');
    expect(stop).not.toBeNull();
    expect(stop?.textContent?.trim()).toBe('');
  });

  it('a protected or lost process never offers Stop and says why (even at small)', () => {
    for (const size of ['small', 'normal'] as const) {
      const { container, unmount } = mount(
        <ThemeProvider>
          <Harness size={size} mode="list" />
        </ThemeProvider>,
      );
      const items = container.querySelectorAll('li');
      for (const item of [items[1], items[2]] as HTMLElement[]) {
        expect(item.querySelector('button[aria-label^="Dừng process"]')).toBeNull();
        expect(item.textContent).toContain('Không thể dừng');
      }
      unmount();
    }
  });

  it('the command line is a tooltip until huge, then its own field', () => {
    const normal = mount(
      <ThemeProvider>
        <Harness size="large" mode="list" />
      </ThemeProvider>,
    );
    const link = normal.container.querySelector('button[aria-label^="Mở chi tiết process 4100"]');
    // The command line is the popup of the name (TruncatedText `tip`): the name is flagged as having more.
    expect(link?.querySelector('.dwp-trunc')?.getAttribute('data-truncated')).toBe('true');
    expect(normal.container.querySelector('[data-field="command"]')).toBeNull();
    normal.unmount();
    const huge = mount(
      <ThemeProvider>
        <Harness size="huge" mode="list" />
      </ThemeProvider>,
    );
    expect(huge.container.querySelector('[data-field="command"]')?.textContent).toBe('npm run dev');
  });

  it('a table keeps the process tree indentation and required columns', () => {
    const { container } = mount(
      <ThemeProvider>
        <Harness size="normal" mode="detail" />
      </ThemeProvider>,
    );
    const headers = [...container.querySelectorAll('thead th')].map((th) => th.textContent?.trim());
    expect(headers).toEqual(['Process', 'Trạng thái', 'RSS', 'Liên quan', 'Thao tác']);
    const identity = container.querySelector('.dwp-pp-depth') as HTMLElement;
    expect(identity.style.paddingInlineStart).toContain('* 1');
  });
});
