import { useState } from 'react';
import { ArrowLeftOutlined, SearchOutlined } from '@ant-design/icons';
import { App as AntdApp, Alert, Button, Checkbox, Descriptions, Input, Typography } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ProjectDetectionDto } from '@dwp/contracts';
import { createProject, detectProject, importProject, projectKeys } from '../../api/projects';
import { InlineError, LoadingState } from '../../design-system';
import { navigateTo } from '../../shell/navigation';
import './projects.css';

type Selection = { actions: Set<string>; modules: Set<string> };

const emptySelection = (): Selection => ({ actions: new Set(), modules: new Set() });

function toggle(values: Set<string>, id: string, checked: boolean): Set<string> {
  const next = new Set(values);
  if (checked) next.add(id);
  else next.delete(id);
  return next;
}

function DetectionSummary({ detection }: { detection: ProjectDetectionDto }) {
  return (
    <Descriptions
      size="small"
      column={{ xs: 1, md: 2 }}
      items={[
        { key: 'name', label: 'Tên gợi ý', children: detection.name },
        { key: 'path', label: 'Đường dẫn', children: <code>{detection.path}</code> },
        { key: 'language', label: 'Ngôn ngữ', children: detection.language ?? '—' },
        { key: 'framework', label: 'Framework', children: detection.framework ?? '—' },
      ]}
    />
  );
}

function ManualCreate({ detection }: { detection: ProjectDetectionDto }) {
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const [name, setName] = useState(detection.name);
  const create = useMutation({
    mutationFn: () => createProject({ name: name.trim(), path: detection.path }),
    onSuccess: async (project) => {
      await queryClient.invalidateQueries({ queryKey: projectKeys.lists });
      void message.success(`Đã tạo project "${project.name}" không có action`);
      navigateTo(`/projects/${encodeURIComponent(project.id)}`);
    },
  });
  return (
    <div role="group" className="dwp-import-section" aria-label="Tạo project chỉ gồm thông tin">
      <Typography.Text>
        Portal không đoán action cho trạng thái này. Bạn có thể tạo project chỉ gồm tên và đường
        dẫn, rồi cấu hình action sau.
      </Typography.Text>
      <div className="dwp-project-form-row">
        <Input
          aria-label="Tên project"
          value={name}
          maxLength={200}
          onChange={(event) => setName(event.target.value)}
        />
        <Button
          type="primary"
          disabled={name.trim().length === 0}
          loading={create.isPending}
          onClick={() => create.mutate()}
        >
          Tạo project không có action
        </Button>
      </div>
      {create.isError ? (
        <InlineError title="Không tạo được project" description={create.error.message} />
      ) : null}
    </div>
  );
}

function ReadyReview({ detection }: { detection: ProjectDetectionDto }) {
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const [selection, setSelection] = useState<Selection>(emptySelection);
  const accept = [...selection.actions, ...selection.modules];
  const importMutation = useMutation({
    mutationFn: () => importProject(detection.path, accept),
    onSuccess: async ({ project, actions }) => {
      await queryClient.invalidateQueries({ queryKey: projectKeys.lists });
      void message.success(`Đã import "${project.name}" với ${actions.length} action`);
      navigateTo(`/projects/${encodeURIComponent(project.id)}`);
    },
  });

  return (
    <div role="group" className="dwp-import-section" aria-label="Xem lại gợi ý trước khi import">
      <Typography.Text type="secondary">
        Chỉ các mục bạn chọn dưới đây được lưu. Không có file nào của project bị thay đổi.
      </Typography.Text>
      <fieldset className="dwp-import-fieldset">
        <legend>Action gợi ý ({detection.actions.length})</legend>
        {detection.actions.length === 0 ? (
          <Typography.Text type="secondary">Không có action gợi ý.</Typography.Text>
        ) : (
          detection.actions.map((action) => (
            <div key={action.id}>
              <Checkbox
                checked={selection.actions.has(action.id)}
                onChange={(event) =>
                  setSelection((current) => ({
                    ...current,
                    actions: toggle(current.actions, action.id, event.target.checked),
                  }))
                }
              >
                <strong>{action.name}</strong>{' '}
                <Typography.Text type="secondary">({action.category})</Typography.Text>{' '}
                <code>{[action.executable, ...action.args].join(' ')}</code>
              </Checkbox>
            </div>
          ))
        )}
      </fieldset>
      {detection.modules.length > 0 ? (
        <fieldset className="dwp-import-fieldset">
          <legend>Module gợi ý ({detection.modules.length})</legend>
          {detection.modules.map((module) => (
            <div key={module.id}>
              <Checkbox
                checked={selection.modules.has(module.id)}
                onChange={(event) =>
                  setSelection((current) => ({
                    ...current,
                    modules: toggle(current.modules, module.id, event.target.checked),
                  }))
                }
              >
                <strong>{module.name}</strong>{' '}
                <Typography.Text type="secondary">({module.kind})</Typography.Text>{' '}
                <code>{module.path}</code>
              </Checkbox>
            </div>
          ))}
        </fieldset>
      ) : null}
      <div className="dwp-project-form-row">
        <Button
          type="primary"
          loading={importMutation.isPending}
          onClick={() => importMutation.mutate()}
        >
          Import project
        </Button>
        <Typography.Text type="secondary" role="status">
          {selection.actions.size === 0
            ? 'Chưa chọn action nào — project sẽ được lưu không có action.'
            : `Đã chọn ${selection.actions.size} action, ${selection.modules.size} module.`}
        </Typography.Text>
      </div>
      {importMutation.isError ? (
        <InlineError title="Không import được project" description={importMutation.error.message} />
      ) : null}
    </div>
  );
}

