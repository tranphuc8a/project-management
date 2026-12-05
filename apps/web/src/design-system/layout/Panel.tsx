import { useId, type ReactNode } from 'react';
import './layout.css';

export type PanelProps = {
  title?: ReactNode;
  /** Level of the section heading; the page's h1 is the PageBar, so sections start at 2. */
  headingLevel?: 2 | 3 | 4;
  /** Right-aligned controls of the section header. */
  actions?: ReactNode;
  /**
   * `plain` separates sections with a rule (no nested cards); `card` keeps the framed look the
   * screens used before the unification and is what the legacy classes map to.
   */
  variant?: 'plain' | 'card';
  /** Without padding the content touches the edges (tables, lists that own their rows). */
  flush?: boolean;
  className?: string;
  id?: string;
  children: ReactNode;
};

/**
 * One section frame for the whole app. It replaces `dwp-project-panel` and `dwp-exec-panel`,
 * which were the same rule written twice (those class names still resolve to it in layout.css
 * until each screen has moved over).
 */
export function Panel({
  title,
  headingLevel = 2,
  actions,
  variant = 'plain',
  flush = false,
  className,
  id,
  children,
}: PanelProps) {
  const headingId = useId();
  const Heading = `h${headingLevel}` as 'h2' | 'h3' | 'h4';
  const classes = ['dwp-panel', className].filter(Boolean).join(' ');
  return (
    <section
      className={classes}
      data-variant={variant}
      data-flush={flush || undefined}
      id={id}
      {...(title ? { 'aria-labelledby': headingId } : {})}
    >
      {title || actions ? (
        <div className="dwp-panel-head">
          {title ? (
            <Heading id={headingId} className="dwp-panel-title">
              {title}
            </Heading>
          ) : (
            <span />
          )}
          {actions ? <div className="dwp-panel-actions">{actions}</div> : null}
        </div>
      ) : null}
      <div className="dwp-panel-content">{children}</div>
    </section>
  );
}
