import { useState } from 'react';
import { CheckCircleOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, Button, Input, Modal, Popconfirm, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { EditorCheckDto, EditorConfigDto } from '@dwp/contracts';
import { fileKeys } from '../../api/files';
import {
  checkEditors,
  createEditorConfig,
  deleteEditorConfig,
  listEditorConfigs,
  profileKeys,
  updateEditorConfig,
} from '../../api/profiles';
import { EmptyState, ErrorState, InlineError, LoadingState } from '../../design-system';
import { formatTimestamp } from '../environments/env-model';
import { describeEditorReason } from '../files/files-model';
import {
  describeProfileError,
  editorAvailability,
  editorRequest,
  emptyEditorForm,
  formFromEditor,
  validateEditorForm,
  type EditorFormValues,
} from './settings-model';
import './settings.css';

function EditorFormModal({
  editor,
  onClose,
  onSaved,
}: {
  editor: EditorConfigDto | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [values, setValues] = useState<EditorFormValues>(
    editor ? formFromEditor(editor) : emptyEditorForm,
  );
  const [touched, setTouched] = useState(false);
  const errors = validateEditorForm(values);
  const save = useMutation({
    mutationFn: () =>
      editor
        ? updateEditorConfig(editor.id, editorRequest(values))
        : createEditorConfig(editorRequest(values)),
    onSuccess: onSaved,
  });
  const failure = save.error ? describeProfileError(save.error) : null;
  const set = <K extends keyof EditorFormValues>(key: K, value: EditorFormValues[K]) =>
    setValues((current) => ({ ...current, [key]: value }));

  return (
    <Modal
      open
      title={editor ? `Sửa editor ${editor.name}` : 'Thêm editor ngoài'}
      onCancel={onClose}
      mask={{ closable: false }}
      okText={editor ? 'Lưu' : 'Thêm editor'}
      cancelText="Hủy"
      confirmLoading={save.isPending}
      onOk={() => {
        setTouched(true);
        if (Object.keys(errors).length > 0) return;
        save.mutate();
      }}
    >
      <div className="dwp-set-form">
        <label htmlFor="editor-name" className="dwp-set-label">
          Tên editor
        </label>
        <Input
          id="editor-name"
          value={values.name}
          maxLength={100}
          status={touched && errors.name ? 'error' : ''}
          aria-invalid={touched && errors.name ? true : undefined}
          aria-describedby={touched && errors.name ? 'editor-name-error' : undefined}
          onChange={(event) => set('name', event.target.value)}
        />
        {touched && errors.name ? (
          <Typography.Text type="danger" id="editor-name-error" role="alert">
            {errors.name}
          </Typography.Text>
        ) : null}

        <label htmlFor="editor-executable" className="dwp-set-label">
          Chương trình (đường dẫn hoặc tên lệnh)
        </label>
        <Input
          id="editor-executable"
          value={values.executable}
          placeholder="code"
          status={touched && errors.executable ? 'error' : ''}
          aria-invalid={touched && errors.executable ? true : undefined}
          aria-describedby={touched && errors.executable ? 'editor-exe-error' : undefined}
          onChange={(event) => set('executable', event.target.value)}
        />
        {touched && errors.executable ? (
          <Typography.Text type="danger" id="editor-exe-error" role="alert">
            {errors.executable}
          </Typography.Text>
        ) : null}

        <label htmlFor="editor-args" className="dwp-set-label">
          Đối số (mỗi dòng một đối số)
        </label>
        <Input.TextArea
          id="editor-args"
          value={values.argsText}
          autoSize={{ minRows: 2, maxRows: 6 }}
          status={touched && errors.args ? 'error' : ''}
          aria-invalid={touched && errors.args ? true : undefined}
          aria-describedby="editor-args-hint"
          onChange={(event) => set('argsText', event.target.value)}
        />
        <Typography.Text
          type={touched && errors.args ? 'danger' : 'secondary'}
          id="editor-args-hint"
          className="dwp-set-hint"
          role={touched && errors.args ? 'alert' : undefined}
        >
          {touched && errors.args
            ? errors.args
            : 'Dùng {file} (bắt buộc) và {line} (tùy chọn). Chương trình chạy trực tiếp, không qua shell; mỗi dòng là đúng một đối số.'}
        </Typography.Text>
      </div>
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

/** External editors: CRUD plus an availability check (no editor is ever substituted). */
export function EditorsTab() {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<EditorConfigDto | 'new' | null>(null);
  const [checks, setChecks] = useState<Map<string, EditorCheckDto>>(new Map());

  const editors = useQuery({ queryKey: profileKeys.editors, queryFn: listEditorConfigs });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: profileKeys.editors });
    void queryClient.invalidateQueries({ queryKey: fileKeys.editors });
  };

  const check = useMutation({
    mutationFn: (editorId?: string) => checkEditors(editorId),
    onSuccess: (result) => {
      setChecks((current) => {
        const next = new Map(current);
        for (const item of result.checks) next.set(item.editorId, item);
        return next;
      });
      refresh();
    },
  });
  const remove = useMutation({
    mutationFn: deleteEditorConfig,
    onSuccess: refresh,
    onError: refresh,
  });

  const items = editors.data?.editors ?? [];
  const failure = check.error ?? remove.error;

  return (
    <section className="dwp-exec-panel" aria-labelledby="editors-heading">
      <div className="dwp-projects-toolbar">
        <Typography.Title level={2} id="editors-heading" className="dwp-exec-heading">
          Editor ngoài
        </Typography.Title>
        <span className="dwp-projects-toolbar-spacer" />
        <Button
          icon={<CheckCircleOutlined aria-hidden="true" />}
          loading={check.isPending && check.variables === undefined}
          disabled={items.length === 0}
          onClick={() => check.mutate(undefined)}
        >
          Kiểm tra tất cả
        </Button>
        <Button
          type="primary"
          icon={<PlusOutlined aria-hidden="true" />}
          onClick={() => setEditing('new')}
        >
          Thêm editor
        </Button>
      </div>
      {failure ? <InlineError {...describeProfileError(failure)} /> : null}

      {editors.isPending ? (
        <LoadingState label="Đang tải editor" />
      ) : editors.isError ? (
        <ErrorState
          title="Không tải được danh sách editor"
          description={editors.error.message}
          onRetry={() => void editors.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          compact
          title="Chưa có editor ngoài nào"
          description="Thêm editor (ví dụ VS Code) để mở file từ màn Files."
          action={
            <Button type="primary" onClick={() => setEditing('new')}>
              Thêm editor đầu tiên
            </Button>
          }
        />
      ) : (
        <ul className="dwp-exec-list" aria-label="Danh sách editor ngoài">
          {items.map((editor) => {
            const availability = editorAvailability(editor);
            const detail = checks.get(editor.id);
            return (
              <li key={editor.id} className="dwp-exec-row" data-editor-tone={availability.tone}>
                <div className="dwp-exec-row-main">
                  <strong>{editor.name}</strong>
                  <code className="dwp-set-code">
                    {[editor.executable, ...editor.argsTemplate].join(' ')}
                  </code>
                  <span className="dwp-exec-row-meta">
                    <span data-availability={availability.tone}>{availability.label}</span>
                    {editor.availableCheckedAt
                      ? ` · kiểm tra lúc ${formatTimestamp(editor.availableCheckedAt)}`
                      : ''}
                  </span>
                  {detail ? (
                    <span className="dwp-exec-row-meta">
                      {detail.available
                        ? `Tìm thấy tại ${detail.resolvedPath ?? '—'}`
                        : `${describeEditorReason(detail.reason)} Portal không đề xuất editor thay thế.`}
                    </span>
                  ) : null}
                </div>
                <div className="dwp-set-actions">
                  <Button
                    size="small"
                    loading={check.isPending && check.variables === editor.id}
                    onClick={() => check.mutate(editor.id)}
                    aria-label={`Kiểm tra khả dụng của ${editor.name}`}
                  >
                    Kiểm tra
                  </Button>
                  <Button
                    size="small"
                    onClick={() => setEditing(editor)}
                    aria-label={`Sửa editor ${editor.name}`}
                  >
                    Sửa
                  </Button>
                  <Popconfirm
                    title={`Xóa editor “${editor.name}”?`}
                    description={
                      <span className="dwp-ws-confirm">
                        Profile đặt editor này làm mặc định sẽ báo “không khả dụng” khi kích hoạt;
                        portal không tự chọn editor khác thay.
                      </span>
                    }
                    okText="Xóa editor"
                    okButtonProps={{ danger: true }}
                    cancelText="Hủy"
                    onConfirm={() => remove.mutate(editor.id)}
                  >
                    <Button size="small" danger aria-label={`Xóa editor ${editor.name}`}>
                      Xóa
                    </Button>
                  </Popconfirm>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {editing ? (
        <EditorFormModal
          editor={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refresh();
          }}
        />
      ) : null}
    </section>
  );
}
