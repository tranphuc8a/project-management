import { describe, expect, it } from 'vitest';
import type { ExecutionDto } from '@dwp/contracts';
import {
  ListView,
  ThemeProvider,
  useListColumns,
  type ListSize,
  type ViewMode,
} from '../../src/design-system';
import { useExecutionFields } from '../../src/screens/executions/execution-fields';
import { matchesExecutionQuery, shortId } from '../../src/screens/executions/execution-list-model';
import { mount } from '../design-system/render-helpers';
import { fieldIds, fieldUnion, setUpRegistryTests } from '../support-lr4d';

setUpRegistryTests();

const base: ExecutionDto = {
  id: 'exec-12345678-abcd',
  projectId: 'p1',
  actionId: 'a1',
  actionName: 'Build',
  rerunOf: 'exec-00000000-zzzz',
  state: 'failed',
  attempt: 2,
  maxAttempts: 3,
  exitCode: 1,
  signal: 'SIGTERM',
  timeoutMs: 60_000,
  command: { executable: 'npm', args: ['run', 'build'], cwd: '/work', useShell: false },
  queuedAt: 1_700_000_000_000,
  startedAt: 1_700_000_001_000,
  endedAt: 1_700_000_009_000,
  durationMs: 8000,
};
const running: ExecutionDto = {
  ...base,
  id: 'exec-run',
  state: 'running',
  exitCode: null,
  signal: null,
  timeoutMs: null,
  rerunOf: null,
  endedAt: null,
  durationMs: null,
};

function Harness({ size, mode, cancel }: { size: ListSize; mode: ViewMode; cancel?: boolean }) {
  const fields = useExecutionFields({
    projectName: () => 'alpha',
    ...(cancel ? { onCancel: () => undefined } : {}),
  });
  const columns = useListColumns('exec-test', fields, size);
  return (
    <ListView
      items={[base, running]}
      getKey={(item) => item.id}
      mode={mode}
      size={size}
      label="executions"
      fields={columns}
    />
  );
}

describe('Executions registry: density decides the information (C2)', () => {
  const expected: Record<ListSize, string[]> = {
    small: ['action', 'state', 'when'],
    normal: ['action', 'state', 'when', 'project', 'duration'],
    large: ['action', 'state', 'when', 'project', 'duration', 'attempt', 'exit', 'command'],
    huge: [
      'action',
      'state',
      'when',
      'project',
      'duration',
      'attempt',
      'exit',
      'command',
      'times',
      'signal',
      'links',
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

  it('small shows at most four fields per item, cancel included', () => {
    const { container } = mount(
      <ThemeProvider>
        <Harness size="small" mode="list" cancel />
      </ThemeProvider>,
    );
    const item = container.querySelectorAll('li')[1] as HTMLElement;
    expect(fieldIds(item).length).toBeLessThanOrEqual(4);
    expect(fieldIds(item)).toContain('actions');
  });

  it('cancel is an icon at small and a labelled button above, with the same accessible name', () => {
    for (const [size, label] of [
      ['small', ''],
      ['normal', 'Hủy'],
    ] as const) {
      const { container, unmount } = mount(
        <ThemeProvider>
          <Harness size={size} mode="list" cancel />
        </ThemeProvider>,
      );
      const button = container.querySelector('button[aria-label="Hủy Build"]') as HTMLElement;
      expect(button.textContent?.trim()).toBe(label);
      unmount();
    }
  });

  it('the history has no cancel column; the queue registry has it', () => {
    const history = mount(
      <ThemeProvider>
        <Harness size="normal" mode="detail" />
      </ThemeProvider>,
    );
    const headers = (root: HTMLElement) =>
      [...root.querySelectorAll('thead th')].map((th) => th.textContent?.trim());
    expect(headers(history.container)).toEqual([
      'Action',
      'Trạng thái',
      'Project',
      'Thời điểm',
      'Thời lượng',
    ]);
    history.unmount();
    const queue = mount(
      <ThemeProvider>
        <Harness size="normal" mode="detail" cancel />
      </ThemeProvider>,
    );
    expect(headers(queue.container).at(-1)).toBe('Thao tác');
  });

  it('the command is one line at large and two at huge', () => {
    for (const [size, lines] of [
      ['large', '1'],
      ['huge', '2'],
    ] as const) {
      const { container, unmount } = mount(
        <ThemeProvider>
          <Harness size={size} mode="list" />
        </ThemeProvider>,
      );
      const command = container.querySelector('.dwp-exec-cmd') as HTMLElement;
      expect(command.style.getPropertyValue('--dwp-exec-lines')).toBe(lines);
      unmount();
    }
  });
});

describe('execution list model', () => {
  const name = () => 'alpha-web';
  it('searches action, project, command and id; every word must match', () => {
    expect(matchesExecutionQuery(base, 'build alpha', name)).toBe(true);
    expect(matchesExecutionQuery(base, 'npm run', name)).toBe(true);
    expect(matchesExecutionQuery(base, 'exec-1234', name)).toBe(true);
    expect(matchesExecutionQuery(base, 'build zzz', name)).toBe(false);
    expect(matchesExecutionQuery(base, '   ', name)).toBe(true);
  });
  it('short ids keep the first eight characters', () => {
    expect(shortId('abcdefghijkl')).toBe('abcdefgh');
  });
});
