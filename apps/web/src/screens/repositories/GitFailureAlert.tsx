import { Alert } from 'antd';
import type { GitFailure } from './git-model';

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
          {failure.files.length > 0 ? (
            <ul
              className="dwp-git-file-list"
              aria-label={
                failure.kind === 'todo_invalid'
                  ? 'Các điểm không hợp lệ'
                  : failure.kind === 'conflicts'
                    ? 'File xung đột'
                    : 'File có thay đổi chưa commit'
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
      }
    />
  );
}
