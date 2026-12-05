import { describe, expect, it } from 'vitest';
import type { PortBindingDto, PortListenerDto } from '@dwp/contracts';
import {
  ListView,
  ThemeProvider,
  useListColumns,
  type ListSize,
  type ViewMode,
} from '../../src/design-system';
import { useBindingFields, useListenerFields } from '../../src/screens/ports/port-fields';
import { mount } from '../design-system/render-helpers';
import { fieldIds, fieldUnion, setUpRegistryTests } from '../support-lr4d';

setUpRegistryTests();

const binding: PortBindingDto = {
  id: 'b-12345678',
  projectId: 'p1',
  actionId: 'a1',
  port: 3000,
  label: 'dev server',
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_500_000,
};
const owned: PortListenerDto = {
  port: 3000,
  address: '0.0.0.0',
  family: 'tcp4',
  pid: 5200,
  owner: {
    pid: 5200,
    command: '/usr/bin/node',
    args: ['server.js'],
    startTicks: 1,
    user: 'dev',
    status: 'unmanaged',
    managed: false,
    executionId: 'exec-1234567890',
    projectId: null,
    actionId: 'action-1234567',
  },
  bindings: [binding],
};
const hidden: PortListenerDto = { ...owned, port: 8080, pid: 777, owner: null, bindings: [] };

function ListenersHarness({ size, mode }: { size: ListSize; mode: ViewMode }) {
  const fields = useListenerFields({ projectName: () => 'alpha' });
  const columns = useListColumns('ports-test', fields, size);
  return (
    <ListView
      items={[owned, hidden]}
      getKey={(item) => String(item.port)}
      mode={mode}
      size={size}
      label="ports"
      fields={columns}
    />
  );
}

function BindingsHarness({ size, mode }: { size: ListSize; mode: ViewMode }) {
  const fields = useBindingFields({
    target: () => 'alpha · Run',
    onEdit: () => undefined,
    onDelete: () => undefined,
  });
  const columns = useListColumns('bindings-test', fields, size);
  return (
    <ListView
      items={[binding]}
      getKey={(item) => item.id}
      mode={mode}
      size={size}
      label="bindings"
      fields={columns}
    />
  );
}

describe('Ports registry: density decides the information (C2)', () => {
  const expected: Record<ListSize, string[]> = {
    small: ['port', 'process', 'actions'],
    normal: ['port', 'process', 'address', 'owner', 'bindings', 'actions'],
    large: ['port', 'process', 'address', 'owner', 'bindings', 'user', 'state', 'actions'],
    huge: [
      'port',
      'process',
      'address',
      'owner',
      'bindings',
      'user',
      'state',
      'args',
      'links',
      'actions',
    ],
  };
  it.each(['grid', 'list'] as const)('%s: only the fields of the tier are in the DOM', (mode) => {
    for (const size of ['small', 'normal', 'large', 'huge'] as const) {
      const { container, unmount } = mount(
        <ThemeProvider>
          <ListenersHarness size={size} mode={mode} />
        </ThemeProvider>,
      );
      expect(fieldUnion(container).sort(), size).toEqual(expected[size].slice().sort());
      unmount();
    }
  });

  it('small: the owner is its command name and "view in Processes" is an icon with its name', () => {
    const { container } = mount(
      <ThemeProvider>
        <ListenersHarness size="small" mode="list" />
      </ThemeProvider>,
    );
    const item = container.querySelector('li') as HTMLElement;
    expect(fieldIds(item).length).toBeLessThanOrEqual(4);
    expect(item.querySelector('[data-field="process"]')?.textContent).toBe('node server.js');
    const view = item.querySelector('button[aria-label^="Xem trong Processes"]') as HTMLElement;
    expect(view.getAttribute('aria-label')).toBe('Xem trong Processes (process 5200, cổng 3000)');
    expect(view.textContent?.trim()).toBe('');
  });

  it('the binding names the project at normal and adds its label at large', () => {
    const normal = mount(
      <ThemeProvider>
        <ListenersHarness size="normal" mode="list" />
      </ThemeProvider>,
    );
    expect(normal.container.querySelector('[data-field="bindings"]')?.textContent).toBe(
      'Gán cho: alpha',
    );
    normal.unmount();
    const large = mount(
      <ThemeProvider>
        <ListenersHarness size="large" mode="list" />
      </ThemeProvider>,
    );
    expect(large.container.querySelector('[data-field="bindings"]')?.textContent).toBe(
      'Gán cho: alpha · dev server',
    );
  });

  it('an unreadable owner is reported as unknown and offers the pid only', () => {
    const { container } = mount(
      <ThemeProvider>
        <ListenersHarness size="normal" mode="list" />
      </ThemeProvider>,
    );
    const item = container.querySelectorAll('li')[1] as HTMLElement;
    expect(item.textContent).toContain('Không rõ quyền');
    expect(item.querySelector('[data-field="process"]')?.textContent).toBe('pid 777');
  });

  it('bindings: port + target + actions at small, label at normal, update at large, times at huge', () => {
    const wanted: Record<ListSize, string[]> = {
      small: ['port', 'target', 'actions'],
      normal: ['port', 'target', 'label', 'actions'],
      large: ['port', 'target', 'label', 'updatedAt', 'actions'],
      huge: ['port', 'target', 'label', 'updatedAt', 'times', 'ids', 'actions'],
    };
    for (const size of ['small', 'normal', 'large', 'huge'] as const) {
      const { container, unmount } = mount(
        <ThemeProvider>
          <BindingsHarness size={size} mode="list" />
        </ThemeProvider>,
      );
      expect(fieldUnion(container).sort(), size).toEqual(wanted[size].slice().sort());
      const edit = container.querySelector('button[aria-label^="Sửa binding cổng 3000"]');
      expect(edit?.getAttribute('aria-label')).toBe('Sửa binding cổng 3000 của alpha · Run');
      expect(edit?.textContent?.trim()).toBe(size === 'small' ? '' : 'Sửa');
      unmount();
    }
  });
});
