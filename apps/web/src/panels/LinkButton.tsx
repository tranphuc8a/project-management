import type { MouseEvent } from 'react';
import { Button, type ButtonProps } from 'antd';
import { navigateTo } from '../shell/navigation';

type Props = Omit<ButtonProps, 'href' | 'onClick' | 'htmlType'> & { to: string };

/**
 * A button that is a real link (`<a href>`): a plain click navigates inside the app, a modified
 * click (new tab/window) is left to the browser.
 */
export function LinkButton({ to, children, ...rest }: Props) {
  const handle = (event: MouseEvent<HTMLElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    navigateTo(to);
  };
  return (
    <Button {...rest} href={to} onClick={handle}>
      {children}
    </Button>
  );
}
