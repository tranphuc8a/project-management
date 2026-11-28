import type { ReactNode } from 'react';
import { Alert, Typography } from 'antd';
import type { RepoFailure } from './repo-model';

/** Label, control, hint and inline error of one form field; the control gets `aria-*` from here. */
export function Field({
  id,
  label,
  help,
  error,
  required = false,
  children,
}: {
  id: string;
  label: string;
  help?: ReactNode;
  error?: string | undefined;
  required?: boolean;
  children: (aria: {
    id: string;
    'aria-invalid': boolean;
    'aria-describedby': string | undefined;
    'aria-required': boolean;
  }) => ReactNode;
}) {
  const describedBy =
    [error ? `${id}-error` : null, help ? `${id}-help` : null].filter(Boolean).join(' ') ||
    undefined;
  return (
    <div className="dwp-repo-field">
      <label htmlFor={id} className="dwp-git-label">
        {label}
        {required ? <span aria-hidden="true"> *</span> : null}
      </label>
      {children({
        id,
        'aria-invalid': Boolean(error),
        'aria-describedby': describedBy,
        'aria-required': required,
      })}
      {error ? (
        <Typography.Text type="danger" id={`${id}-error`}>
          {error}
        </Typography.Text>
      ) : null}
      {help ? (
        <Typography.Text type="secondary" id={`${id}-help`} className="dwp-repo-help">
          {help}
        </Typography.Text>
      ) : null}
    </div>
  );
}

/** A failed request in words, with what to do about it and git's own output. */
export function RepoFailureAlert({
  failure,
  onClose,
}: {
  failure: RepoFailure;
  onClose?: () => void;
}) {
  return (
    <Alert
      type="error"
      showIcon
      role="alert"
      closable={onClose ? { onClose } : false}
      title={failure.title}
      description={
        <>
          <p className="dwp-git-alert-text">{failure.description}</p>
          {failure.hint ? <p className="dwp-git-alert-text">{failure.hint}</p> : null}
          {failure.stderr ? <pre className="dwp-git-stderr">{failure.stderr}</pre> : null}
        </>
      }
    />
  );
}
