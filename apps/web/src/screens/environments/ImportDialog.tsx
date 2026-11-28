import { useState } from 'react';
import { Alert, App as AntdApp, Input, Modal, Radio, Typography } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { EnvProfileDto } from '@dwp/contracts';
import { envKeys, importEnvProfile } from '../../api/environments';
import { describeEnvError, importSummary, parseImportText } from './env-model';

/** Import a profile from an export file. It always creates a new profile; nothing is overwritten. */
export function ImportDialog({
  onClose,
  onImported,
}: {
  onClose: () => void;
  onImported: (profile: EnvProfileDto) => void;
}) {
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const [text, setText] = useState('');
  const [onConflict, setOnConflict] = useState<'fail' | 'rename'>('fail');
  const [touched, setTouched] = useState(false);
  const parsed = parseImportText(text);

  const run = useMutation({
    mutationFn: () => {
      if (!parsed.ok) throw new Error(parsed.error);
      return importEnvProfile({ data: parsed.data, onConflict });
    },
    onSuccess: async (profile) => {
      await queryClient.invalidateQueries({ queryKey: envKeys.all });
      void message.success(`Đã nhập profile ${profile.name}.`);
      onImported(profile);
      onClose();
    },
  });

  const failure = run.isError ? describeEnvError(run.error) : null;

  return (
    <Modal
      open
      title="Nhập profile từ tệp"
      okText="Nhập profile"
      cancelText="Hủy"
      confirmLoading={run.isPending}
      onOk={() => {
        setTouched(true);
        if (parsed.ok) run.mutate();
      }}
      onCancel={onClose}
      mask={{ closable: false }}
      width={560}
    >
      <Typography.Paragraph type="secondary">
        Nhập luôn tạo một profile mới và không bao giờ ghi đè profile đang có. Profile cha phải đã
        tồn tại (theo tên).
      </Typography.Paragraph>
      <div className="dwp-env-import-file">
        <label htmlFor="env-import-file">Chọn tệp JSON</label>
        <input
          id="env-import-file"
          type="file"
          accept="application/json,.json"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            void file.text().then((content) => {
              setText(content);
              setTouched(true);
            });
          }}
        />
      </div>
      <label htmlFor="env-import-text" className="dwp-env-import-label">
        Hoặc dán nội dung JSON
      </label>
      <Input.TextArea
        id="env-import-text"
        rows={6}
        spellCheck={false}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setTouched(true);
        }}
      />
      {touched && !parsed.ok && text.trim() ? (
        <Alert
          style={{ marginTop: 12 }}
          type="error"
          showIcon
          title="Tệp chưa hợp lệ"
          description={parsed.error}
          role="alert"
        />
      ) : null}
      {parsed.ok ? (
        <Alert
          style={{ marginTop: 12 }}
          type={parsed.data.includesSecrets ? 'warning' : 'info'}
          showIcon
          title={`Sẽ tạo profile “${parsed.data.name}”`}
          description={`${importSummary(parsed.data)}.${
            parsed.data.includesSecrets
              ? ' Tệp này chứa giá trị secret thật; hãy xóa tệp sau khi nhập.'
              : ' Tệp không có giá trị secret: các secret sẽ chưa có giá trị.'
          }`}
        />
      ) : null}
      <div className="dwp-env-import-conflict" role="group" aria-label="Khi trùng tên">
        <Typography.Text id="env-import-conflict-label">Khi trùng tên:</Typography.Text>
        <Radio.Group
          aria-labelledby="env-import-conflict-label"
          value={onConflict}
          onChange={(event) => setOnConflict(event.target.value as 'fail' | 'rename')}
          options={[
            { value: 'fail', label: 'Báo lỗi' },
            { value: 'rename', label: 'Đổi tên tự động' },
          ]}
        />
      </div>
      {failure ? (
        <Alert
          style={{ marginTop: 12 }}
          type="error"
          showIcon
          title={failure.title}
          description={failure.description}
          role="alert"
        />
      ) : null}
    </Modal>
  );
}
