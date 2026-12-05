import { useMemo } from 'react';
import { CheckOutlined, ExportOutlined } from '@ant-design/icons';
import { Button, Typography } from 'antd';
import type { FirstErrorLocationDto, NotificationDto } from '@dwp/contracts';
import { FieldDash, inTable, type FieldContext, type ListField } from '../../design-system';
import { formatDateTime, formatRelativeTime, useT } from '../../i18n';
import { AppLink } from '../../shell/AppLink';
import { formatTimestamp } from '../environments/env-model';
import { useFirstErrorClick } from '../overview/useFirstErrors';
import { describeDelivery, eventBody, eventTitle, notificationTarget } from './notifications-model';
import { SeverityTag } from './SeverityTag';

// The field registry of the notification list (docs/design/10-layout-redesign.md §C2):
//   small  : title (+ unread mark and why it was not delivered), severity, open/mark-read as icons
//   normal : + project, where it was delivered
//   large  : + body (1 line), relative time
//   huge   : + body (3 lines), absolute time, type, id, when it was read

export type NotificationHandlers = {
  projectName: (id: string | null) => string | null;
  firstErrorOf: (notification: NotificationDto) => FirstErrorLocationDto | null | undefined;
  onRead: (id: string) => void;
};

const shortId = (id: string): string => id.slice(0, 8);

function Actions({
  notification,
  firstError,
  onRead,
  iconOnly,
}: {
  notification: NotificationDto;
  firstError: FirstErrorLocationDto | null | undefined;
  onRead: (id: string) => void;
  iconOnly: boolean;
}) {
  const { t } = useT();
  const clickFor = useFirstErrorClick();
  const target = notificationTarget(notification, firstError);
  return (
    <div className="dwp-notif-actions">
      {target ? (
        <AppLink
          className="dwp-ov-link"
          to={target.to}
          {...(target.firstErrorFor ? { onClick: clickFor(target.firstErrorFor, firstError) } : {})}
          aria-label={`${target.label}: ${eventTitle(notification)}`}
          {...(iconOnly ? { title: target.label } : {})}
        >
          {iconOnly ? <ExportOutlined aria-hidden="true" /> : target.label}
        </AppLink>
      ) : null}
      {notification.read ? null : (
        <Button
          size="small"
          icon={<CheckOutlined aria-hidden="true" />}
          onClick={() => onRead(notification.id)}
          aria-label={t('notifications.markReadOf', { title: eventTitle(notification) })}
          {...(iconOnly ? { title: t('notifications.markRead') } : {})}
        >
          {iconOnly ? null : t('notifications.markRead')}
        </Button>
      )}
    </div>
  );
}

function Time({ notification, context }: { notification: NotificationDto; context: FieldContext }) {
  const absolute = formatTimestamp(notification.createdAt);
  return context.tier >= 4 ? (
    <span>{absolute}</span>
  ) : (
    <span title={absolute}>{formatRelativeTime(notification.createdAt)}</span>
  );
}

function Details({ notification }: { notification: NotificationDto }) {
  const { t } = useT();
  return (
    <span className="dwp-notif-stackcell">
      <span>{t('notifications.fact.type', { type: notification.type })}</span>
      <span title={notification.id}>
        {t('notifications.fact.id', { id: shortId(notification.id) })}
      </span>
      {notification.readAt !== null ? (
        <span>
          {t('notifications.fact.readAt', {
            when: formatDateTime(notification.readAt, { dateStyle: 'short', timeStyle: 'short' }),
          })}
        </span>
      ) : null}
    </span>
  );
}

/** The registry, in the order of the table columns. Labels follow the language in effect. */
export function useNotificationFields(
  handlers: NotificationHandlers,
): ListField<NotificationDto>[] {
  const { t } = useT();
  const { projectName, firstErrorOf, onRead } = handlers;
  return useMemo(
    (): ListField<NotificationDto>[] => [
      {
        id: 'title',
        label: t('notifications.field.title'),
        minTier: 1,
        priority: 5,
        width: 280,
        required: true,
        role: 'primary',
        render: (notification) => {
          // Why a browser notification was not shown is part of the notification at every density.
          const note = describeDelivery(notification).note;
          return (
            <span className="dwp-notif-titlecell">
              {notification.read ? null : (
                <span className="dwp-notif-unread-tag">{t('notifications.unread')}</span>
              )}
              <strong className="dwp-notif-title">{eventTitle(notification)}</strong>
              {note === null ? null : (
                <span className="dwp-notif-delivery-note" data-delivered="false">
                  {note}
                </span>
              )}
            </span>
          );
        },
      },
      {
        id: 'severity',
        label: t('notifications.field.severity'),
        minTier: 1,
        priority: 5,
        width: 120,
        role: 'primary',
        render: (notification) => <SeverityTag severity={notification.severity} />,
      },
      {
        id: 'project',
        label: t('notifications.field.project'),
        minTier: 2,
        priority: 4,
        width: 140,
        role: 'meta',
        render: (notification, context) => {
          const name = projectName(notification.projectId);
          if (name) return <span>{name}</span>;
          return inTable(context) ? <FieldDash /> : null;
        },
      },
      {
        id: 'delivery',
        label: t('notifications.field.delivery'),
        minTier: 2,
        priority: 3,
        width: 170,
        role: 'meta',
        render: (notification) => <span>{describeDelivery(notification).label}</span>,
      },
      {
        id: 'body',
        label: t('notifications.field.body'),
        minTier: 3,
        priority: 2,
        width: 260,
        role: 'block',
        render: (notification, context) =>
          eventBody(notification) ? (
            <Typography.Text
              type="secondary"
              className="dwp-notif-body"
              title={eventBody(notification)}
              style={{ ['--dwp-notif-lines' as string]: context.tier >= 4 ? 3 : 1 }}
            >
              {eventBody(notification)}
            </Typography.Text>
          ) : inTable(context) ? (
            <FieldDash />
          ) : null,
      },
      {
        id: 'time',
        label: t('notifications.field.time'),
        minTier: 3,
        priority: 3,
        width: 160,
        role: 'fact',
        render: (notification, context) => <Time notification={notification} context={context} />,
      },
      {
        id: 'details',
        label: t('notifications.field.details'),
        minTier: 4,
        priority: 1,
        width: 200,
        role: 'fact',
        render: (notification) => <Details notification={notification} />,
      },
      {
        id: 'actions',
        label: t('notifications.field.actions'),
        minTier: 1,
        priority: 5,
        width: 210,
        required: true,
        role: 'actions',
        render: (notification, context) => (
          <Actions
            notification={notification}
            firstError={firstErrorOf(notification)}
            onRead={onRead}
            iconOnly={context.tier === 1}
          />
        ),
      },
    ],
    [t, projectName, firstErrorOf, onRead],
  );
}