function DetectionOutcome({ detection }: { detection: ProjectDetectionDto }) {
  const warnings = detection.warnings.length > 0 && (
    <Alert
      type="warning"
      showIcon
      title="Cảnh báo từ bộ phát hiện"
      description={
        <ul className="dwp-import-warnings">
          {detection.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      }
    />
  );

  if (detection.status === 'duplicate') {
    return (
      <div className="dwp-project-panel">
        <Alert
          type="info"
          showIcon
          title="Thư mục này đã được đăng ký"
          description="Không thể import lần nữa. Mở project hiện có trong danh sách."
        />
        <DetectionSummary detection={detection} />
        <div>
          <Button
            type="primary"
            onClick={() => navigateTo(`/projects?search=${encodeURIComponent(detection.path)}`)}
          >
            Xem project hiện có
          </Button>
        </div>
      </div>
    );
  }

  if (detection.status === 'conflict' || detection.status === 'unknown') {
    return (
      <div className="dwp-project-panel">
        <Alert
          type="warning"
          showIcon
          title={
            detection.status === 'conflict'
              ? 'Phát hiện nhiều stack được hỗ trợ'
              : 'Không nhận ra stack được hỗ trợ'
          }
          description={
            detection.status === 'conflict'
              ? 'Portal không tự chọn stack hay action khi có xung đột.'
              : 'Thư mục không có manifest được hỗ trợ nên không có action gợi ý.'
          }
        />
        {warnings}
        <DetectionSummary detection={detection} />
        <ManualCreate detection={detection} />
      </div>
    );
  }

  return (
    <div className="dwp-project-panel">
      <Alert type="success" showIcon title="Đã phát hiện project — chưa lưu gì" />
      {warnings}
      <DetectionSummary detection={detection} />
      <ReadyReview detection={detection} />
    </div>
  );
}

export function ProjectImportScreen() {
  const [path, setPath] = useState('');
  const detect = useMutation({ mutationFn: detectProject });
  const trimmed = path.trim();

  const runDetect = () => {
    if (trimmed.length > 0 && !detect.isPending) detect.mutate(trimmed);
  };

  return (
    <div className="dwp-projects-screen">
      <div>
        <Button
          type="link"
          icon={<ArrowLeftOutlined aria-hidden="true" />}
          onClick={() => navigateTo('/projects')}
        >
          Quay lại danh sách
        </Button>
      </div>
      <div className="dwp-project-panel">
        <label htmlFor="import-path">
          <Typography.Text strong>Đường dẫn tuyệt đối tới thư mục project</Typography.Text>
        </label>
        <div className="dwp-project-form-row">
          <Input
            id="import-path"
            value={path}
            placeholder="/home/ban/du-an"
            spellCheck={false}
            onChange={(event) => {
              setPath(event.target.value);
              detect.reset();
            }}
            onPressEnter={runDetect}
          />
          <Button
            type="primary"
            icon={<SearchOutlined aria-hidden="true" />}
            disabled={trimmed.length === 0}
            loading={detect.isPending}
            onClick={runDetect}
          >
            Phát hiện
          </Button>
        </div>
        <Typography.Text type="secondary">
          Phát hiện chỉ đọc thư mục; không ghi database hay file cho tới khi bạn import.
        </Typography.Text>
      </div>
      {detect.isPending ? <LoadingState label="Đang phát hiện project" /> : null}
      {detect.isError ? (
        <InlineError
          title="Không thể phát hiện project"
          description={detect.error.message}
          onRetry={runDetect}
        />
      ) : null}
      {detect.data ? <DetectionOutcome key={detect.data.path} detection={detect.data} /> : null}
    </div>
  );
}
