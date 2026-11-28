import { BellOutlined } from '@ant-design/icons';
import { Badge, Button, Tooltip } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../../i18n';
import { navigateTo } from '../../shell/navigation';
import { useNotificationsLive } from './useNotificationsLive';

/** Header bell: unread count (live), opens the notification centre. */
export function NotificationBell() {
  const { unread, failed } = useNotificationsLive();
  const { t } = useT();
  const [announcement, setAnnouncement] = useState('');
  const previous = useRef<number | null>(null);

  useEffect(() => {
    if (unread === null) return;
    if (previous.current !== null && unread > previous.current) {
      setAnnouncement(t('bell.new', { n: unread - previous.current, unread }));
    }
    previous.current = unread;
  }, [unread, t]);

  const label =
    unread === null
      ? failed
        ? t('bell.unreadUnavailable')
        : t('nav.notifications')
      : t('bell.unread', { n: unread });

  return (
    <>
      <Tooltip title={label}>
        <Button
          type="text"
          className="dwp-icon-button dwp-bell"
          aria-label={label}
          onClick={() => navigateTo('/notifications')}
          icon={
            <Badge count={unread ?? 0} size="small" overflowCount={99} offset={[2, -2]}>
              <BellOutlined aria-hidden="true" className="dwp-bell-icon" />
            </Badge>
          }
        />
      </Tooltip>
      <span className="dwp-visually-hidden" role="status" aria-live="polite">
        {announcement}
      </span>
    </>
  );
}
