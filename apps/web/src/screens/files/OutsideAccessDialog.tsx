import { useState } from 'react';
import { Alert, Button, Checkbox, Input, Modal, Select, Typography } from 'antd';
import { useMutation } from '@tanstack/react-query';
import type { ExternalEditorInfoDto } from '@dwp/contracts';
import { openInEditor, requestOutsideAccess } from '../../api/files';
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
      title="Mở file ngoài project"
      onCancel={onClose}
      mask={{ closable: false }}
      footer={
        <>
          <Button onClick={onClose}>Đóng</Button>
          <Button
            type="primary"
            danger
            disabled={!confirmed || !absolute || editorId === null}
            loading={open.isPending}
            onClick={() => open.mutate()}
          >
            Cấp quyền một lần và mở
          </Button>
        </>
      }
    >
      <Typography.Paragraph>
        File này nằm ngoài các thư mục project nên portal chỉ mở nó trong editor ngoài, một lần.
        Quyền chỉ áp dụng cho đúng file bạn nhập, hết hạn sau khoảng 1 phút và{' '}
        <strong>không</strong> thêm thư mục nào vào quyền truy cập thường trực của project.
      </Typography.Paragraph>
      <label htmlFor="outside-path" className="dwp-files-newfile-label">
        Đường dẫn tuyệt đối của file
      </label>
      <Input
        id="outside-path"
        value={path}
        onChange={(event) => setPath(event.target.value)}
        placeholder="/home/ban/ghi-chu.txt"
        status={trimmed !== '' && !absolute ? 'error' : ''}
        aria-describedby="outside-path-hint"
      />
      <Typography.Text
        type={trimmed !== '' && !absolute ? 'danger' : 'secondary'}
        id="outside-path-hint"
        className="dwp-files-hint"
      >
        Phải là đường dẫn tuyệt đối tới một file có sẵn.
      </Typography.Text>
      <label htmlFor="outside-editor" className="dwp-files-newfile-label">
        Editor
      </label>
      <Select
        id="outside-editor"
        className="dwp-files-editor-select"
        value={editorId}
        placeholder="Không có editor sẵn sàng"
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
        Tôi xác nhận cho phép mở đúng file {trimmed ? <code>{trimmed}</code> : 'này'} một lần, ngoài
        phạm vi project.
      </Checkbox>
      {open.isSuccess ? (
        <Alert
          style={{ marginTop: 12 }}
          type="success"
          showIcon
          role="status"
          title={`Đã yêu cầu ${editorName} mở ${open.data.grant.path}.`}
          description="Quyền một lần đã được dùng; muốn mở lại phải xác nhận lại."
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
