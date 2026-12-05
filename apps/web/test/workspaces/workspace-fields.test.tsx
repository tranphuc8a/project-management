import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceDto, WorkspaceStatusDto } from '@dwp/contracts';
import {
  ListView,
  ThemeProvider,
  useListColumns,
  type ListSize,
  type ViewMode,
} from '../../src/design-system';
import { useWorkspaceFields } from '../../src/screens/workspaces/workspace-fields';
import {
  matchesWorkspaceQuery,
  sortWorkspaces,
} from '../../src/screens/workspaces/workspace-list-model';
import { cleanup, mount } from '../design-system/render-helpers';

const workspace: WorkspaceDto = {
  id: 'ws-fullstack-1',
  name: 'fullstack',
  description: 'API + web + db',
  sharedEnvProfileId: 'env-shared',
  maxConcurrency: null,
  failurePolicy: 'continue',
  graphRevision: 0,
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_500_000,
};
const status: WorkspaceStatusDto = {
  workspaceId: workspace.id,
  activeRunId: null,
  members: [],
};

function Harness({ size, mode }: { size: ListSize; mode: ViewMode }) {
  const fields = useWorkspaceFields({
    statusOf: () => ({ data: status, failed: false }),
    onEdit: () => undefined,
    onDelete: () => undefined,
  });
  const columns = useListColumns('ws-test', fields, size);
  return (
    <ListView
      items={[workspace]}
      getKey={(item) => item.id}
      mode={mode}
      size={size}
      label="ws"
      fields={columns}
    />
  );
}

// Mounting four densities of a table is slow on a loaded machine.
vi.setConfig({ testTimeout: 30_000 });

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

const fieldIds = (scope: ParentNode) =>
  [...scope.querySelectorAll('[data-field]')].map((node) => node.getAttribute('data-field'));

describe('Workspaces registry: density decides the information (C2)', () => {
  const expected: Record<ListSize, string[]> = {
    small: ['name', 'state', 'actions'],
    normal: ['name', 'state', 'members', 'actions'],
    large: ['name', 'state', 'members', 'description', 'updatedAt', 'actions'],
    huge: ['name', 'state', 'members', 'description', 'updatedAt', 'sharedEnv', 'id', 'actions'],
  };
  it.each(['grid', 'list'] as const)('%s: only the fields of the tier are in the DOM', (mode) => {
    for (const size of ['small', 'normal', 'large', 'huge'] as const) {
      const { container, unmount } = mount(
        <ThemeProvider>
          <Harness size={size} mode={mode} />
        </ThemeProvider>,
      );
      const item = container.querySelector('li') as HTMLElement;
      expect(fieldIds(item).slice().sort()).toEqual(expected[size].slice().sort());
      unmount();
    }
  });

  it('small shows at most four fields and keeps the three required actions reachable', () => {
    const { container } = mount(
      <ThemeProvider>
        <Harness size="small" mode="list" />
      </ThemeProvider>,
    );
    const item = container.querySelector('li') as HTMLElement;
    expect(fieldIds(item).length).toBeLessThanOrEqual(4);
    const names = [...item.querySelectorAll('.dwp-ws-actions button')].map((b) =>
      b.getAttribute('aria-label'),
    );
    expect(names).toEqual([
      'Mở workspace fullstack',
      'Sửa workspace fullstack',
      'Xóa workspace fullstack',
    ]);
  });

  it('the description is one line at large and three at huge', () => {
    for (const [size, lines] of [
      ['large', undefined],
      ['huge', '3'],
    ] as const) {
      const { container, unmount } = mount(
        <ThemeProvider>
          <Harness size={size} mode="list" />
        </ThemeProvider>,
      );
      const text = container.querySelector('.dwp-ws-description') as HTMLElement;
      expect(text.dataset.lines).toBe(lines);
      unmount();
    }
  });

  it('a table shows the columns of the tier and the required ones cannot be missing', () => {
    const { container } = mount(
      <ThemeProvider>
        <Harness size="normal" mode="detail" />
      </ThemeProvider>,
    );
    const headers = [...container.querySelectorAll('thead th')].map((th) => th.textContent?.trim());
    expect(headers).toEqual(['Workspace', 'Trạng thái', 'Member', 'Thao tác']);
  });
});

describe('workspace list model', () => {
  const items: WorkspaceDto[] = [
    { ...workspace, id: 'a', name: 'beta', updatedAt: 10 },
    { ...workspace, id: 'b', name: 'alpha', description: 'staging', updatedAt: 30 },
    { ...workspace, id: 'c', name: 'gamma', updatedAt: 20 },
  ];
  it('searches name and description, every word must match', () => {
    expect(matchesWorkspaceQuery(items[1]!, 'alp stag')).toBe(true);
    expect(matchesWorkspaceQuery(items[0]!, 'alp')).toBe(false);
    expect(matchesWorkspaceQuery(items[0]!, '   ')).toBe(true);
  });
  it('keeps the server order without a key and sorts stably with one', () => {
    expect(sortWorkspaces(items, null, 'asc').map((i) => i.id)).toEqual(['a', 'b', 'c']);
    expect(sortWorkspaces(items, 'name', 'asc').map((i) => i.name)).toEqual([
      'alpha',
      'beta',
      'gamma',
    ]);
    expect(sortWorkspaces(items, 'updatedAt', 'desc').map((i) => i.id)).toEqual(['b', 'c', 'a']);
  });
});
