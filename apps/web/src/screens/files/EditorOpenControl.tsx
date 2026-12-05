import { useState } from 'react';
import { Alert, Button, Select } from 'antd';
import { useMutation } from '@tanstack/react-query';
import type { ExternalEditorInfoDto } from '@dwp/contracts';
import { openInEditor } from '../../api/files';
import { useT } from '../../i18n';
import { describeFileError, editorStatusText, pickEditor } from './files-model';

/**
 * "Open in external editor": the chosen editor is either usable or the action is refused with
 * its reason. Another editor is never substituted; unavailable ones are listed with why.
 */
export function EditorOpenControl({
  projectId,
  path,
  line,
  editors,
  loading,
}: {
  projectId: string;
  path: string;
  line: number | null;
  editors: readonly ExternalEditorInfoDto[];
  loading: boolean;
}) {
  const { t } = useT();
  const [chosen, setChosen] = useState<string | null>(null);
  const editorId = pickEditor(editors, chosen);
  const open = useMutation({
    mutationFn: () =>
      openInEditor(projectId, {
        path,
        editorId: editorId as string,
        ...(line ? { line } : {}),
      }),
  });
  const nameOf = (id: string) => editors.find((editor) => editor.id === id)?.name ?? id;

  return (
    <div className="dwp-files-editors" role="group" aria-label={t('files.open.groupAria')}>
      <div className="dwp-files-search-row">
        <Select
          className="dwp-files-editor-select"
          value={editorId}
          loading={loading}
          placeholder={
            editors.length === 0 ? t('files.open.noneConfigured') : t('files.open.noneReady')
          }
          aria-label={t('files.open.selectAria')}
          onChange={setChosen}
          options={editors.map((editor) => ({
            value: editor.id,
            disabled: !editor.available,
            label: `${editor.name}${editor.available ? '' : t('files.editor.unavailableSuffix')}`,
          }))}
        />
        <Button disabled={editorId === null} loading={open.isPending} onClick={() => open.mutate()}>
          {t('files.open.button')}
        </Button>
      </div>
      {editors.length === 0 && !loading ? (
        <span className="dwp-files-hint">{t('files.open.noneHint')}</span>
      ) : null}
      {editors.length > 0 ? (
        <ul className="dwp-files-editor-status" aria-label={t('files.open.statusAria')}>
          {editors.map((editor) => (
            <li key={editor.id} data-editor-available={editor.available ? 'true' : 'false'}>
              <strong>{editor.name}</strong>: {editorStatusText(editor)}
            </li>
          ))}
        </ul>
      ) : null}
      {open.isSuccess ? (
        <Alert
          type="success"
          showIcon
          role="status"
          title={
            line
              ? t('files.open.requestedLine', { editor: nameOf(open.data.editorId), path, line })
              : t('files.open.requested', { editor: nameOf(open.data.editorId), path })
          }
        />
      ) : null}
      {open.isError ? (
        <Alert
          type="error"
          showIcon
          role="alert"
          title={describeFileError(open.error).title}
          description={describeFileError(open.error).description}
        />
      ) : null}
    </div>
  );
}
