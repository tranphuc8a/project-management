import { useEffect, useRef, useState } from 'react';
import { LockOutlined, SaveOutlined, UndoOutlined } from '@ant-design/icons';
import { Alert, Button, Popconfirm, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ExternalEditorInfoDto, FileReadDto, FileWriteResultDto } from '@dwp/contracts';
import { fileKeys, readFile, writeFile } from '../../api/files';
import { EmptyState, ErrorState, LoadingState } from '../../design-system';
import { useT } from '../../i18n';
import { formatTimestamp } from '../environments/env-model';
import { BackupsList } from './BackupsList';
import { ConflictDialog } from './ConflictDialog';
import { EditorOpenControl } from './EditorOpenControl';
import {
  conflictFromError,
  describeFileError,
  formatSize,
  isDirty,
  isGitPath,
  lineCount,
  lineNumbers,
  lineRange,
  type ConflictInfo,
} from './files-model';

type Props = {
  projectId: string;
  path: string;
  /** Creating a file that does not exist yet (saves with `etag: null`). */
  isNew: boolean;
  /** Line to show (from a content-search hit). */
  line: number | null;
  editors: readonly ExternalEditorInfoDto[];
  editorsLoading: boolean;
  onDirtyChange: (dirty: boolean) => void;
};

type Baseline = { content: string; etag: string | null; mtimeMs: number | null; size: number };

const emptyBaseline: Baseline = { content: '', etag: null, mtimeMs: null, size: 0 };

function fromRead(data: FileReadDto): Baseline {
  return { content: data.content, etag: data.etag, mtimeMs: data.mtimeMs, size: data.size };
}

function fromWrite(result: FileWriteResultDto, content: string): Baseline {
  return { content, etag: result.etag, mtimeMs: result.mtimeMs, size: result.size };
}

/**
 * Plain text editor of one file: line-number gutter, save with the etag the edit started from
 * (a 409 opens the conflict dialog and writes nothing), recoverable copies, external editor.
 */
