// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { NotificationDto } from '@dwp/contracts';
import { EVENT_BODY_KEYS, EVENT_TITLE_KEYS } from '@dwp/contracts';
import { ListView, ThemeProvider, useListColumns } from '../../src/design-system';
import { hasMessageKey, setLanguagePreference } from '../../src/i18n';
import { useNotificationFields } from '../../src/screens/notifications/notification-fields';
import {
  eventBody,
  eventTitle,
  notificationTarget,
} from '../../src/screens/notifications/notifications-model';
import { cleanup, mount } from '../design-system/render-helpers';

// FB-D7b: node and finished-run notifications of a workspace (wording, link, rendering).

vi.setConfig({ testTimeout: 30_000 });

const nodeNotification = {
  id: 'n-node-0001',
  severity: 'error',
  type: 'workspace.node_failed',
  title: 'Workspace Stack node api · serve failed',
  body: 'The process exited with code 2.',
  titleKey: 'workspace_node_failed',
  bodyKey: 'workspace_node_exit_code',
  params: { node: 'api · serve', name: 'Stack', code: 2 },
  projectId: 'p-api',
  executionId: null,
  workspaceId: 'ws 1',
  data: { runId: 'run-9', memberId: 'm-api', attempt: 1 },
  notified: true,
  createdAt: 1_700_000_000_000,
  readAt: null,
  read: false,
  deliveredVia: 'in-app',
  browserDelivery: { requested: false, permission: null, delivered: false },
} as NotificationDto;

const computedStyle = window.getComputedStyle.bind(window);
beforeEach(() => {
  window.getComputedStyle = ((element: Element) =>
    computedStyle(element)) as typeof window.getComputedStyle;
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
  window.localStorage.clear();
  setLanguagePreference('vi');
});
afterEach(() => {
  window.getComputedStyle = computedStyle;
  cleanup();
  setLanguagePreference('vi');
  window.localStorage.clear();
});

describe('workspace notification wording', () => {
  it('words a failed node and a finished run in both languages', () => {
    expect(eventTitle(nodeNotification)).toBe('Workspace Stack: node api · serve thất bại');
    expect(eventBody(nodeNotification)).toBe('Thoát với mã 2.');
    setLanguagePreference('en');
    expect(eventTitle(nodeNotification)).toBe('Workspace Stack: node api · serve failed');
    expect(eventBody(nodeNotification)).toBe('Exited with code 2.');
    const run = {
      title: 'x',
      body: 'x',
      titleKey: 'workspace_run_failed' as const,
      bodyKey: 'workspace_run_first_node_more' as const,
      params: { name: 'Stack', operation: 'start', node: 'api', reason: 'port busy', more: 2 },
    };
    expect(eventBody(run)).toBe('First failed node: api (port busy); 2 more failed or blocked.');
    setLanguagePreference('vi');
    expect(eventBody(run)).toBe(
      'Node lỗi đầu tiên: api (port busy); còn 2 node lỗi hoặc bị chặn khác.',
    );
  });

  it('has wording for every title and body code the server can send', () => {
    for (const key of EVENT_TITLE_KEYS) expect(hasMessageKey(`evt.title.${key}`), key).toBe(true);
    for (const key of EVENT_BODY_KEYS) expect(hasMessageKey(`evt.body.${key}`), key).toBe(true);
  });
});

describe('workspace notification links', () => {
  it('opens the canvas on the run and node of a failed node', () => {
    expect(notificationTarget(nodeNotification)).toEqual({
      to: '/workspaces/ws%201?tab=canvas&run=run-9&node=m-api',
      label: 'Mở run/node',
      firstErrorFor: null,
    });
  });

  it('opens the run (and its first failed node) from a finished-run notification', () => {
    const base = {
      type: 'workspace.run_failed',
      executionId: null,
      workspaceId: 'w1',
      projectId: null,
    };
    expect(
      notificationTarget({ ...base, data: { runId: 'r1', firstFailedMemberId: 'm2' } })?.to,
    ).toBe('/workspaces/w1?tab=canvas&run=r1&node=m2');
    const completed = notificationTarget({
      ...base,
      type: 'workspace.run_completed',
      data: { runId: 'r1' },
    });
    expect(completed).toMatchObject({ to: '/workspaces/w1?tab=canvas&run=r1', label: 'Mở run' });
  });

  it('keeps the plain workspace link for events recorded before run data existed', () => {
    expect(
      notificationTarget({
        type: 'workspace.run_failed',
        executionId: null,
        workspaceId: 'w1',
        projectId: null,
        data: {},
      })?.to,
    ).toBe('/workspaces/w1');
  });
});

describe('workspace notification in the list', () => {
  function Harness() {
    const fields = useNotificationFields({
      projectName: () => 'api-svc',
      firstErrorOf: () => null,
      onRead: () => undefined,
    });
    const columns = useListColumns('notif-node-test', fields, 'large');
    return (
      <ListView
        items={[nodeNotification]}
        getKey={(row) => row.id}
        mode="list"
        size="large"
        label="n"
        fields={columns}
      />
    );
  }

  it('shows the node wording and a link that carries run and node', () => {
    const { container } = mount(
      <QueryClientProvider client={new QueryClient()}>
        <ThemeProvider>
          <Harness />
        </ThemeProvider>
      </QueryClientProvider>,
    );
    const item = container.querySelector('li') as HTMLElement;
    expect(item.textContent).toContain('Workspace Stack: node api · serve thất bại');
    expect(item.textContent).toContain('Thoát với mã 2.');
    const link = item.querySelector('a.dwp-ov-link') as HTMLAnchorElement;
    expect(link.textContent).toBe('Mở run/node');
    expect(link.getAttribute('href')).toBe('/workspaces/ws%201?tab=canvas&run=run-9&node=m-api');
  });
});
