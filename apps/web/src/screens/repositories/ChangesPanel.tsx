import { Button, Typography } from 'antd';
import type { GitStatus } from '@dwp/contracts';
import { stageGitPaths, unstageGitPaths, type GitOwner } from '../../api/git';
import {
  areaTitles,
  changeKindLabels,
  changeKindLetters,
  entryKey,
  groupStatus,
  pathsToStage,
  pathsToUnstage,
  type ChangeArea,
  type ChangeEntry,
} from './git-model';
import type { GitActions } from './useGitAction';
import './repositories.css';

type Props = {
  target: GitOwner;
  status: GitStatus;
  selectedKey: string | null;
  onSelect: (entry: ChangeEntry) => void;
  actions: GitActions;
  /** Opens the describe → confirm flow for a destructive operation. */
  onDestructive: (request: import('@dwp/contracts').GitOperationRequest) => void;
  /** Opens the conflict tab (advanced Git); without it conflicts are only reported. */
  onOpenConflicts?: (() => void) | undefined;
};

const AREA_ORDER: ChangeArea[] = ['conflict', 'staged', 'unstaged', 'untracked'];

/** Changed files by area with stage/unstage per file and for all; discards go through confirmation. */
export function ChangesPanel({
  target,
  status,
  selectedKey,
  onSelect,
  actions,
  onDestructive,
  onOpenConflicts,
}: Props) {
  const grouped = groupStatus(status);
  const toStage = pathsToStage(grouped);
  const toUnstage = pathsToUnstage(grouped);
  const busy = actions.busy;

  const fileActions = (entry: ChangeEntry) => {
    if (entry.area === 'conflict') {
      return onOpenConflicts ? (
        <Button
          size="small"
          onClick={onOpenConflicts}
          aria-label={`Giải quyết xung đột ${entry.path}`}
        >
          Giải quyết…
        </Button>
      ) : (
        <Typography.Text type="secondary">Giải quyết xung đột bên ngoài</Typography.Text>
      );
    }
    return (
      <span className="dwp-pp-actions">
        {entry.area === 'staged' ? (
          <Button
            size="small"
            disabled={busy}
            aria-label={`Bỏ stage ${entry.path}`}
            onClick={() => void actions.run('unstage', () => unstageGitPaths(target, [entry.path]))}
          >
            Bỏ stage
          </Button>
        ) : (
          <Button
            size="small"
            disabled={busy}
            aria-label={`Stage ${entry.path}`}
            onClick={() => void actions.run('stage', () => stageGitPaths(target, [entry.path]))}
          >
            Stage
          </Button>
        )}
        {entry.area === 'unstaged' ? (
          <Button
            size="small"
            danger
            disabled={busy}
            aria-label={`Bỏ thay đổi của ${entry.path}`}
            onClick={() => onDestructive({ operation: 'discardChanges', paths: [entry.path] })}
          >
            Bỏ thay đổi…
          </Button>
        ) : null}
        {entry.area === 'untracked' ? (
          <Button
            size="small"
            danger
            disabled={busy}
            aria-label={`Xóa file chưa theo dõi ${entry.path}`}
            onClick={() => onDestructive({ operation: 'cleanUntracked', paths: [entry.path] })}
          >
            Xóa file…
          </Button>
        ) : null}
      </span>
    );
  };

  return (
    <section className="dwp-project-panel" aria-labelledby="git-changes-heading">
      <div className="dwp-project-form-row">
        <Typography.Title level={2} id="git-changes-heading" className="dwp-project-section-title">
          Thay đổi ({grouped.total})
        </Typography.Title>
        <span className="dwp-projects-toolbar-spacer" />
        <Button
          type="primary"
          disabled={busy || toStage.length === 0}
          loading={actions.pending === 'stage-all'}
          onClick={() => void actions.run('stage-all', () => stageGitPaths(target, toStage))}
        >
          Stage tất cả ({toStage.length})
        </Button>
        <Button
          disabled={busy || toUnstage.length === 0}
          loading={actions.pending === 'unstage-all'}
          onClick={() => void actions.run('unstage-all', () => unstageGitPaths(target, toUnstage))}
        >
          Bỏ stage tất cả ({toUnstage.length})
        </Button>
      </div>

      {grouped.total === 0 ? (
        <Typography.Text type="secondary" role="status">
          Working tree sạch: không có thay đổi nào.
        </Typography.Text>
      ) : (
        AREA_ORDER.filter((area) => grouped[area].length > 0).map((area) => (
          <div key={area} className="dwp-git-group">
            <Typography.Title level={3} className="dwp-git-group-title" id={`git-area-${area}`}>
              {areaTitles[area]} ({grouped[area].length})
            </Typography.Title>
            <ul className="dwp-git-files" aria-labelledby={`git-area-${area}`}>
              {grouped[area].map((entry) => {
                const key = entryKey(entry);
                const selected = key === selectedKey;
                return (
                  <li key={key} className={`dwp-git-file${selected ? ' is-selected' : ''}`}>
                    <button
                      type="button"
                      className="dwp-git-file-button"
                      aria-current={selected ? 'true' : undefined}
                      onClick={() => onSelect(entry)}
                    >
                      <span className="dwp-visually-hidden">Xem diff </span>
                      <span className="dwp-git-kind" aria-hidden="true">
                        {changeKindLetters[entry.kind]}
                      </span>
                      <span className="dwp-git-path">
                        {entry.originalPath ? `${entry.originalPath} → ` : ''}
                        {entry.path}
                      </span>
                      <span className="dwp-git-kind-label">
                        {changeKindLabels[entry.kind]}
                        {entry.code ? ` (${entry.code})` : ''}
                      </span>
                    </button>
                    {fileActions(entry)}
                  </li>
                );
              })}
            </ul>
          </div>
        ))
      )}
      {grouped.conflict.length > 0 ? (
        <Typography.Text type="secondary">
          {onOpenConflicts
            ? 'File xung đột chặn commit cho đến khi bạn giải quyết chúng ở tab Xung đột.'
            : 'File xung đột chặn commit cho đến khi bạn sửa chúng ngoài portal rồi stage lại.'}
        </Typography.Text>
      ) : null}
    </section>
  );
}
