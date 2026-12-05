import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from 'antd';
import {
  ArrowLeftOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  LayoutOutlined,
  MenuFoldOutlined,
} from '@ant-design/icons';
import type { GitOperationRequest, GitStatus } from '@dwp/contracts';
import { getGitDiff, gitKeys, type GitOwner } from '../../api/git';
import { useContainerSize } from '../../design-system';
import { useT } from '../../i18n';
import { ChangesPanel } from './ChangesPanel';
import { CommitPanel } from './CommitPanel';
import { DiffPanel } from './DiffPanel';
import { CHANGE_AREA_ORDER, resolveSelection } from './changes-model';
import { entryKey, groupStatus, type ChangeArea, type ChangeEntry } from './git-model';
import { PaneToggle } from './panes/PaneToggle';
import { usePaneVisibility } from './panes/pane-prefs';
import { SplitPanes } from './panes/SplitPanes';
import type { GitActions } from './useGitAction';
import './repositories.css';

/** Below this container width the tab shows one pane at a time with a Back button (§D6). */
export const SINGLE_PANE_BELOW = 900;

type Selection = { area: ChangeArea; path: string };

/**
 * Tab "Thay đổi": the file list with the commit dock on the left, a wide diff that fills the
 * height on the right. Either pane can be hidden; "phóng to" hides the list so the diff takes the
 * whole width (Esc brings it back).
 */
export function ChangesTab({
  target,
  status,
  actions,
  onDestructive,
  onOpenConflicts,
}: {
  target: GitOwner;
  status: GitStatus;
  actions: GitActions;
  onDestructive: (request: GitOperationRequest) => void;
  onOpenConflicts?: (() => void) | undefined;
}) {
  const { t } = useT();
  const rootRef = useRef<HTMLDivElement>(null);
  const { width } = useContainerSize(rootRef);
  const single = width > 0 && width < SINGLE_PANE_BELOW;
  const { isShown, setShown } = usePaneVisibility('changes');
  const filesShown = isShown('files');
  const diffShown = isShown('diff');
  const [selection, setSelection] = useState<Selection | null>(null);
  const [stage, setStage] = useState<'list' | 'diff'>('list');

  const grouped = groupStatus(status);
  const all = CHANGE_AREA_ORDER.flatMap((area) => grouped[area]);
  const resolved = resolveSelection(grouped, selection);
  // A wide diff pane with nothing in it is a waste: show the first file until the user picks one.
  const selected: ChangeEntry | null = resolved ?? (single ? null : (all[0] ?? null));
  const selectedKey = selected ? entryKey(selected) : null;

  // The diff of the files next to the selected one is warm before the user steps to them.
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!selected) return;
    const at = all.findIndex((entry) => entryKey(entry) === entryKey(selected));
    const timer = window.setTimeout(() => {
      for (const near of [all[at + 1], all[at - 1]]) {
        if (!near) continue;
        const staged = near.area === 'staged';
        const untracked = near.area === 'untracked';
        void queryClient.prefetchQuery({
          queryKey: gitKeys.diff(target, near.path, staged, untracked),
          queryFn: () => getGitDiff(target, near.path, staged, untracked),
          staleTime: 30_000,
        });
      }
    }, 150);
    return () => window.clearTimeout(timer);
    // `all` is rebuilt every render; the selection and the list size are what matter.
  }, [selectedKey, all.length, queryClient, target]);

  const select = (entry: ChangeEntry) => setSelection({ area: entry.area, path: entry.path });
  const step = (direction: 1 | -1) => {
    if (all.length === 0) return;
    const at = selected ? all.findIndex((entry) => entryKey(entry) === entryKey(selected)) : -1;
    const next = all[(at + direction + all.length) % all.length];
    if (next) select(next);
  };
  const focusDiff = () => {
    if (single) setStage('diff');
    else rootRef.current?.querySelector<HTMLElement>('.dwp-diff')?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape' || single || filesShown) return;
    const element = event.target as HTMLElement;
    if (element.closest('.ant-popover, .ant-modal, input, textarea')) return;
    setShown('files', true);
    event.preventDefault();
  };

  const maximised = !filesShown && diffShown;
  const toolbarEnd = (
    <span className="dwp-pane-toggles" role="group" aria-label={t('repo.panes.group')}>
      <PaneToggle
        label={t('repo.panes.hideFiles')}
        pressed
        icon={<MenuFoldOutlined aria-hidden="true" />}
        disabled={!diffShown}
        onToggle={() => setShown('files', false)}
      />
      <PaneToggle
        label={diffShown ? t('repo.panes.hideDiff') : t('repo.panes.showDiff')}
        pressed={diffShown}
        icon={<LayoutOutlined aria-hidden="true" />}
        disabled={!filesShown}
        onToggle={() => setShown('diff', !diffShown)}
      />
    </span>
  );

  const files = (
    <div className="dwp-changes-files">
      <ChangesPanel
        target={target}
        status={status}
        selectedKey={selectedKey}
        onSelect={(entry) => {
          select(entry);
          if (single) setStage('diff');
        }}
        actions={actions}
        onDestructive={onDestructive}
        onOpenConflicts={onOpenConflicts}
        onFocusDiff={focusDiff}
        toolbarEnd={single ? undefined : toolbarEnd}
      />
      <CommitPanel
        target={target}
        status={status}
        actions={actions}
        onDestructive={onDestructive}
      />
    </div>
  );

  const diff = (
    <DiffPanel
      target={target}
      entry={selected}
      onFileStep={step}
      toolbar={
        single ? (
          <Button
            size="small"
            icon={<ArrowLeftOutlined aria-hidden="true" />}
            onClick={() => setStage('list')}
          >
            {t('repo.panes.backToList')}
          </Button>
        ) : (
          <PaneToggle
            label={maximised ? t('repo.diff.restore') : t('repo.diff.maximize')}
            pressed={maximised}
            icon={
              maximised ? (
                <FullscreenExitOutlined aria-hidden="true" />
              ) : (
                <FullscreenOutlined aria-hidden="true" />
              )
            }
            onToggle={() => setShown('files', maximised)}
          />
        )
      }
    />
  );

  return (
    <div ref={rootRef} className="dwp-changes-tab" onKeyDown={onKeyDown}>
      {single ? (
        stage === 'list' ? (
          files
        ) : (
          diff
        )
      ) : (
        <SplitPanes
          key="changes"
          storageKey="repo.changes"
          panes={[
            {
              id: 'files',
              label: t('repo.panes.files'),
              node: files,
              hidden: !filesShown,
              min: 240,
              initial: 0.3,
            },
            { id: 'diff', label: t('repo.panes.diff'), node: diff, hidden: !diffShown, min: 320 },
          ]}
        />
      )}
    </div>
  );
}
