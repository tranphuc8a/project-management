import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { WorkflowDto, WorkflowRunDto } from '@dwp/contracts';
import {
  ListView,
  ThemeProvider,
  useListColumns,
  type ListSize,
  type ViewMode,
} from '../../src/design-system';
import { useRunFields, useWorkflowFields } from '../../src/screens/workflows/workflow-fields';
import { matchesWorkflowQuery, shortId } from '../../src/screens/workflows/workflow-list-model';
import { cleanup, mount } from '../design-system/render-helpers';

const workflow: WorkflowDto = {
  id: 'wf-1234567890',
  name: 'ci',
  description: 'Build then test',
  projectId: 'p-api',
  isTemplate: true,
  definition: { nodes: [{ id: 'a', type: 'action', actionId: 'x' }], edges: [] },
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_500_000,
};
const run: WorkflowRunDto = {
  id: 'wfrun-1234567890',
  workflowId: 'wf-1',
  workflowName: 'ci',
  projectId: null,
  trigger: 'manual',
  state: 'failed',
  error: 'boom',
  queuedAt: 1_700_000_000_000,
  startedAt: 1_700_000_000_500,
  endedAt: 1_700_000_002_000,
};

function Workflows({ size, mode }: { size: ListSize; mode: ViewMode }) {
  const fields = useWorkflowFields({
    projectLabel: () => 'api',
    onRun: () => undefined,
    onDelete: () => undefined,
    runningId: null,
  });
  const columns = useListColumns('wf-test', fields, size);
  return (
    <ListView
      items={[workflow]}
      getKey={(w) => w.id}
      mode={mode}
      size={size}
      label="wf"
      fields={columns}
    />
  );
}

function Runs({ size, mode }: { size: ListSize; mode: ViewMode }) {
  const fields = useRunFields();
  const columns = useListColumns('run-test', fields, size);
  return (
    <ThemeProvider>
      <ListView
        items={[run]}
        getKey={(r) => r.id}
        mode={mode}
        size={size}
        label="runs"
        fields={columns}
      />
    </ThemeProvider>
  );
}

const fieldIds = (scope: ParentNode) =>
  [...scope.querySelectorAll('[data-field]')].map((node) => node.getAttribute('data-field'));
const headers = (container: HTMLElement) =>
  [...container.querySelectorAll('thead th')].map((th) => th.textContent?.trim());

const computedStyle = window.getComputedStyle.bind(window);
beforeEach(() => {
  window.getComputedStyle = ((element: Element) =>
    computedStyle(element)) as typeof window.getComputedStyle;
  window.localStorage.clear();
  window.matchMedia ??= ((media: string) => ({
    matches: false,
    media,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    onchange: null,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  window.getComputedStyle = computedStyle;
});

describe('workflow registry: the density decides which fields are shown', () => {
  const expected: Record<ListSize, string[]> = {
    small: ['name', 'actions'],
    normal: ['name', 'nodes', 'project', 'actions'],
    large: ['name', 'nodes', 'project', 'description', 'updatedAt', 'actions'],
    huge: ['name', 'nodes', 'project', 'description', 'updatedAt', 'ids', 'actions'],
  };
  it.each(['grid', 'list'] as const)('%s: only the fields of the tier are in the DOM', (mode) => {
    for (const size of ['small', 'normal', 'large', 'huge'] as const) {
      const { container, unmount } = mount(<Workflows size={size} mode={mode} />);
      const item = container.querySelector('li') as HTMLElement;
      expect(fieldIds(item).slice().sort(), size).toEqual(expected[size].slice().sort());
      unmount();
    }
  });

  it('small shows at most four fields and the run button without its label', () => {
    const { container } = mount(<Workflows size="small" mode="list" />);
    expect(fieldIds(container.querySelector('li') as HTMLElement).length).toBeLessThanOrEqual(4);
    const runButton = container.querySelector('button[aria-label="Chạy workflow ci"]');
    expect(runButton?.textContent?.trim()).toBe('');
  });

  it('normal gives the run button its label and an accessible name that contains it', () => {
    const { container } = mount(<Workflows size="normal" mode="list" />);
    const runButton = container.querySelector('button[aria-label="Chạy workflow ci"]');
    expect(runButton?.textContent?.trim()).toBe('Chạy');
  });

  it('the table lists the columns of the tier; required ones are always there', () => {
    const small = mount(<Workflows size="small" mode="detail" />);
    expect(headers(small.container)).toEqual(['Workflow', 'Thao tác']);
    small.unmount();
    const normal = mount(<Workflows size="normal" mode="detail" />);
    expect(headers(normal.container)).toEqual(['Workflow', 'Node', 'Project', 'Thao tác']);
  });

  it('a table cell shows the bare value (the header names it)', () => {
    const { container } = mount(<Workflows size="normal" mode="detail" />);
    expect(container.querySelector('[data-field="nodes"]')?.textContent).toBe('1');
    expect(container.querySelector('[data-field="project"]')?.textContent).toBe('api');
    const card = mount(<Workflows size="normal" mode="list" />);
    expect(card.container.querySelector('[data-field="nodes"]')?.textContent).toBe('1 node');
  });
});

describe('run registry', () => {
  const expected: Record<ListSize, string[]> = {
    small: ['workflow', 'state', 'queuedAt'],
    normal: ['workflow', 'state', 'queuedAt', 'duration', 'trigger'],
    large: ['workflow', 'state', 'queuedAt', 'duration', 'trigger', 'error'],
    huge: ['workflow', 'state', 'queuedAt', 'duration', 'trigger', 'error', 'times', 'ids'],
  };
  it('shows more of a run as the density grows', () => {
    for (const size of ['small', 'normal', 'large', 'huge'] as const) {
      const { container, unmount } = mount(<Runs size={size} mode="list" />);
      const item = container.querySelector('li') as HTMLElement;
      expect(fieldIds(item).slice().sort(), size).toEqual(expected[size].slice().sort());
      unmount();
    }
  });

  it('a run without an error has no error field outside the table', () => {
    function NoError() {
      const fields = useRunFields();
      const columns = useListColumns('run-test2', fields, 'large');
      return (
        <ThemeProvider>
          <ListView
            items={[{ ...run, error: null }]}
            getKey={(r) => r.id}
            mode="list"
            size="large"
            label="runs"
            fields={columns}
          />
        </ThemeProvider>
      );
    }
    const { container } = mount(<NoError />);
    expect(fieldIds(container.querySelector('li') as HTMLElement)).not.toContain('error');
  });
});

describe('workflow list model', () => {
  it('search matches every word in the name or the description', () => {
    expect(matchesWorkflowQuery(workflow, '')).toBe(true);
    expect(matchesWorkflowQuery(workflow, 'CI build')).toBe(true);
    expect(matchesWorkflowQuery(workflow, 'ci deploy')).toBe(false);
  });
  it('shortId keeps the first 8 characters', () => {
    expect(shortId('wf-1234567890')).toBe('wf-12345');
  });
});
