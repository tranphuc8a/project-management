import { Segmented } from 'antd';
import { useT } from '../../../../i18n';
import type { GraphEditor } from './use-graph-editor';

/** Run / View ↔ Edit. Edit is disabled, with the reason written next to it, while a run is active. */
export function ModeSwitch({
  editor,
  hintId,
}: {
  editor: Pick<GraphEditor, 'mode' | 'lockReason' | 'requestMode'>;
  hintId: string;
}) {
  const { t } = useT();
  const locked = editor.lockReason !== null;
  return (
    <div className="dwp-dag-mode">
      <Segmented<'run' | 'edit'>
        aria-label={t('wsdag.edit.mode.label')}
        aria-describedby={locked ? hintId : undefined}
        value={editor.mode}
        onChange={(value) => editor.requestMode(value)}
        options={[
          { value: 'run', label: t('wsdag.edit.mode.run') },
          { value: 'edit', label: t('wsdag.edit.mode.edit'), disabled: locked },
        ]}
        data-testid="dag-mode"
      />
      {locked ? (
        <span id={hintId} className="dwp-dag-mode-hint" data-testid="dag-mode-locked">
          {editor.lockReason === 'busy'
            ? t('wsdag.edit.mode.lockedBusy')
            : t('wsdag.edit.mode.lockedNarrow')}
        </span>
      ) : null}
    </div>
  );
}
