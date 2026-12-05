import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EventsRepository, NotificationPreferencesRepository, openDatabase } from '@dwp/storage';
import {
  NotificationServiceError,
  NotificationsService,
  type NotificationEvent,
} from '../../src/notifications/service';

describe('notification delivery (browser opt-in and permission)', () => {
  let database: ReturnType<typeof openDatabase>;
  let preferences: NotificationPreferencesRepository;
  let service: NotificationsService;
  let published: NotificationEvent[];

  beforeEach(() => {
    database = openDatabase(':memory:');
    preferences = new NotificationPreferencesRepository(database);
    published = [];
    service = new NotificationsService({
      events: new EventsRepository(database),
      preferences,
      readOutput: () => ({ entries: [] }),
      publish: (event) => published.push(event),
    });
  });
  afterEach(() => database.close());

  const notifyError = (projectId: string | null = 'p1') => {
    const { notification } = service.notify({
      severity: 'error',
      type: 'execution.failed',
      title: 'Build failed',
      projectId,
    });
    if (!notification) throw new Error('expected a notification');
    return notification;
  };

  it('is in-app only and does not request a desktop notification by default', () => {
    const notification = notifyError();
    expect(notification.deliveredVia).toBe('in-app');
    expect(notification.browserDelivery).toEqual({
      requested: false,
      permission: null,
      delivered: false,
    });
    expect(service.browserDelivery('p1')).toEqual({ requested: false });
  });

  it('requests a desktop notification only after the user opted in, and still reports nothing delivered', () => {
    service.setPreference(null, { browser: true });
    expect(service.browserDelivery('p1')).toEqual({ requested: true });
    const notification = notifyError();
    expect(notification.browserDelivery).toEqual({
      requested: true,
      permission: null,
      delivered: false,
    });
    // the realtime payload tells the client to ask; it never claims delivery
    const created = published.find((event) => event.type === 'created');
    expect(created).toMatchObject({
      type: 'created',
      notification: {
        deliveredVia: 'in-app',
        browserDelivery: { requested: true, delivered: false },
      },
    });
  });

  it('records a browser delivery only when permission was granted and the client showed it', () => {
    service.setPreference(null, { browser: true });
    const notification = notifyError();
    const delivered = service.reportBrowserDelivery(notification.id, { permission: 'granted' });
    expect(delivered.deliveredVia).toBe('browser');
    expect(delivered.browserDelivery).toEqual({
      requested: true,
      permission: 'granted',
      delivered: true,
    });
    expect(service.get(notification.id)?.deliveredVia).toBe('browser');
  });

  it.each(['denied', 'default', 'unsupported'] as const)(
    'keeps the notification in-app and never marks it as browser-delivered when permission is %s',
    (permission) => {
      service.setPreference(null, { browser: true });
      const notification = notifyError();
      const reported = service.reportBrowserDelivery(notification.id, { permission });
      expect(reported.deliveredVia).toBe('in-app');
      expect(reported.browserDelivery).toEqual({ requested: true, permission, delivered: false });
      // the in-app history keeps it, unread, regardless of the denial
      expect(service.listNotifications().items.map((item) => item.id)).toEqual([notification.id]);
      expect(service.unreadCount()).toBe(1);
    },
  );

  it('does not count a granted permission when the client failed to show the notification', () => {
    service.setPreference(null, { browser: true });
    const notification = notifyError();
    const reported = service.reportBrowserDelivery(notification.id, {
      permission: 'granted',
      shown: false,
    });
    expect(reported.deliveredVia).toBe('in-app');
    expect(reported.browserDelivery.delivered).toBe(false);
  });

  it('does not mark a browser delivery for a notification that never asked for one', () => {
    // opted out: granted permission alone does not make the portal claim a desktop delivery
    const notification = notifyError();
    const reported = service.reportBrowserDelivery(notification.id, { permission: 'granted' });
    expect(reported.deliveredVia).toBe('in-app');
    expect(reported.browserDelivery).toEqual({
      requested: false,
      permission: 'granted',
      delivered: false,
    });
  });

  it('never downgrades a notification that was really shown, and a later denial is recorded', () => {
    service.setPreference(null, { browser: true });
    const notification = notifyError();
    service.reportBrowserDelivery(notification.id, { permission: 'granted' });
    const later = service.reportBrowserDelivery(notification.id, { permission: 'denied' });
    expect(later.deliveredVia).toBe('browser');
    expect(later.browserDelivery.permission).toBe('denied');
  });

  it('does not request a desktop notification for a muted project, and rejects reports for history-only events', () => {
    service.setPreference(null, { browser: true });
    service.setPreference('quiet', { enabled: false });
    expect(service.browserDelivery('quiet')).toEqual({ requested: false });
    const muted = service.notify({
      severity: 'error',
      type: 'execution.failed',
      title: 'Muted',
      projectId: 'quiet',
    });
    expect(muted.notification).toBeNull();
    expect(() => service.reportBrowserDelivery(muted.event.id, { permission: 'granted' })).toThrow(
      NotificationServiceError,
    );
    expect(() => service.reportBrowserDelivery('missing', { permission: 'granted' })).toThrow(
      expect.objectContaining({ code: 'NOTIFICATION_NOT_FOUND' }),
    );
  });

  it('keeps the project preference over the global one for the desktop opt-in', () => {
    service.setPreference(null, { browser: true });
    service.setPreference('p2', { browser: false });
    expect(notifyError('p1').browserDelivery.requested).toBe(true);
    expect(notifyError('p2').browserDelivery.requested).toBe(false);
  });
});
