import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  NOTIFICATION_CREATED_EVENT,
  NOTIFICATIONS_CHANGED_EVENT,
  NOTIFICATIONS_TOPIC,
  type NotificationCreatedEventData,
  type NotificationsChangedEventData,
} from '@dwp/contracts';
import { getUnreadCount, notificationKeys, reportBrowserDelivery } from '../../api/notifications';
import { useRealtimeStatus, useRealtimeTopic } from '../../api/useRealtime';
import { deliverBrowserNotification } from './browser-notify';
import type { BrowserDecision } from './notifications-model';

/** Poll period of the unread count: a slow safety net while live, fast while the socket is down. */
export const UNREAD_POLL_CONNECTED_MS = 60_000;
export const UNREAD_POLL_DISCONNECTED_MS = 10_000;

/** What happened to the latest desktop notification attempt (for the preferences panel). */
export type LastDelivery = { notificationId: string; decision: BrowserDecision; shown: boolean };

// Desktop-notification attempts are tracked once per page (not per hook instance): the shell bell
// and the notification screen both mount this hook, but a notification is attempted only once.
const attempted = new Set<string>();
let lastDeliveryState: LastDelivery | null = null;
const deliveryListeners = new Set<() => void>();

function setLastDelivery(next: LastDelivery): void {
  lastDeliveryState = next;
  for (const listener of [...deliveryListeners]) listener();
}

/** The latest desktop-notification attempt that did not show anything (or did), for the UI. */
export function useLastDelivery(): LastDelivery | null {
  return useSyncExternalStore(
    (listener) => {
      deliveryListeners.add(listener);
      return () => deliveryListeners.delete(listener);
    },
    () => lastDeliveryState,
    () => null,
  );
}

/**
 * Keeps the unread badge live. Realtime topic `notifications` patches the count and refreshes
 * the lists; while the socket is down (or after a resync) REST polling takes over. A new
 * notification of an opted-in user triggers the desktop notification attempt, reported back.
 */
export function useNotificationsLive() {
  const queryClient = useQueryClient();
  const connected = useRealtimeStatus() === 'connected';

  const unread = useQuery({
    queryKey: notificationKeys.unread(),
    queryFn: () => getUnreadCount(),
    refetchInterval: connected ? UNREAD_POLL_CONNECTED_MS : UNREAD_POLL_DISCONNECTED_MS,
    retry: false,
  });

  const refresh = () => void queryClient.invalidateQueries({ queryKey: notificationKeys.all });

  useRealtimeTopic(NOTIFICATIONS_TOPIC, {
    onEvent: (event) => {
      if (event.type === NOTIFICATION_CREATED_EVENT) {
        const data = event.data as NotificationCreatedEventData;
        queryClient.setQueryData(notificationKeys.unread(), { unread: data.unread });
        refresh();
        const notification = data.notification;
        if (attempted.has(notification.id)) return;
        attempted.add(notification.id);
        void deliverBrowserNotification(notification, reportBrowserDelivery).then((outcome) => {
          if (outcome.decision.action !== 'none') {
            setLastDelivery({
              notificationId: notification.id,
              decision: outcome.decision,
              shown: outcome.shown,
            });
            void queryClient.invalidateQueries({ queryKey: notificationKeys.lists });
          }
        });
      } else if (event.type === NOTIFICATIONS_CHANGED_EVENT) {
        const data = event.data as NotificationsChangedEventData;
        queryClient.setQueryData(notificationKeys.unread(), { unread: data.unread });
        refresh();
      }
    },
    onResync: refresh,
  });

  // After the socket comes back, one refetch closes any gap that polling could have missed.
  const wasConnected = useRef(connected);
  useEffect(() => {
    if (connected && !wasConnected.current) refresh();
    wasConnected.current = connected;
  }, [connected]);

  return {
    unread: unread.data?.unread ?? null,
    failed: unread.isError,
    loading: unread.isPending,
  };
}
