import type { AnchorHTMLAttributes, MouseEvent } from 'react';
import { navigateTo } from './navigation';

type AppLinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { to: string };

/**
 * A real `<a href>` that navigates inside the app on a plain click (history API, no reload) and
 * leaves modified clicks (new tab/window, download) to the browser.
 */
export function AppLink({ to, onClick, children, ...rest }: AppLinkProps) {
  const handle = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    navigateTo(to);
  };
  return (
    <a {...rest} href={to} onClick={handle}>
      {children}
    </a>
  );
}
