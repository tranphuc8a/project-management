import {
  ApartmentOutlined,
  RedoOutlined,
  SaveOutlined,
  SettingOutlined,
  UndoOutlined,
} from '@ant-design/icons';
import { Button } from 'antd';
import { useT } from '../../../../i18n';
import { localIssues } from './edit-model';
import type { GraphEditor } from './use-graph-editor';

/** Verdict on the draft: the server's when it has answered, else what the draft shows by itself. */
export function useVerdict(editor: Pick<GraphEditor, 'draft' | 'save'>) {
  const server = editor.save.validation;
  const local = localIssues(editor.draft);
  return {
    issues: server ? server.issues : local,
    warnings: server?.warnings ?? [],
    checking: editor.save.checking,
  };
}

export function EditToolbar({ editor }: { editor: GraphEditor }) {
  const { t } = useT();
  const verdict = useVerdict(editor);
  const { save } = editor;
  const canSave =
    editor.dirty && !editor.saveBlocked && !save.saving && verdict.issues.length === 0;
  const status = !editor.dirty
    ? t('wsdag.edit.toolbar.clean')
    : verdict.issues.length > 0
      ? t('wsdag.edit.toolbar.issues', { n: verdict.issues.length })
      : verdict.checking
        ? t('wsdag.edit.toolbar.checking')
        : verdict.warnings.length > 0
          ? t('wsdag.edit.toolbar.warnings', { n: verdict.warnings.length })
          : t('wsdag.edit.toolbar.dirty');
  return (
    <div
      className="dwp-dag-edit-toolbar"
      role="toolbar"
      aria-label={t('wsdag.edit.toolbar.label')}
      data-testid="dag-edit-toolbar"
    >
      <Button
        size="small"
        icon={<UndoOutlined aria-hidden="true" />}
        disabled={!editor.canUndo}
        aria-keyshortcuts="Control+Z"
        onClick={editor.undo}
      >
        {t('wsdag.edit.toolbar.undo')}
      </Button>
      <Button
        size="small"
        icon={<RedoOutlined aria-hidden="true" />}
        disabled={!editor.canRedo}
        aria-keyshortcuts="Control+Shift+Z"
        onClick={editor.redo}
      >
        {t('wsdag.edit.toolbar.redo')}
      </Button>
      <Button
        size="small"
        icon={<ApartmentOutlined aria-hidden="true" />}
        disabled={editor.draft.nodes.length === 0}
        aria-keyshortcuts="L"
        onClick={editor.arrange}
      >
        {t('wsdag.edit.toolbar.arrange')}
      </Button>
      <Button
        size="small"
        icon={<SettingOutlined aria-hidden="true" />}
        aria-pressed={editor.settingsOpen}
        onClick={() => {
          editor.setSettingsOpen(!editor.settingsOpen);
        }}
      >
        {t('wsdag.edit.toolbar.settings')}
      </Button>
      <span className="dwp-dag-edit-status" data-testid="dag-edit-status" data-dirty={editor.dirty}>
        {status}
      </span>
      <Button size="small" disabled={!editor.dirty || save.saving} onClick={editor.discard}>
        {t('wsdag.edit.toolbar.discard')}
      </Button>
      <Button
        size="small"
        type="primary"
        icon={<SaveOutlined aria-hidden="true" />}
        loading={save.saving}
        disabled={!canSave}
        title={editor.saveBlocked ? t('wsdag.edit.toolbar.saveBusy') : undefined}
        aria-keyshortcuts="Control+S"
        onClick={() => void save.save()}
        data-testid="dag-edit-save"
      >
        {save.saving ? t('wsdag.edit.toolbar.saving') : t('wsdag.edit.toolbar.save')}
      </Button>
    </div>
  );
}
