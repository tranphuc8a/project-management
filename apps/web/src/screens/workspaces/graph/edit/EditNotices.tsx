import { Alert, Button } from 'antd';
import { useT } from '../../../../i18n';
import { issueText, warningText } from './edit-text';
import { useVerdict } from './EditToolbar';
import type { GraphEditor } from './use-graph-editor';

/** What needs the user's attention while editing: a run, a newer graph, problems, a failed save. */
export function EditNotices({ editor, busy }: { editor: GraphEditor; busy: boolean }) {
  const { t } = useT();
  const verdict = useVerdict(editor);
  const { save } = editor;
  return (
    <div className="dwp-dag-edit-notices" data-testid="dag-edit-notices">
      {busy ? (
        <Alert
          type="warning"
          showIcon
          role="note"
          title={t('wsdag.edit.notice.busy.title')}
          description={t('wsdag.edit.notice.busy.desc')}
        />
      ) : null}
      {editor.narrowHeld ? (
        <Alert
          type="warning"
          showIcon
          role="alert"
          title={t('wsdag.edit.notice.narrow.title')}
          description={t('wsdag.edit.notice.narrow.desc')}
          data-testid="dag-edit-narrow"
        />
      ) : null}
      {editor.runOnlyNote ? (
        <Alert
          type="info"
          showIcon
          role="note"
          title={t('wsdag.edit.notice.runOnly.title')}
          description={editor.runOnlyNote}
          data-testid="dag-edit-runonly"
        />
      ) : null}
      {editor.stale ? (
        <Alert
          type="warning"
          showIcon
          role="alert"
          title={t('wsdag.edit.notice.stale.title')}
          description={t('wsdag.edit.notice.stale.desc')}
          action={
            <span className="dwp-dag-edit-notice-actions">
              <Button
                size="small"
                loading={save.saving}
                disabled={busy || verdict.issues.length > 0}
                onClick={() => void save.save({ overwrite: true })}
                data-testid="dag-edit-overwrite"
              >
                {t('wsdag.edit.notice.stale.overwrite')}
              </Button>
              <Button
                size="small"
                danger
                onClick={editor.reloadFromServer}
                data-testid="dag-edit-reload"
              >
                {t('wsdag.edit.notice.stale.reload')}
              </Button>
            </span>
          }
        />
      ) : null}
      {save.error ? (
        <Alert
          type="error"
          showIcon
          role="alert"
          closable={{ onClose: save.clearError }}
          title={t('wsdag.edit.notice.saveFailed')}
          description={`${save.error.title}. ${save.error.description}`}
        />
      ) : null}
      {editor.refusal ? (
        <Alert
          type="warning"
          showIcon
          role="note"
          title={t('wsdag.edit.notice.refused')}
          description={editor.refusal}
          data-testid="dag-edit-refusal"
        />
      ) : null}
      {verdict.issues.length > 0 ? (
        <Alert
          type="error"
          showIcon
          role="note"
          title={t('wsdag.edit.notice.issues.title')}
          description={
            <ul className="dwp-dag-edit-issues" data-testid="dag-edit-issues">
              {verdict.issues.map((issue, index) => (
                <li key={`${issue.code}-${index}`}>{issueText(issue, editor.nameOf)}</li>
              ))}
            </ul>
          }
        />
      ) : null}
      {verdict.warnings.length > 0 && verdict.issues.length === 0 ? (
        <Alert
          type="info"
          showIcon
          role="note"
          title={t('wsdag.edit.notice.warnings.title')}
          description={
            <ul className="dwp-dag-edit-issues" data-testid="dag-edit-warnings">
              {verdict.warnings.map((warning, index) => (
                <li key={`${warning.code}-${index}`}>{warningText(warning, editor.nameOf)}</li>
              ))}
            </ul>
          }
        />
      ) : null}
    </div>
  );
}
