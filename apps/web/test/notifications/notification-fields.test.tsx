import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { NotificationDto } from '@dwp/contracts';
import {
  ListView,
  ThemeProvider,
  useListColumns,
  type ListSize,
  type ViewMode,
} from '../../src/design-system';
import { useNotificationFields } from '../../src/screens/notifications/notification-fields';
import { matchesNotificationQuery } from '../../src/screens/notifications/notifications-model';
import { cleanup, mount } from '../design-system/render-helpers';

const notification: NotificationDto = {
  id: 'n-12345678-abcd',
  severity: 'error',
  type: 'execution.failed',
  title: 'Run thất bại',
  body: 'Exit code 1',
  projectId: 'p-alpha',
  executionId: null,
  workspaceId: null,
  data: {},
  notified: true,
  createdAt: 1_700_000_000_000,
  readAt: null,
  read: false,
  deliveredVia: 'in-app',
  browserDelivery: { requested: true, permission: 'denied', delivered: false },
} as NotificationDto;

function Harness({
  size,
  mode,
  item = notification,
}: {
  size: ListSize;
  mode: ViewMode;
  item?: NotificationDto;
}) {
  const fields = useNotificationFields({
    projectName: (id) => (id === 'p-alpha' ? 'alpha-web' : null),
    firstErrorOf: () => null,
    onRead: () => undefined,
  });
  const columns = useListColumns('notif-test', fields, size);
  return (
    <ListView
      items={[item]}
      getKey={(row) => row.id}
      mode={mode}
      size={size}
      label="n"
      fields={columns}
      itemProps={(row) => ({
        className: row.read ? 'dwp-notif-item' : 'dwp-notif-item is-unread',
        'data-notification-id': row.id,
      })}
    />
  );
}

const wrap = (node: React.ReactElement) => (
  <QueryClientProvider client={new QueryClient()}>
    <ThemeProvider>{node}</ThemeProvider>
  </QueryClientProvider>
);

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

describe('Notifications registry: density decides the information (C2)', () => {
  const expected: Record<ListSize, string[]> = {
    small: ['title', 'severity', 'actions'],
    normal: ['title', 'severity', 'project', 'delivery', 'actions'],
    large: ['title', 'severity', 'project', 'delivery', 'body', 'time', 'actions'],
    huge: ['title', 'severity', 'project', 'delivery', 'body', 'time', 'details', 'actions'],
  };
  it.each(['grid', 'list'] as const)('%s: only the fields of the tier are in the DOM', (mode) => {
    for (const size of ['small', 'normal', 'large', 'huge'] as const) {
      const { container, unmount } = mount(wrap(<Harness size={size} mode={mode} />));
      const item = container.querySelector('li') as HTMLElement;
      expect(fieldIds(item).slice().sort()).toEqual(expected[size].slice().sort());
      unmount();
    }
  });

  it('small shows at most four fields per item', () => {
    const { container } = mount(wrap(<Harness size="small" mode="list" />));
    expect(fieldIds(container.querySelector('li') as HTMLElement).length).toBeLessThanOrEqual(4);
  });

  it('the delivery note is part of the title at every density, and absent when nothing went wrong', () => {
    for (const size of ['small', 'normal', 'large', 'huge'] as const) {
      const { container, unmount } = mount(wrap(<Harness size={size} mode="list" />));
      const title = container.querySelector('[data-field="title"]') as HTMLElement;
      expect(title.querySelector('[data-delivered="false"]')?.textContent).toContain('từ chối');
      unmount();
    }
    const quiet = {
      ...notification,
      read: true,
      browserDelivery: { requested: false, permission: null, delivered: false },
    } as NotificationDto;
    const { container } = mount(wrap(<Harness size="small" mode="list" item={quiet} />));
    expect(container.querySelector('[data-delivered]')).toBeNull();
  });

  it('the table row carries the notification id and the unread class', () => {
    const { container } = mount(wrap(<Harness size="normal" mode="detail" />));
    const row = container.querySelector('tr[data-notification-id]') as HTMLElement;
    expect(row.getAttribute('data-notification-id')).toBe(notification.id);
    expect(row.classList.contains('is-unread')).toBe(true);
  });

  it('huge shows the full body and the details; the unread mark stays on the title', () => {
    const { container } = mount(wrap(<Harness size="huge" mode="list" />));
    const details = container.querySelector('[data-field="details"]') as HTMLElement;
    expect(details.textContent).toContain('execution.failed');
    expect(details.textContent).toContain('n-123456');
    expect((container.querySelector('[data-field="title"]') as HTMLElement).textContent).toContain(
      'Chưa đọc',
    );
  });
});

describe('notification search', () => {
  const name = (id: string | null) => (id === 'p-alpha' ? 'alpha-web' : null);
  it('matches title, body, project name and type; every word must match', () => {
    expect(matchesNotificationQuery(notification, 'thất bại alpha', name)).toBe(true);
    expect(matchesNotificationQuery(notification, 'exit', name)).toBe(true);
    expect(matchesNotificationQuery(notification, 'execution.failed', name)).toBe(true);
    expect(matchesNotificationQuery(notification, 'beta', name)).toBe(false);
    expect(matchesNotificationQuery(notification, '', name)).toBe(true);
  });
});
