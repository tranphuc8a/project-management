import type { BrowserPermissionDto, NotificationDto } from '@dwp/contracts';
import {
  decideBrowserDelivery,
  eventBody,
  eventTitle,
  type BrowserDecision,
} from './notifications-model';

// The only place that touches the browser Notification API. Permission is requested only from
// `requestBrowserPermission`, which callers invoke from a user gesture (the opt-in switch).

type NotificationCtor = {
  permission: NotificationPermission;
  requestPermission: () => Promise<NotificationPermission>;
  new (title: string, options?: NotificationOptions): unknown;
};

function api(): NotificationCtor | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as unknown as { Notification?: NotificationCtor }).Notification;
  return typeof candidate === 'function' ? candidate : null;
}

function normalize(value: unknown): BrowserPermissionDto {
  return value === 'granted' || value === 'denied' ? value : 'default';
}

/** What the browser currently allows; `unsupported` when there is no Notification API. */
export function currentBrowserPermission(): BrowserPermissionDto {
  const Notifier = api();
  return Notifier ? normalize(Notifier.permission) : 'unsupported';
}

/** Asks the browser for permission. Must be called from a click/keypress handler. */
export async function requestBrowserPermission(): Promise<BrowserPermissionDto> {
  const Notifier = api();
  if (!Notifier) return 'unsupported';
  try {
    return normalize(await Notifier.requestPermission());
  } catch {
    return normalize(Notifier.permission);
  }
}

export type DeliveryOutcome = {
  decision: BrowserDecision;
  /** Only meaningful when `decision.action === 'show'`. */
  shown: boolean;
};

/**
 * Attempts the desktop notification of one portal notification and reports the result so the
 * server only records `delivered` after a notification was really shown. Does nothing (and
 * reports nothing) when the user did not opt in.
 */
export async function deliverBrowserNotification(
  notification: NotificationDto,
  report: (
    id: string,
    body: { permission: BrowserPermissionDto; shown?: boolean },
  ) => Promise<unknown>,
): Promise<DeliveryOutcome> {
  const decision = decideBrowserDelivery(
    notification.browserDelivery.requested,
    currentBrowserPermission(),
  );
  if (decision.action === 'none') return { decision, shown: false };
  if (decision.action === 'skip') {
    await report(notification.id, { permission: decision.permission }).catch(() => undefined);
    return { decision, shown: false };
  }
  let shown = false;
  try {
    const Notifier = api();
    if (Notifier) {
      new Notifier(eventTitle(notification), {
        body: eventBody(notification),
        tag: notification.id,
      });
      shown = true;
    }
  } catch {
    shown = false;
  }
  await report(notification.id, { permission: 'granted', shown }).catch(() => undefined);
  return { decision, shown };
}
