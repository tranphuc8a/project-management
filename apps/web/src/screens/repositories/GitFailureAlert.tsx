import { Alert } from 'antd';
import { useT } from '../../i18n';
import type { GitFailure } from './git-model';

/** The files involved and git's own message of a failure (the part that is too long for a strip). */
export function GitFailureDetails({ failure }: { failure: GitFailure }) {
  const { t } = useT();
  return (
    <>
      {failure.files.length > 0 ? (
        <ul
          className="dwp-git-file-list"
          aria-label={
            failure.kind === 'todo_invalid'
              ? t('git.failure.problems')
              : failure.kind === 'conflicts'
                ? t('git.failure.conflictFiles')
                : t('git.failure.dirtyFiles')
          }
        >
          {failure.files.map((file) => (
            <li key={file}>
              <code>{file}</code>
            </li>
          ))}
        </ul>
      ) : null}
      {failure.stderr ? <pre className="dwp-git-stderr">{failure.stderr}</pre> : null}
    </>
  );
}

/** A Git failure in words: what happened, the files involved, and git's own message. */
export function GitFailureAlert({
  failure,
  onClose,
}: {
  failure: GitFailure;
  onClose?: () => void;
}) {
  return (
    <Alert
      type={
        failure.kind === 'dirty' ||
        failure.kind === 'nothing_to_commit' ||
        failure.kind === 'conflicts' ||
        failure.kind === 'in_progress'
          ? 'warning'
          : 'error'
      }
      showIcon
      closable={onClose ? { onClose } : false}
      title={failure.title}
      role="alert"
      description={
        <>
          <p className="dwp-git-alert-text">{failure.description}</p>
          <GitFailureDetails failure={failure} />
        </>
      }
    />
  );
}
