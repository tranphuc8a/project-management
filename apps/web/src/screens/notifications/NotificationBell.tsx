import { BellOutlined } from '@ant-design/icons';
import { Badge, Button, Tooltip } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { navigateTo } from '../../shell/navigation';
import { useNotificationsLive } from './useNotificationsLive';

/** Header bell: unread count (live), opens the notification centre. */
export function NotificationBell() {
  const { unread, failed } = useNotificationsLive();
  const [announcement, setAnnouncement] = useState('');
  const previous = useRef<number | null>(null);

  useEffect(() => {
    if (unread === null) return;
    if (previous.current !== null && unread > previous.current) {
      setAnnouncement(`Có ${unread - previous.current} thông báo mới, ${unread} chưa đọc.`);
    }
    previous.current = unread;
  }, [unread]);

  const label =
    unread === null
      ? failed
        ? 'Thông báo (không tải được số chưa đọc)'
        : 'Thông báo'
      : `Thông báo, ${unread} chưa đọc`;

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
