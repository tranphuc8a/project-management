import { useId } from 'react';
import { EditInspector } from './EditInspector';
import { EditNotices } from './EditNotices';
import { EditPalette } from './EditPalette';
import { EditToolbar } from './EditToolbar';
import type { GraphEditor } from './use-graph-editor';
import './edit.css';

// The parts of the editor that exist only in the Edit mode: one lazy chunk, loaded when the mode
// is first opened so the Run/View canvas pays nothing for them.

/** Above the canvas: toolbar, notices, palette. */
export function EditTop({ editor, busy }: { editor: GraphEditor; busy: boolean }) {
  const id = useId();
  return (
    <div className="dwp-dag-edit-top" id={id}>
      <EditToolbar editor={editor} />
      <EditNotices editor={editor} busy={busy} />
      <EditPalette editor={editor} disabled={editor.save.saving} />
    </div>
  );
}

/** Beside the canvas: properties of the selected node or edge, or the workspace settings. */
export function EditSide({
  editor,
  selectedId,
  onClose,
}: {
  editor: GraphEditor;
  selectedId: string | null;
  onClose: () => void;
}) {
  return <EditInspector editor={editor} selectedId={selectedId} onClose={onClose} />;
}
