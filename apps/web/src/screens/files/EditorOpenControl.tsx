import { useState } from 'react';
import { Alert, Button, Select } from 'antd';
import { useMutation } from '@tanstack/react-query';
import type { ExternalEditorInfoDto } from '@dwp/contracts';
import { openInEditor } from '../../api/files';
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
    <div className="dwp-files-editors" role="group" aria-label="Mở trong editor ngoài">
      <div className="dwp-files-search-row">
        <Select
          className="dwp-files-editor-select"
          value={editorId}
          loading={loading}
          placeholder={editors.length === 0 ? 'Chưa cấu hình editor' : 'Không có editor sẵn sàng'}
          aria-label="Editor ngoài"
          onChange={setChosen}
          options={editors.map((editor) => ({
            value: editor.id,
            disabled: !editor.available,
            label: `${editor.name}${editor.available ? '' : ' (không khả dụng)'}`,
          }))}
        />
        <Button disabled={editorId === null} loading={open.isPending} onClick={() => open.mutate()}>
          Mở trong editor
        </Button>
      </div>
      {editors.length === 0 && !loading ? (
        <span className="dwp-files-hint">
          Chưa có editor ngoài nào. Thêm ở Settings, mục Editor ngoài.
        </span>
      ) : null}
      {editors.length > 0 ? (
        <ul className="dwp-files-editor-status" aria-label="Trạng thái editor ngoài">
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
          title={`Đã yêu cầu ${nameOf(open.data.editorId)} mở ${path}${line ? ` tại dòng ${line}` : ''}.`}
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
