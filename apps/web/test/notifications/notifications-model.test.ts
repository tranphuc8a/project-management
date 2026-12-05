import { describe, expect, it } from 'vitest';
import type { NotificationDto } from '@dwp/contracts';
import { ApiClientError } from '../../src/api/client';
import {
  browserDeniedMessage,
  decideBrowserDelivery,
  defaultFilters,
  describeDelivery,
  describeNotificationError,
  describePermission,
  describePreferenceSource,
  emptyListText,
  filtersToParams,
  isFiltered,
  meetsMinSeverity,
  notificationTarget,
} from '../../src/screens/notifications/notifications-model';
import { listQuery } from '../../src/api/notifications';

const notification = (overrides: Partial<NotificationDto> = {}): NotificationDto => ({
  id: 'n1',
  severity: 'error',
  type: 'execution.failed',
  title: 'Run thất bại',
  body: '',
  projectId: 'p1',
  executionId: null,
  workspaceId: null,
  data: {},
  notified: true,
  createdAt: 1,
  readAt: null,
  read: false,
  deliveredVia: 'in-app',
  browserDelivery: { requested: false, permission: null, delivered: false },
  ...overrides,
});

describe('decideBrowserDelivery', () => {
  it('does nothing and reports nothing when the user did not opt in', () => {
    for (const permission of ['granted', 'denied', 'default', 'unsupported'] as const) {
      expect(decideBrowserDelivery(false, permission).action).toBe('none');
    }
  });

  it('shows only when permission is granted', () => {
    expect(decideBrowserDelivery(true, 'granted')).toEqual({
      action: 'show',
      permission: 'granted',
      message: null,
    });
  });

  it('never claims a send when permission is denied, missing or unsupported', () => {
    const denied = decideBrowserDelivery(true, 'denied');
    expect(denied).toMatchObject({ action: 'skip', permission: 'denied' });
    expect(denied.message).toBe(browserDeniedMessage());
    expect(denied.message).toContain('Chưa gửi thông báo trình duyệt vì quyền bị từ chối');
    expect(decideBrowserDelivery(true, 'default')).toMatchObject({
      action: 'skip',
      permission: 'default',
    });
    const unsupported = decideBrowserDelivery(true, 'unsupported');
    expect(unsupported.action).toBe('skip');
    expect(unsupported.message).toContain('không hỗ trợ');
  });
});

describe('describePermission', () => {
  it('maps each permission to a tone and honest text', () => {
    expect(describePermission('granted').tone).toBe('success');
    expect(describePermission('denied')).toMatchObject({ tone: 'warning' });
    expect(describePermission('denied').text).toContain('quyền bị từ chối');
    expect(describePermission('unsupported').tone).toBe('warning');
    expect(describePermission('default').tone).toBe('info');
  });
});

describe('describeDelivery', () => {
  it('is delivered only when the server recorded a confirmed browser delivery', () => {
    const shown = notification({
      deliveredVia: 'browser',
      browserDelivery: { requested: true, permission: 'granted', delivered: true },
    });
    expect(describeDelivery(shown)).toEqual({
      delivered: true,
      label: 'Đã hiện qua trình duyệt',
      note: null,
    });
  });

  it('a denied opt-in stays in-app and says why', () => {
    const view = describeDelivery(
      notification({
        browserDelivery: { requested: true, permission: 'denied', delivered: false },
      }),
    );
    expect(view.delivered).toBe(false);
    expect(view.label).toBe('Chỉ trong ứng dụng');
    expect(view.note).toBe(browserDeniedMessage());
  });

  it('granted but not delivered is not reported as sent', () => {
    const view = describeDelivery(
      notification({
        browserDelivery: { requested: true, permission: 'granted', delivered: false },
      }),
    );
    expect(view.delivered).toBe(false);
    expect(view.note).toContain('không hiển thị được');
  });

  it('no opt-in means no browser note; nothing reported yet is stated as such', () => {
    expect(describeDelivery(notification()).note).toBeNull();
    expect(
      describeDelivery(
        notification({ browserDelivery: { requested: true, permission: null, delivered: false } }),
      ).note,
    ).toContain('Chưa có xác nhận');
  });
});

