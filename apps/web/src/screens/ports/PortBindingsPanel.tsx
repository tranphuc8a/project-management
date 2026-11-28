import { useMemo, useState } from 'react';
import { DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import {
  Alert,
  App as AntdApp,
  Button,
  Modal,
  Table,
  Typography,
  type TableColumnsType,
} from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PortBindingDto, ProjectListItemDto } from '@dwp/contracts';
import { deletePortBinding, listPortBindings, portKeys } from '../../api/ports';
import { EmptyState, ErrorState, InlineError, LoadingState } from '../../design-system';
import { useNarrowViewport } from '../../hooks/useNarrowViewport';
import { bindingTargetLabel, describeBindingError } from './port-model';
import { BindingFormModal } from './BindingFormModal';
import '../processes/processes.css';
import '../projects/projects.css';

function DeleteBindingModal({
  binding,
  targetLabel,
  onClose,
}: {
  binding: PortBindingDto;
  targetLabel: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const remove = useMutation({
    mutationFn: () => deletePortBinding(binding.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: portKeys.all });
      void message.success(`Đã xóa binding cổng ${binding.port}.`);
      onClose();
    },
  });
  return (
    <Modal
      open
      title={`Xóa binding cổng ${binding.port}?`}
      okText="Xóa binding"
      cancelText="Hủy"
      okButtonProps={{ danger: true, loading: remove.isPending }}
      onOk={() => remove.mutate()}
      onCancel={onClose}
    >
      <Typography.Paragraph>
        Liên kết cổng <strong>{binding.port}</strong> với <strong>{targetLabel}</strong> sẽ bị xóa.
        Chỉ cấu hình bị xóa: không có process nào bị dừng và action không bị thay đổi.
      </Typography.Paragraph>
      {remove.isError ? (
        <InlineError
          title="Không xóa được binding"
          description={describeBindingError(remove.error).message}
        />
      ) : null}
    </Modal>
  );
}

/** Port ↔ project/action associations: list, create, edit, delete. */
export function PortBindingsPanel({ projects }: { projects: readonly ProjectListItemDto[] }) {
  const narrow = useNarrowViewport();
  const [editing, setEditing] = useState<PortBindingDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<PortBindingDto | null>(null);

  const bindings = useQuery({
    queryKey: portKeys.bindingList({}),
    queryFn: () => listPortBindings(),
  });
  const names = useMemo(() => {
    const projectNames = new Map(projects.map((project) => [project.id, project.name]));
    const actionNames = new Map(
      projects.flatMap((project) =>
        project.actions.map((action) => [action.id, action.name] as const),
      ),
    );
    return {
      project: (id: string) => projectNames.get(id) ?? id,
      action: (id: string) => actionNames.get(id) ?? id,
    };
  }, [projects]);
  const target = (binding: PortBindingDto) =>
    bindingTargetLabel(binding, names.project, names.action);
  const rows = bindings.data ?? [];

  const rowActions = (binding: PortBindingDto) => (
    <span className="dwp-pp-actions">
      <Button
        size="small"
        icon={<EditOutlined aria-hidden="true" />}
        aria-label={`Sửa binding cổng ${binding.port} của ${target(binding)}`}
        onClick={() => setEditing(binding)}
      >
        Sửa
      </Button>
      <Button
        size="small"
        danger
        icon={<DeleteOutlined aria-hidden="true" />}
        aria-label={`Xóa binding cổng ${binding.port} của ${target(binding)}`}
        onClick={() => setDeleting(binding)}
      >
        Xóa
      </Button>
    </span>
  );

  const columns: TableColumnsType<PortBindingDto> = [
    {
      title: 'Cổng',
      key: 'port',
      width: 90,
      render: (_value, binding) => <span className="dwp-pp-port-number">{binding.port}</span>,
    },
    { title: 'Gán cho', key: 'target', render: (_value, binding) => target(binding) },
    {
      title: 'Nhãn',
      key: 'label',
      render: (_value, binding) =>
        binding.label || <Typography.Text type="secondary">—</Typography.Text>,
    },
    {
      title: 'Thao tác',
      key: 'actions',
      width: 150,
      render: (_value, binding) => rowActions(binding),
    },
  ];

  return (
    <section className="dwp-project-panel" aria-labelledby="port-bindings-heading">
      <div className="dwp-project-form-row">
        <Typography.Title
          level={2}
          id="port-bindings-heading"
          className="dwp-project-section-title"
        >
          Binding cổng ↔ project/action ({rows.length})
        </Typography.Title>
        <span className="dwp-projects-toolbar-spacer" />
        <Button
          icon={<PlusOutlined aria-hidden="true" />}
          onClick={() => setEditing('new')}
          disabled={projects.length === 0}
        >
          Thêm binding
        </Button>
      </div>
      <Typography.Text type="secondary">
        Binding cho portal biết cổng nào thuộc về project hay action nào, để cảnh báo xung đột trước
        khi chạy và không gợi ý cổng đã được gán.
      </Typography.Text>

      {bindings.isPending ? (
        <LoadingState label="Đang tải binding" />
      ) : bindings.isError ? (
        <ErrorState
          title="Không tải được binding"
          description={bindings.error.message}
          onRetry={() => void bindings.refetch()}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          compact
          title="Chưa có binding cổng nào"
          description="Thêm binding để gán cổng cho một project hoặc action."
        />
      ) : narrow ? (
        <ul className="dwp-project-cards" aria-label="Danh sách binding cổng">
          {rows.map((binding) => (
            <li key={binding.id} className="dwp-project-card">
              <span className="dwp-pp-cell">
                <span className="dwp-pp-port-number">Cổng {binding.port}</span>
                <span>{target(binding)}</span>
                {binding.label ? (
                  <Typography.Text type="secondary">{binding.label}</Typography.Text>
                ) : null}
              </span>
              {rowActions(binding)}
            </li>
          ))}
        </ul>
      ) : (
        <div className="dwp-pp-table-wrap">
          <Table
            size="small"
            tableLayout="fixed"
            rowKey="id"
            pagination={false}
            columns={columns}
            dataSource={rows}
            aria-label="Danh sách binding cổng"
          />
        </div>
      )}
      {projects.length === 0 && !bindings.isPending ? (
        <Alert type="info" showIcon title="Cần có project trước khi thêm binding." />
      ) : null}

      {editing ? (
        <BindingFormModal
          key={editing === 'new' ? 'new' : editing.id}
          projects={projects}
          binding={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {deleting ? (
        <DeleteBindingModal
          binding={deleting}
          targetLabel={target(deleting)}
          onClose={() => setDeleting(null)}
        />
      ) : null}
    </section>
  );
}
