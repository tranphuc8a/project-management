import { useState } from 'react';
import { Alert, App as AntdApp, Checkbox, Form, Input, Modal } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ProjectDto, ProjectDuplicateDto } from '@dwp/contracts';
import { duplicateProject, projectKeys } from '../../api/projects';
import { useFeature } from '../../api/features';
import { InlineError } from '../../design-system';
import { navigateTo } from '../../shell/navigation';
import { describeDuplicateError, duplicateKindLabels, duplicateName } from './project-edit';

type Props = { project: Pick<ProjectDto, 'id' | 'name' | 'path'>; onClose: () => void };

/**
 * "Nhân bản record": `POST /projects/:id/duplicate` copies the project's configuration (record and,
 * on request, modules, actions, tags and the env-profile link) for another existing directory.
 * No file is copied. Whatever the server could not copy is listed before opening the new project.
 */
export function DuplicateProjectModal({ project, onClose }: Props) {
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const feature = useFeature('projects.duplicate');
  const [name, setName] = useState(duplicateName(project.name));
  const [path, setPath] = useState('');
  const [includeModules, setIncludeModules] = useState(true);
  const [includeActions, setIncludeActions] = useState(true);
  const [includeTags, setIncludeTags] = useState(true);
  const [includeEnvProfileLink, setIncludeEnvProfileLink] = useState(false);
  const [touched, setTouched] = useState(false);
  const [result, setResult] = useState<ProjectDuplicateDto | null>(null);

  const nameError = name.trim() === '' ? 'Nhập tên cho bản sao.' : undefined;
  const pathError =
    path.trim() === ''
      ? 'Nhập đường dẫn tuyệt đối tới thư mục của bản sao.'
      : path.trim() === project.path
        ? 'Mỗi thư mục chỉ có một record project; chọn thư mục khác thư mục nguồn.'
        : undefined;

  const openCopy = (created: ProjectDuplicateDto) => {
    onClose();
    navigateTo(`/projects/${encodeURIComponent(created.project.id)}`);
  };

  const copy = useMutation({
    mutationFn: () =>
      duplicateProject(project.id, {
        name: name.trim(),
        path: path.trim(),
        includeModules,
        includeActions,
        includeTags,
        includeEnvProfileLink,
      }),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: projectKeys.lists });
      void message.success(`Đã nhân bản record thành ${created.project.name}.`);
      if (created.skipped.length === 0) openCopy(created);
      else setResult(created);
    },
  });

  const submit = () => {
    setTouched(true);
    if (!nameError && !pathError && feature.supported) copy.mutate();
  };

  if (result) {
    return (
      <Modal
        open
        title="Đã nhân bản record"
        okText="Mở project mới"
        cancelText="Ở lại"
        onOk={() => openCopy(result)}
        onCancel={onClose}
        mask={{ closable: false }}
      >
        <p>
          Đã tạo <strong>{result.project.name}</strong> với {result.modules.length} module và{' '}
          {result.actions.length} action.
        </p>
        <Alert
          type="warning"
          showIcon
          title={`${result.skipped.length} mục không được sao chép`}
          description={
            <ul aria-label="Mục bị bỏ qua" className="dwp-import-warnings">
              {result.skipped.map((item, index) => (
                <li key={`${item.kind}-${item.name}-${index}`}>
                  <strong>
                    {duplicateKindLabels[item.kind]} {item.name}
                  </strong>
                  : {item.reason}
                </li>
              ))}
            </ul>
          }
        />
      </Modal>
    );
  }

  return (
    <Modal
      open
      title={`Nhân bản record ${project.name}`}
      okText="Nhân bản record"
      cancelText="Hủy"
      okButtonProps={{ loading: copy.isPending, disabled: !feature.supported }}
      onOk={submit}
      onCancel={onClose}
      mask={{ closable: false }}
    >
      {!feature.supported ? (
        <Alert
          type="info"
          showIcon
          title="Máy chủ chưa hỗ trợ nhân bản record"
          description="Biểu mẫu đã sẵn sàng; nút xác nhận sẽ bật khi API nhân bản cấu hình được bổ sung."
          style={{ marginBottom: 'var(--dwp-space-3)' }}
        />
      ) : null}
      <Form layout="vertical" onFinish={submit} requiredMark="optional">
        <Form.Item
          label="Tên bản sao"
          htmlFor="duplicate-name"
          required
          validateStatus={touched && nameError ? 'error' : ''}
          help={touched ? nameError : undefined}
        >
          <Input
            id="duplicate-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Form.Item>
        <Form.Item
          label="Thư mục của bản sao"
          htmlFor="duplicate-path"
          required
          extra="Thư mục có thật trên máy, khác thư mục nguồn; portal chỉ tạo record, không sao chép file."
          validateStatus={touched && pathError ? 'error' : ''}
          help={touched ? pathError : undefined}
        >
          <Input
            id="duplicate-path"
            value={path}
            onChange={(event) => setPath(event.target.value)}
          />
        </Form.Item>
        <Form.Item>
          <Checkbox
            checked={includeModules}
            onChange={(event) => setIncludeModules(event.target.checked)}
          >
            Sao chép cả module
          </Checkbox>
          <br />
          <Checkbox
            checked={includeActions}
            onChange={(event) => setIncludeActions(event.target.checked)}
          >
            Sao chép cả action
          </Checkbox>
          <br />
          <Checkbox
            checked={includeTags}
            onChange={(event) => setIncludeTags(event.target.checked)}
          >
            Sao chép tag
          </Checkbox>
          <br />
          <Checkbox
            checked={includeEnvProfileLink}
            onChange={(event) => setIncludeEnvProfileLink(event.target.checked)}
          >
            Giữ liên kết profile môi trường của action
          </Checkbox>
        </Form.Item>
      </Form>
      {copy.isError ? (
        <InlineError title="Không nhân bản được" description={describeDuplicateError(copy.error)} />
      ) : null}
    </Modal>
  );
}