describe('filters', () => {
  it('maps the filter state to query params, leaving "all" out', () => {
    expect(filtersToParams(defaultFilters)).toEqual({ limit: 30 });
    expect(filtersToParams({ severity: 'error', read: 'unread', projectId: 'p1' }, 10)).toEqual({
      limit: 10,
      severity: 'error',
      unreadOnly: true,
      projectId: 'p1',
    });
  });

  it('tells apart an empty inbox from hidden-by-filter', () => {
    expect(isFiltered(defaultFilters)).toBe(false);
    expect(isFiltered({ ...defaultFilters, read: 'unread' })).toBe(true);
    expect(emptyListText(defaultFilters).title).toBe('Chưa có thông báo nào');
    expect(emptyListText({ ...defaultFilters, severity: 'info' }).title).toBe(
      'Không có thông báo khớp bộ lọc',
    );
  });

  it('serialises booleans as true/false in the list query', () => {
    expect(listQuery({ severity: 'error', unreadOnly: true, limit: 30, cursor: '30' })).toBe(
      '?severity=error&unreadOnly=true&limit=30&cursor=30',
    );
    expect(listQuery({ unreadOnly: false })).toBe('?unreadOnly=false');
    expect(listQuery({})).toBe('');
  });

  it('compares severity levels', () => {
    expect(meetsMinSeverity('error', 'warning')).toBe(true);
    expect(meetsMinSeverity('info', 'warning')).toBe(false);
    expect(meetsMinSeverity('warning', 'warning')).toBe(true);
  });
});

describe('notificationTarget', () => {
  it('failed execution opens on the first error line when known', () => {
    const base = {
      type: 'execution.failed',
      executionId: 'e1',
      workspaceId: null,
      projectId: 'p1',
    };
    expect(notificationTarget(base, { seq: 7 })).toEqual({
      to: '/executions/e1?seq=7',
      label: 'Mở dòng lỗi đầu tiên (dòng #7)',
      firstErrorFor: 'e1',
    });
    expect(notificationTarget(base, null)?.to).toBe('/executions/e1');
    expect(notificationTarget(base, undefined)?.firstErrorFor).toBe('e1');
  });

  it('other targets by type', () => {
    expect(
      notificationTarget({
        type: 'workspace.run_failed',
        executionId: null,
        workspaceId: 'w1',
        projectId: null,
      })?.to,
    ).toBe('/workspaces/w1');
    expect(
      notificationTarget({
        type: 'process.orphan',
        executionId: null,
        workspaceId: null,
        projectId: 'p1',
      })?.to,
    ).toBe('/processes');
    expect(
      notificationTarget({
        type: 'port.conflict',
        executionId: null,
        workspaceId: null,
        projectId: null,
      })?.to,
    ).toBe('/ports');
    expect(
      notificationTarget({ type: 'custom', executionId: null, workspaceId: null, projectId: 'p 1' })
        ?.to,
    ).toBe('/projects/p%201');
    expect(
      notificationTarget({ type: 'custom', executionId: null, workspaceId: null, projectId: null }),
    ).toBeNull();
    // a non-failure execution notification does not pretend to know an error line
    expect(
      notificationTarget(
        { type: 'execution.succeeded', executionId: 'e2', workspaceId: null, projectId: null },
        { seq: 3 },
      )?.firstErrorFor,
    ).toBeNull();
  });
});

describe('preferences and errors', () => {
  it('explains where the effective preference comes from', () => {
    const base = {
      projectId: 'p',
      enabled: true,
      minSeverity: 'info',
      browser: false,
      updatedAt: null,
    } as const;
    expect(describePreferenceSource({ ...base, source: 'project' })).toContain('riêng');
    expect(describePreferenceSource({ ...base, source: 'global' })).toContain('chung');
    expect(describePreferenceSource({ ...base, source: 'default' })).toContain('mặc định');
  });

  it('maps domain error codes to actionable wording', () => {
    const make = (errorCode: string) => new ApiClientError(404, 'NOT_FOUND', 'raw', { errorCode });
    expect(describeNotificationError(make('NOTIFICATION_NOT_FOUND')).title).toContain(
      'không còn tồn tại',
    );
    expect(describeNotificationError(make('INVALID_EVENT_CURSOR')).title).toContain('thay đổi');
    expect(describeNotificationError(make('PROJECT_NOT_FOUND')).title).toContain('Project');
    expect(describeNotificationError(new Error('boom')).description).toContain('boom');
  });
});
