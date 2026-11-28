import { useState } from 'react';
import { Alert, Button, Checkbox, Input, Modal, Select, Typography } from 'antd';
import { useMutation } from '@tanstack/react-query';
import type { ExternalEditorInfoDto } from '@dwp/contracts';
import { openInEditor, requestOutsideAccess } from '../../api/files';
import { useT } from '../../i18n';
import { describeFileError, editorStatusText, pickEditor } from './files-model';

/**
 * Opens ONE file outside the project in an external editor. The grant is single-use, bound to
 * that file and expires in about a minute; it never adds the folder to the project's access.
 * Everything happens in this one dialog: confirmation, grant, then opening.
 */
export function OutsideAccessDialog({
  projectId,
  editors,
  onClose,
}: {
  projectId: string;
  editors: readonly ExternalEditorInfoDto[];
  onClose: () => void;
}) {
  const { t } = useT();
  const [path, setPath] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const editorId = pickEditor(editors, chosen);
  const trimmed = path.trim();
  const absolute = trimmed.startsWith('/') || /^[A-Za-z]:[\\/]/.test(trimmed);

  const open = useMutation({
    mutationFn: async () => {
      const grant = await requestOutsideAccess(projectId, trimmed);
      const result = await openInEditor(projectId, {
        path: grant.path,
        editorId: editorId as string,
        outsideToken: grant.token,
      });
      return { grant, result };
    },
    // The grant is spent: opening again needs a new explicit confirmation.
    onSuccess: () => setConfirmed(false),
  });
  const failure = open.error ? describeFileError(open.error) : null;
  const editorName = editors.find((editor) => editor.id === editorId)?.name ?? editorId;

  return (
    <Modal
      open
      title={t('files.outside.title')}
      onCancel={onClose}
      mask={{ closable: false }}
      footer={
        <>
          <Button onClick={onClose}>{t('files.outside.close')}</Button>
          <Button
            type="primary"
            danger
            disabled={!confirmed || !absolute || editorId === null}
            loading={open.isPending}
            onClick={() => open.mutate()}
          >
            {t('files.outside.grant')}
          </Button>
        </>
      }
    >
      <Typography.Paragraph>
        {t('files.outside.intro1')}
        <strong>{t('files.outside.not')}</strong>
        {t('files.outside.intro2')}
      </Typography.Paragraph>
      <label htmlFor="outside-path" className="dwp-files-newfile-label">
        {t('files.outside.pathLabel')}
      </label>
      <Input
        id="outside-path"
        value={path}
        onChange={(event) => setPath(event.target.value)}
        placeholder={t('files.outside.pathPlaceholder')}
        status={trimmed !== '' && !absolute ? 'error' : ''}
        aria-describedby="outside-path-hint"
      />
      <Typography.Text
        type={trimmed !== '' && !absolute ? 'danger' : 'secondary'}
        id="outside-path-hint"
        className="dwp-files-hint"
      >
        {t('files.outside.pathHint')}
      </Typography.Text>
      <label htmlFor="outside-editor" className="dwp-files-newfile-label">
        {t('files.outside.editorLabel')}
      </label>
      <Select
        id="outside-editor"
        className="dwp-files-editor-select"
        value={editorId}
        placeholder={t('files.open.noneReady')}
        onChange={setChosen}
        style={{ width: '100%' }}
        options={editors.map((editor) => ({
          value: editor.id,
          disabled: !editor.available,
          label: `${editor.name} — ${editorStatusText(editor)}`,
        }))}
      />
      <Checkbox
        className="dwp-files-conflict-confirm"
        checked={confirmed}
        onChange={(event) => setConfirmed(event.target.checked)}
      >
        {t('files.outside.ack1')}
        {trimmed ? <code>{trimmed}</code> : t('files.outside.ackThis')}
        {t('files.outside.ack2')}
      </Checkbox>
      {open.isSuccess ? (
        <Alert
          style={{ marginTop: 12 }}
          type="success"
          showIcon
          role="status"
          title={t('files.open.requested', {
            editor: editorName ?? '',
            path: open.data.grant.path,
          })}
          description={t('files.outside.doneDesc')}
        />
      ) : null}
      {failure ? (
        <Alert
          style={{ marginTop: 12 }}
          type="error"
          showIcon
          role="alert"
          title={failure.title}
          description={failure.description}
        />
      ) : null}
    </Modal>
  );
}
