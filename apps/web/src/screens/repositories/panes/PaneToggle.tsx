import type { ReactNode } from 'react';
import { Button, Tooltip } from 'antd';

/** A small icon button that shows or hides a pane; `pressed` = the pane is shown. */
export function PaneToggle({
  label,
  pressed,
  icon,
  onToggle,
  disabled,
}: {
  label: string;
  pressed: boolean;
  icon: ReactNode;
  onToggle: () => void;
  disabled?: boolean;
}) {
  return (
    <Tooltip title={label}>
      <Button
        size="small"
        type={pressed ? 'default' : 'text'}
        className="dwp-pane-toggle"
        aria-pressed={pressed}
        aria-label={label}
        disabled={disabled ?? false}
        icon={icon}
        onClick={onToggle}
      />
    </Tooltip>
  );
}
