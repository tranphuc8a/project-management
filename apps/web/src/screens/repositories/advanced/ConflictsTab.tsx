import { useEffect, useId, useMemo, useState } from 'react';
import { translateSideLabel } from '../git-consequences';
import { App as AntdApp, Alert, Button, Input, Modal, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import type { GitConflictFile, GitConflicts } from '@dwp/contracts';
import { getConflicts, gitAdvancedKeys, resolveConflictGit } from '../../../api/git-advanced';
import type { GitTarget } from '../../../api/git-target';
import { EmptyState, ErrorState, LoadingState } from '../../../design-system';
import { labelTable, useT } from '../../../i18n';
import { registerNavigationGuard } from '../../../shell/navigation';
import { describeGitError } from '../git-model';
import { GitFailureAlert } from '../GitFailureAlert';
import { conflictKindText, stepText, type AdvancedTabProps } from './advanced-model';
import {
  canEditManually,
  canMarkResolved,
  findConflictMarkers,
  markLines,
  markerText,
  pickLabel,
  sideUnavailable,
  type SideKey,
} from './conflict-model';
import { ConsequenceDialog } from './AdvancedShared';
import { RepoStateBanner } from './RepoStateBanner';
import { useAdvancedAction } from './useAdvancedAction';
import './advanced.css';

const SIDE_TITLES = labelTable<SideKey>({
  base: 'adv.side.base',
  ours: 'adv.side.ours',
  theirs: 'adv.side.theirs',
});

/**
 * Text-level three-way conflict resolver: the conflicted files, and for the selected one the base,
 * ours and theirs side by side plus the result. Choose ours, theirs or edit by hand; a file is only
 * marked resolved when no conflict markers remain (unless explicitly confirmed). Nothing here ever
 * aborts: Skip and Abort live in the state banner with their consequences stated.
 */
export function ConflictsTab({ target }: AdvancedTabProps) {
  const { t } = useT();
  const conflicts = useQuery({
    queryKey: gitAdvancedKeys.conflicts(target),
    queryFn: () => getConflicts(target),
  });
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  /** Unsaved manual edits, kept per file so switching files never loses them. */
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [leaving, setLeaving] = useState<{ stay: () => void; leave: () => void } | null>(null);

  const files = useMemo(() => conflicts.data?.files ?? [], [conflicts.data]);
  const dirtyPaths = useMemo(
    () =>
      Object.keys(drafts).filter((path) => {
        const file = files.find((item) => item.path === path);
        return file !== undefined && drafts[path] !== (file.merged.content ?? '');
      }),
    [drafts, files],
  );
  const dirty = dirtyPaths.length > 0;

  useEffect(() => {
    if (!dirty) return undefined;
    const handler = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  useEffect(() => {
    if (!dirty) return undefined;
    return registerNavigationGuard(
      () =>
        new Promise<boolean>((resolve) => {
          setLeaving({ leave: () => resolve(true), stay: () => resolve(false) });
        }),
    );
  }, [dirty]);

  useEffect(() => {
    if (files.length === 0) {
      if (selectedPath !== null) setSelectedPath(null);
      return;
    }
    if (!selectedPath || !files.some((file) => file.path === selectedPath)) {
      setSelectedPath(files[0]?.path ?? null);
    }
  }, [files, selectedPath]);

  const selected = files.find((file) => file.path === selectedPath) ?? null;
  const data = conflicts.data;

  return (
    <div className="dwp-adv-tab">
      {/* Already on the Conflicts tab: the banner needs no link to it. */}
      <RepoStateBanner target={target} />
      {conflicts.isPending ? (
        <LoadingState label={t('adv.conflicts.loading')} />
      ) : conflicts.isError ? (
        <ErrorState
          title={t('adv.conflicts.error')}
          description={describeGitError(conflicts.error).description}
          onRetry={() => void conflicts.refetch()}
        />
      ) : data && data.count === 0 ? (
        <EmptyState
          compact
          title={t('adv.conflicts.none')}
          description={
            data.repoState.state === 'idle'
              ? t('adv.conflicts.noneIdle')
              : t('adv.conflicts.noneResolved')
          }
        />
      ) : data ? (
        <>
          <ProgressLine data={data} unresolved={files.length} />
          <div className="dwp-adv-split is-conflicts">
            <nav className="dwp-adv-left" aria-label={t('adv.conflicts.filesAria')}>
              <ul className="dwp-adv-conflict-list">
                {files.map((file) => (
                  <li key={file.path}>
                    <button
                      type="button"
                      className={`dwp-adv-file${file.path === selectedPath ? ' is-selected' : ''}`}
                      aria-current={file.path === selectedPath ? 'true' : undefined}
                      onClick={() => setSelectedPath(file.path)}
                    >
                      <span className="dwp-adv-kind is-conflict" aria-hidden="true">
                        !
                      </span>
                      <span className="dwp-adv-file-path">{file.path}</span>
                      <span className="dwp-adv-kind-label">
                        {conflictKindText[file.kind]} ({file.code})
                        {dirtyPaths.includes(file.path) ? t('adv.conflicts.unsavedDraft') : ''}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {data.count > files.length ? (
                <Typography.Text type="secondary">
                  {t('adv.conflicts.shown', { shown: files.length, count: data.count })}
                </Typography.Text>
              ) : null}
            </nav>
            <div className="dwp-adv-right">
              {selected ? (
                <ConflictResolver
                  key={selected.path}
                  target={target}
                  file={selected}
                  data={data}
                  draft={drafts[selected.path]}
                  onDraft={(value) =>
                    setDrafts((current) => {
                      const next = { ...current };
                      if (value === undefined) delete next[selected.path];
                      else next[selected.path] = value;
                      return next;
                    })
                  }
                />
              ) : null}
            </div>
          </div>
        </>
      ) : null}
      <Modal
        open={leaving !== null}
        title={t('adv.conflicts.leaveTitle')}
        onCancel={() => {
          leaving?.stay();
          setLeaving(null);
        }}
        mask={{ closable: false }}
        footer={
          <>
            <Button
              autoFocus
              onClick={() => {
                leaving?.stay();
                setLeaving(null);
              }}
            >
              {t('adv.conflicts.stay')}
            </Button>
            <Button
              danger
              type="primary"
              onClick={() => {
                leaving?.leave();
                setLeaving(null);
              }}
            >
              {t('adv.conflicts.leave')}
            </Button>
          </>
        }
      >
        <p>{t('adv.conflicts.leaveHint')}</p>
        <ul className="dwp-git-file-list" aria-label={t('adv.conflicts.draftFilesAria')}>
          {dirtyPaths.map((path) => (
            <li key={path}>
              <code>{path}</code>
            </li>
          ))}
        </ul>
      </Modal>
    </div>
  );
}

function ProgressLine({ data, unresolved }: { data: GitConflicts; unresolved: number }) {
  const { t } = useT();
  const step = stepText(data.repoState);
  return (
    <Typography.Text role="status">
      {t('adv.conflicts.progress', {
        count: data.count,
        shown: unresolved !== data.count ? t('adv.conflicts.progressShown', { n: unresolved }) : '',
        step: step
          ? t('adv.conflicts.progressStep', {
              noun: t(data.repoState.state === 'rebasing' ? 'adv.noun.rebasing' : 'adv.noun.idle'),
              step,
            })
          : '',
        ours: translateSideLabel(data.repoState.oursLabel),
        theirs: translateSideLabel(data.repoState.theirsLabel),
      })}
    </Typography.Text>
  );
}

function SidePane({ file, sideKey }: { file: GitConflictFile; sideKey: SideKey }) {
  const { t } = useT();
  const data = file[sideKey];
  const unavailable = sideUnavailable(data);
  return (
    <div className="dwp-adv-side">
      <Typography.Text strong>{SIDE_TITLES[sideKey]}</Typography.Text>
      {unavailable ? (
        <Typography.Text type="secondary">{unavailable}</Typography.Text>
      ) : (
        <pre
          className="dwp-adv-pre"
          tabIndex={0}
          aria-label={t('adv.conflicts.sideContent', {
            side: SIDE_TITLES[sideKey],
            path: file.path,
          })}
        >
          {data.content}
        </pre>
      )}
      {data.truncated ? (
        <Typography.Text type="warning">{t('adv.conflicts.sideTruncated')}</Typography.Text>
      ) : null}
    </div>
  );
}

function ConflictResolver({
  target,
  file,
  data,
  draft,
  onDraft,
}: {
  target: GitTarget;
  file: GitConflictFile;
  data: GitConflicts;
  draft: string | undefined;
  onDraft: (value: string | undefined) => void;
}) {
  const { t } = useT();
  const id = useId();
  const { message } = AntdApp.useApp();
  const actions = useAdvancedAction(target);
  const [pick, setPick] = useState<'ours' | 'theirs' | null>(null);
  const editable = canEditManually(file);
  const editing = draft !== undefined;
  const text = draft ?? '';
  const markers = useMemo(() => (editing ? findConflictMarkers(text) : []), [editing, text]);
  const marked = useMemo(() => (editing ? markLines(text) : []), [editing, text]);
  // The server refuses leftover markers (CONFLICT_MARKERS_REMAIN): the button waits for a clean text.
  const gate = canMarkResolved(text, false);

  const resolve = async (
    label: string,
    request: Parameters<typeof resolveConflictGit>[1],
    done?: () => void,
  ) => {
    const result = await actions.run(label, () => resolveConflictGit(target, request));
    if (result) {
      done?.();
      void message.success(t('adv.conflicts.resolved', { path: file.path }));
    }
  };

  const takeSide = (side: 'ours' | 'theirs') =>
    resolve(side, { path: file.path, resolution: side, markResolved: true }, () =>
      onDraft(undefined),
    );
  // Taking a side replaces the file: with a manual draft open (or text saved with "save only") that
  // would silently throw the user's edits away, so it asks first.
  const choose = (side: 'ours' | 'theirs') => {
    if (editing) setPick(side);
    else void takeSide(side);
  };

  return (
    <section
      className="dwp-adv-detail"
      aria-label={t('adv.conflicts.resolveAria', { path: file.path })}
    >
      <Typography.Title level={3} className="dwp-adv-panel-title">
        {file.path}
      </Typography.Title>
      <Typography.Text type="secondary">
        {t('adv.conflicts.kindSides', {
          kind: conflictKindText[file.kind],
          code: file.code,
          ours: translateSideLabel(data.repoState.oursLabel),
          theirs: translateSideLabel(data.repoState.theirsLabel),
        })}
      </Typography.Text>
      <div className="dwp-adv-sides">
        <SidePane file={file} sideKey="base" />
        <SidePane file={file} sideKey="ours" />
        <SidePane file={file} sideKey="theirs" />
      </div>

      <div className="dwp-adv-actions">
        <Button
          disabled={actions.busy}
          loading={actions.pending === 'ours'}
          onClick={() => choose('ours')}
        >
          {pickLabel(file, 'ours')}
        </Button>
        <Button
          disabled={actions.busy}
          loading={actions.pending === 'theirs'}
          onClick={() => choose('theirs')}
        >
          {pickLabel(file, 'theirs')}
        </Button>
        {!editing ? (
          <Button
            type="primary"
            disabled={!editable || actions.busy}
            onClick={() => {
              onDraft(file.merged.content ?? '');
            }}
          >
            {t('adv.conflicts.edit')}
          </Button>
        ) : null}
        {!editable ? (
          <Typography.Text type="secondary" className="dwp-adv-hint">
            {t('adv.conflicts.notEditable')}
          </Typography.Text>
        ) : null}
      </div>

      {editing ? (
        <div className="dwp-adv-form">
          <label htmlFor={`${id}-result`}>{t('adv.conflicts.result')}</label>
          <Input.TextArea
            id={`${id}-result`}
            className="dwp-adv-editor"
            spellCheck={false}
            autoSize={{ minRows: 8, maxRows: 24 }}
            value={text}
            onChange={(event) => onDraft(event.target.value)}
          />
          {markers.length > 0 ? (
            <Alert
              type="warning"
              showIcon
              role="alert"
              title={t('adv.conflicts.markersLeft', { n: markers.length })}
              description={t('adv.conflicts.markersHint', {
                lines: markers.map((marker) => marker.line).join(', '),
              })}
            />
          ) : (
            <Typography.Text role="status" type="secondary">
              {t('adv.conflicts.markersClear')}
            </Typography.Text>
          )}
          <details className="dwp-adv-preview">
            <summary>{t('adv.conflicts.preview')}</summary>
            <pre className="dwp-adv-pre" tabIndex={0} aria-label={t('adv.conflicts.previewAria')}>
              {marked.map((line) => (
                <span
                  key={line.no}
                  className={`dwp-adv-pline${line.marker ? ' is-marker' : ''}${line.region ? ` is-${line.region}` : ''}`}
                >
                  <span className="dwp-adv-pno" aria-hidden="true">
                    {line.no}
                  </span>
                  <span className="dwp-adv-ptag" aria-hidden="true">
                    {line.marker
                      ? '!'
                      : line.region === 'ours'
                        ? 'O'
                        : line.region === 'theirs'
                          ? 'T'
                          : line.region === 'base'
                            ? 'B'
                            : ' '}
                  </span>
                  {line.marker ? (
                    <span className="dwp-visually-hidden">
                      {t('adv.conflicts.markerLine', { marker: markerText[line.marker] })}
                    </span>
                  ) : null}
                  {line.text}
                  {'\n'}
                </span>
              ))}
            </pre>
          </details>
          <div className="dwp-adv-actions">
            <Button
              type="primary"
              disabled={!gate.ok || actions.busy}
              loading={actions.pending === 'manual'}
              onClick={() =>
                void resolve(
                  'manual',
                  { path: file.path, resolution: 'manual', content: text, markResolved: true },
                  () => onDraft(undefined),
                )
              }
            >
              {t('adv.conflicts.markResolved')}
            </Button>
            <Button
              disabled={actions.busy}
              onClick={() =>
                void resolve(
                  'save',
                  { path: file.path, resolution: 'manual', content: text, markResolved: false },
                  () => undefined,
                )
              }
            >
              {t('adv.conflicts.saveOnly')}
            </Button>
            <Button disabled={actions.busy} onClick={() => onDraft(undefined)}>
              {t('adv.conflicts.discard')}
            </Button>
          </div>
        </div>
      ) : null}
      {actions.failure ? (
        <GitFailureAlert failure={actions.failure} onClose={actions.clear} />
      ) : null}
      <ConsequenceDialog
        open={pick !== null}
        title={t('adv.conflicts.pickTitle', { path: file.path, side: pick ?? '' })}
        confirmLabel={t('adv.conflicts.pickConfirm', { side: pick ?? '' })}
        busy={actions.busy}
        consequences={[
          t('adv.conflicts.pickLoses1'),
          t('adv.conflicts.pickLoses2'),
          t('adv.conflicts.pickLoses3'),
        ]}
        onCancel={() => setPick(null)}
        onConfirm={() => {
          const side = pick;
          setPick(null);
          if (side) void takeSide(side);
        }}
      />
    </section>
  );
}
