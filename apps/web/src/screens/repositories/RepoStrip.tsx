import { useState, type ReactNode } from 'react';
import { Button } from 'antd';
import { CloseOutlined, ExclamationCircleFilled, WarningFilled } from '@ant-design/icons';
import { useT } from '../../i18n';
import './repositories.css';

export type RepoNotice = {
  key: string;
  type: 'warning' | 'error';
  title: string;
  /** One sentence shown after the title on the same line. */
  summary?: string;
  /** Longer content behind the "Chi tiết" button. */
  details?: ReactNode;
  action?: ReactNode;
  onClose?: () => void;
};

/**
 * The notices of the Repository page as one line each: a merge or rebase left open, a failed
 * operation, files in conflict. A line carries its action button and, when there is more to say,
 * a "Chi tiết" toggle that opens the rest in a scrollable block. Nothing at all when idle.
 */
export function RepoStrip({ notices }: { notices: readonly RepoNotice[] }) {
  const { t } = useT();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  if (notices.length === 0) return null;
  const toggle = (key: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  return (
    <div className="dwp-repo-strip">
      {notices.map((notice) => {
        const expanded = open.has(notice.key);
        return (
          <div key={notice.key} className="dwp-repo-notice" data-type={notice.type} role="alert">
            <div className="dwp-repo-notice-line">
              {notice.type === 'error' ? (
                <ExclamationCircleFilled aria-hidden="true" className="dwp-repo-notice-icon" />
              ) : (
                <WarningFilled aria-hidden="true" className="dwp-repo-notice-icon" />
              )}
              <span className="dwp-repo-notice-text" title={notice.summary ?? notice.title}>
                <strong>{notice.title}</strong>
                {notice.summary ? <span> — {notice.summary}</span> : null}
              </span>
              {notice.action}
              {notice.details ? (
                <Button
                  size="small"
                  type="link"
                  aria-expanded={expanded}
                  onClick={() => toggle(notice.key)}
                >
                  {expanded ? t('repo.notice.hideDetails') : t('repo.notice.details')}
                </Button>
              ) : null}
              {notice.onClose ? (
                <Button
                  size="small"
                  type="text"
                  icon={<CloseOutlined aria-hidden="true" />}
                  aria-label={t('repo.notice.close')}
                  onClick={notice.onClose}
                />
              ) : null}
            </div>
            {expanded && notice.details ? (
              <div className="dwp-repo-notice-details dwp-scroll">{notice.details}</div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
