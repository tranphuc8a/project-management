import { Typography } from 'antd';
import type { ReactNode } from 'react';

export type PageHeaderProps = {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
};

export function PageHeader({ title, description, actions }: PageHeaderProps) {
  return (
    <header className="dwp-page-header">
      <div className="dwp-page-heading-copy">
        <Typography.Title level={1}>{title}</Typography.Title>
        {description ? <Typography.Text type="secondary">{description}</Typography.Text> : null}
      </div>
      {actions ? <div className="dwp-page-header-actions">{actions}</div> : null}
    </header>
  );
}
