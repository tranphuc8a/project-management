import { useState } from 'react';
import { Alert, App as AntdApp, Form, Input, Modal, Select } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { WorkspaceDto } from '@dwp/contracts';
import { envKeys, listEnvProfiles } from '../../api/environments';
import { createWorkspace, updateWorkspace, workspaceKeys } from '../../api/workspaces';
import { useT } from '../../i18n';
import {
  describeWorkspaceError,
  emptyWorkspaceForm,
  validateWorkspaceForm,
  workspaceCreateRequest,
  workspacePatch,
  type WorkspaceFailure,
  type WorkspaceFormValues,
} from './workspace-model';

type Props = {
  /** Present when editing; omitted when creating. */
  workspace?: WorkspaceDto | undefined;
  onClose: () => void;
  onSaved?: (workspace: WorkspaceDto) => void;
};

/** Create or edit a workspace record (name, description, shared environment profile). */
export function WorkspaceFormModal({ workspace, onClose, onSaved }: Props) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const [form] = Form.useForm<WorkspaceFormValues>();
  const [failure, setFailure] = useState<WorkspaceFailure | null>(null);
  const editing = workspace !== undefined;
  const profiles = useQuery({ queryKey: envKeys.profiles, queryFn: listEnvProfiles });

  const save = useMutation({
    mutationFn: async (values: WorkspaceFormValues) => {
      if (!workspace) return createWorkspace(workspaceCreateRequest(values));
      const patch = workspacePatch(values, workspace);
      return patch ? updateWorkspace(workspace.id, patch) : workspace;
    },
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({ queryKey: workspaceKeys.all });
      void message.success(
        editing ? t('ws.form.saved') : t('ws.form.created', { name: saved.name }),
      );
      onSaved?.(saved);
      onClose();
    },
    onError: (error) => {
      const described = describeWorkspaceError(error);
      setFailure(described);
      if (described.code === 'WORKSPACE_NAME_CONFLICT') {
        form.setFields([{ name: 'name', errors: [t('ws.form.nameTaken')] }]);
      }
    },
  });

  const submit = () => {
    const values = { ...emptyWorkspaceForm, ...form.getFieldsValue(true) } as WorkspaceFormValues;
    const errors = validateWorkspaceForm(values);
    form.setFields(
      (['name', 'description'] as const).map((name) => ({
        name,
        errors: errors[name] ? [errors[name] as string] : [],
      })),
    );
    setFailure(null);
    if (Object.keys(errors).length === 0) save.mutate(values);
  };

  return (
    <Modal
      open
      title={editing ? t('ws.form.titleEdit', { name: workspace.name }) : t('workspaces.create')}
      okText={editing ? t('ws.form.okEdit') : t('workspaces.create')}
      cancelText={t('ws.cancel')}
      confirmLoading={save.isPending}
      onOk={submit}
      onCancel={onClose}
      mask={{ closable: false }}
      width={520}
    >
      <Form<WorkspaceFormValues>
        form={form}
        layout="vertical"
        initialValues={
          workspace
            ? {
                name: workspace.name,
                description: workspace.description,
                sharedEnvProfileId: workspace.sharedEnvProfileId,
              }
            : emptyWorkspaceForm
        }
        onFinish={submit}
        autoComplete="off"
      >
        <Form.Item name="name" label={t('ws.form.name')} required>
          <Input maxLength={200} />
        </Form.Item>
        <Form.Item name="description" label={t('ws.form.description')}>
          <Input.TextArea rows={2} maxLength={4000} />
        </Form.Item>
        <Form.Item
          name="sharedEnvProfileId"
          label={t('ws.form.sharedProfile')}
          extra={t('ws.form.sharedExtra')}
        >
          <Select
            className="dwp-ws-select"
            allowClear
            placeholder={t('ws.form.sharedPlaceholder')}
            loading={profiles.isPending}
            options={(profiles.data ?? []).map((profile) => ({
              value: profile.id,
              label: profile.name,
            }))}
            onChange={(value: string | undefined) =>
              form.setFieldValue('sharedEnvProfileId', value ?? null)
            }
          />
        </Form.Item>
      </Form>
      {failure ? (
        <Alert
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