export function EditorPanel({
  projectId,
  path,
  isNew,
  line,
  editors,
  editorsLoading,
  onDirtyChange,
}: Props) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const gutterRef = useRef<HTMLPreElement>(null);
  const [baseline, setBaseline] = useState<Baseline>(emptyBaseline);
  const [draft, setDraft] = useState('');
  const [readOnlyServer, setReadOnlyServer] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [conflict, setConflict] = useState<ConflictInfo | null>(null);

  const read = useQuery({
    queryKey: fileKeys.content(projectId, path),
    queryFn: () => readFile(projectId, path),
    enabled: !isNew,
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
  });

  // A (re)load replaces both the baseline and the draft; saving only moves the baseline.
  useEffect(() => {
    if (!read.data) return;
    setBaseline(fromRead(read.data));
    setDraft(read.data.content);
    setReadOnlyServer(read.data.readOnly);
  }, [read.data]);

  const readOnly = readOnlyServer || isGitPath(path);
  const dirty = isDirty(baseline.content, draft);
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  // Show the searched line: select it and bring it into view (line height is fixed by the CSS).
  useEffect(() => {
    const textarea = textareaRef.current;
    if (!line || !textarea || !read.data) return;
    const { start, end } = lineRange(read.data.content, line);
    textarea.focus({ preventScroll: true });
    textarea.setSelectionRange(start, end);
    const lineHeight = Number.parseFloat(getComputedStyle(textarea).lineHeight) || 20;
    textarea.scrollTop = Math.max(0, (line - 3) * lineHeight);
    if (gutterRef.current) gutterRef.current.scrollTop = textarea.scrollTop;
  }, [line, read.data]);

  const save = useMutation({
    // The content travels with the request: the saved baseline is what was sent, not the draft
    // as it is when the answer arrives.
    mutationFn: (variables: { etag: string | null; content: string }) =>
      writeFile(projectId, { path, content: variables.content, etag: variables.etag }),
    onSuccess: (result, variables) => {
      setBaseline(fromWrite(result, variables.content));
      setConflict(null);
      setSaved(
        result.changed
          ? result.backup
            ? t('files.editor.savedBackup')
            : t('files.editor.saved')
          : t('files.editor.unchanged'),
      );
      void queryClient.invalidateQueries({ queryKey: fileKeys.backups(projectId, path) });
      void queryClient.invalidateQueries({ queryKey: ['files', 'listing', projectId] });
    },
    onError: (error) => {
      setSaved(null);
      const found = conflictFromError(error);
      if (found) setConflict({ ...found, path: found.path || path });
    },
  });

  const trySave = () => {
    if (readOnly || !dirty || save.isPending) return;
    setSaved(null);
    save.mutate({ etag: baseline.etag, content: draft });
  };

  /** Re-reads the disk and adopts it (refetch alone would keep an equal object and the draft). */
  const adoptDisk = async () => {
    const result = await read.refetch();
    if (result.data) {
      setBaseline(fromRead(result.data));
      setDraft(result.data.content);
      setReadOnlyServer(result.data.readOnly);
    }
  };

  const reloadFromDisk = () => {
    setConflict(null);
    setSaved(null);
    save.reset();
    void adoptDisk();
  };

  const onRestored = () => {
    setSaved(t('files.editor.restored'));
    void adoptDisk();
  };

  if (!isNew && read.isPending) return <LoadingState label={t('files.editor.opening', { path })} />;
  if (!isNew && read.isError) {
    const failure = describeFileError(read.error);
    return (
      <section className="dwp-exec-panel dwp-files-editor" aria-labelledby="files-editor-heading">
        <Typography.Title level={2} id="files-editor-heading" className="dwp-exec-heading">
          {path}
        </Typography.Title>
        <div data-failure-kind={failure.kind} className={`dwp-files-failure is-${failure.kind}`}>
          <ErrorState
            title={failure.title}
            description={failure.description}
            {...(failure.kind === 'other' || failure.kind === 'not-found'
              ? { onRetry: () => void read.refetch() }
              : {})}
          />
        </div>
        {failure.kind === 'binary' || failure.kind === 'too-large' ? (
          <EditorOpenControl
            projectId={projectId}
            path={path}
            line={null}
            editors={editors}
            loading={editorsLoading}
          />
        ) : null}
      </section>
    );
  }

  const lines = lineCount(draft);
  const saveError =
    save.isError && !conflictFromError(save.error) ? describeFileError(save.error) : null;

  return (
    <section className="dwp-exec-panel dwp-files-editor" aria-labelledby="files-editor-heading">
      <div className="dwp-files-editor-head">
        <Typography.Title level={2} id="files-editor-heading" className="dwp-exec-heading">
          {path}
          {isNew ? t('files.editor.newSuffix') : ''}
        </Typography.Title>
        <span className="dwp-files-editor-meta">
          {isNew
            ? t('files.editor.notOnDisk')
            : t('files.editor.sizeAndTime', {
                size: formatSize(baseline.size),
                time: formatTimestamp(baseline.mtimeMs),
              })}{' '}
          · {t('files.editor.lines', { n: lines })}
        </span>
      </div>

      {readOnly ? (
        <Alert
          type="info"
          showIcon
          icon={<LockOutlined aria-hidden="true" />}
          title={t('files.editor.gitTitle')}
          description={t('files.editor.gitDesc')}
        />
      ) : null}

      <div className="dwp-files-toolbar" role="group" aria-label={t('files.editor.toolbarAria')}>
        <Button
          type="primary"
          icon={<SaveOutlined aria-hidden="true" />}
          disabled={readOnly || !dirty}
          loading={save.isPending}
          onClick={trySave}
          aria-keyshortcuts="Control+S"
        >
          {t('files.editor.save')}
        </Button>
        <Popconfirm
          title={t('files.editor.discardTitle')}
          description={<span className="dwp-ws-confirm">{t('files.editor.discardBody')}</span>}
          okText={t('files.editor.discardOk')}
          cancelText={t('files.editor.discardCancel')}
          disabled={!dirty}
          onConfirm={() => {
            setDraft(baseline.content);
            setSaved(null);
          }}
        >
          <Button icon={<UndoOutlined aria-hidden="true" />} disabled={!dirty}>
            {t('files.editor.undo')}
          </Button>
        </Popconfirm>
        {!isNew ? (
          <Popconfirm
            title={t('files.editor.reloadTitle')}
            description={
              <span className="dwp-ws-confirm">
                {dirty ? t('files.editor.reloadDirty') : t('files.editor.reloadClean')}
              </span>
            }
            okText={t('files.editor.reloadOk')}
            cancelText={t('files.btn.cancel')}
            onConfirm={reloadFromDisk}
          >
            <Button loading={read.isFetching && !read.isPending}>{t('files.editor.reload')}</Button>
          </Popconfirm>
        ) : null}
        <span className="dwp-files-state" role="status">
          {dirty ? t('files.editor.dirty') : (saved ?? '')}
        </span>
      </div>

      {saveError ? (
        <Alert
          type="error"
          showIcon
          role="alert"
          title={saveError.title}
          description={saveError.description}
        />
      ) : null}

      <div className="dwp-files-code">
        <pre className="dwp-files-gutter" ref={gutterRef} aria-hidden="true">
          {lineNumbers(draft)}
        </pre>
        <textarea
          ref={textareaRef}
          className="dwp-files-textarea"
          value={draft}
          readOnly={readOnly || save.isPending}
          wrap="off"
          spellCheck={false}
          autoCapitalize="off"
          aria-label={t('files.editor.contentAria', { path })}
          aria-readonly={readOnly}
          onChange={(event) => {
            setDraft(event.target.value);
            setSaved(null);
          }}
          onScroll={(event) => {
            if (gutterRef.current) gutterRef.current.scrollTop = event.currentTarget.scrollTop;
          }}
          onKeyDown={(event) => {
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
              event.preventDefault();
              trySave();
            }
          }}
        />
      </div>

      {!isNew ? (
        <EditorOpenControl
          projectId={projectId}
          path={path}
          line={line}
          editors={editors}
          loading={editorsLoading}
        />
      ) : (
        <EmptyState
          compact
          title={t('files.editor.newTitle')}
          description={t('files.editor.newDesc')}
        />
      )}

      {!isNew ? (
        <BackupsList
          projectId={projectId}
          path={path}
          etag={baseline.etag}
          dirty={dirty}
          onRestored={onRestored}
        />
      ) : null}

      {conflict ? (
        <ConflictDialog
          projectId={projectId}
          conflict={conflict}
          baseEtag={baseline.etag}
          mine={draft}
          saving={save.isPending}
          saveError={
            save.isError && !conflictFromError(save.error)
              ? describeFileError(save.error).description
              : null
          }
          onReload={reloadFromDisk}
          onOverwrite={(etag) => save.mutate({ etag, content: draft })}
          onClose={() => setConflict(null)}
        />
      ) : null}
    </section>
  );
}
