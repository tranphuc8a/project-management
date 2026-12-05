import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NotificationDto } from '@dwp/contracts';
import {
  currentBrowserPermission,
  deliverBrowserNotification,
  requestBrowserPermission,
} from '../../src/screens/notifications/browser-notify';

const notification = (requested: boolean): NotificationDto => ({
  id: 'n1',
  severity: 'error',
  type: 'execution.failed',
  title: 'Run thất bại',
  body: 'exit 1',
  projectId: null,
  executionId: 'e1',
  workspaceId: null,
  data: {},
  notified: true,
  createdAt: 1,
  readAt: null,
  read: false,
  deliveredVia: 'in-app',
  browserDelivery: { requested, permission: null, delivered: false },
});

function fakeNotification(permission: string, behaviour: 'ok' | 'throw' = 'ok') {
  const created: Array<{ title: string; options: unknown }> = [];
  const request = vi.fn(async () => permission);
  class Fake {
    static permission = permission;
    static requestPermission = request;
    constructor(title: string, options?: unknown) {
      if (behaviour === 'throw') throw new Error('blocked');
      created.push({ title, options });
    }
  }
  vi.stubGlobal('Notification', Fake);
  return { created, request };
}

describe('browser notifications', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reports unsupported when the browser has no Notification API', () => {
    vi.stubGlobal('Notification', undefined);
    expect(currentBrowserPermission()).toBe('unsupported');
  });

  it('never asks for permission by itself: only requestBrowserPermission does', async () => {
    const { request } = fakeNotification('default');
    const report = vi.fn(async () => undefined);
    await deliverBrowserNotification(notification(true), report);
    expect(request).not.toHaveBeenCalled();
    await requestBrowserPermission();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('does nothing and reports nothing when the user did not opt in', async () => {
    const { created } = fakeNotification('granted');
    const report = vi.fn(async () => undefined);
    const outcome = await deliverBrowserNotification(notification(false), report);
    expect(outcome.decision.action).toBe('none');
    expect(created).toHaveLength(0);
    expect(report).not.toHaveBeenCalled();
  });

  it('shows the notification when granted and reports shown:true', async () => {
    const { created } = fakeNotification('granted');
    const report = vi.fn(async () => undefined);
    const outcome = await deliverBrowserNotification(notification(true), report);
    expect(created).toEqual([{ title: 'Run thất bại', options: { body: 'exit 1', tag: 'n1' } }]);
    expect(outcome.shown).toBe(true);
    expect(report).toHaveBeenCalledWith('n1', { permission: 'granted', shown: true });
  });

  it('reports shown:false when the browser refuses to display it (no false claim)', async () => {
    fakeNotification('granted', 'throw');
    const report = vi.fn(async () => undefined);
    const outcome = await deliverBrowserNotification(notification(true), report);
    expect(outcome.shown).toBe(false);
    expect(report).toHaveBeenCalledWith('n1', { permission: 'granted', shown: false });
  });

  it('denied permission: nothing shown, the denial is reported, the message says nothing was sent', async () => {
    const { created } = fakeNotification('denied');
    const report = vi.fn(async () => undefined);
    const outcome = await deliverBrowserNotification(notification(true), report);
    expect(created).toHaveLength(0);
    expect(outcome.shown).toBe(false);
    expect(outcome.decision.message).toContain(
      'Chưa gửi thông báo trình duyệt vì quyền bị từ chối',
    );
    expect(report).toHaveBeenCalledWith('n1', { permission: 'denied' });
  });

  it('unsupported browsers report unsupported, a failing report does not throw', async () => {
    vi.stubGlobal('Notification', undefined);
    const report = vi.fn(async () => {
      throw new Error('network');
    });
    const outcome = await deliverBrowserNotification(notification(true), report);
    expect(outcome.decision.action).toBe('skip');
    expect(report).toHaveBeenCalledWith('n1', { permission: 'unsupported' });
  });

  it('requestBrowserPermission normalises the answer and survives a throwing prompt', async () => {
    fakeNotification('granted');
    await expect(requestBrowserPermission()).resolves.toBe('granted');
    class Throwing {
      static permission = 'denied';
      static requestPermission = async () => {
        throw new Error('no gesture');
      };
    }
    vi.stubGlobal('Notification', Throwing);
    await expect(requestBrowserPermission()).resolves.toBe('denied');
    vi.stubGlobal('Notification', undefined);
    await expect(requestBrowserPermission()).resolves.toBe('unsupported');
  });
});
