import { useState } from 'react';
import { Alert, App as AntdApp, Checkbox, Form, Input, Modal, Select, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { WorkspaceMemberDto } from '@dwp/contracts';
import { listActions, listProjects, projectKeys } from '../../api/projects';
import { addWorkspaceMember, updateWorkspaceMember, workspaceKeys } from '../../api/workspaces';
import { useT } from '../../i18n';
import {
  describeWorkspaceError,
  emptyMemberForm,
  formFromMember,
  memberCreateRequest,
  memberUpdateRequest,
  overrideKeysText,
  readinessOptions,
  validateMemberForm,
  type MemberFormValues,
  type WorkspaceFailure,
} from './workspace-model';

type Props = {
  workspaceId: string;
  /** Present when editing; omitted when adding. */
  member?: WorkspaceMemberDto | undefined;
  onClose: () => void;
};

/** Add a member (project + action) or edit one: action, role, readiness and env overrides. */
export function MemberFormModal({ workspaceId, member, onClose }: Props) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const [form] = Form.useForm<MemberFormValues>();
  const projectId = Form.useWatch('projectId', form) as string | undefined;
  const overridesText = Form.useWatch('overridesText', form) as string | undefined;
  const [failure, setFailure] = useState<WorkspaceFailure | null>(null);
  const editing = member !== undefined;

  const projects = useQuery({
    queryKey: projectKeys.list({ includeArchived: false, limit: 200 }),
    queryFn: () => listProjects({ includeArchived: false, limit: 200 }),
  });
  const actions = useQuery({
    queryKey: projectKeys.actions(projectId ?? ''),
    queryFn: () => listActions(projectId ?? ''),
    enabled: Boolean(projectId),
  });

  const save = useMutation({
    mutationFn: async (values: MemberFormValues) => {
      if (!member) return addWorkspaceMember(workspaceId, memberCreateRequest(values));
      const patch = memberUpdateRequest(member, values);
      return patch ? updateWorkspaceMember(workspaceId, member.id, patch) : member;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: workspaceKeys.all });
      void message.success(editing ? t('ws.memberForm.saved') : t('ws.memberForm.added'));
      onClose();
    },
    onError: (error) => setFailure(describeWorkspaceError(error)),
  });

  const submit = () => {
    const values = { ...emptyMemberForm, ...form.getFieldsValue(true) } as MemberFormValues;
    const errors = validateMemberForm(values, !editing);
    form.setFields(
      (['projectId', 'role', 'overridesText'] as const).map((name) => ({
        name,
        errors: errors[name] ? [errors[name] as string] : [],
      })),
    );
    setFailure(null);
    if (Object.keys(errors).length === 0) save.mutate(values);
  };

  const existingKeys = member?.envOverrideKeys ?? [];
  const hasNewOverrides = (overridesText ?? '').trim() !== '';

  return (
    <Modal
      open
      title={editing ? t('ws.memberForm.titleEdit') : t('ws.memberForm.titleAdd')}
      okText={editing ? t('ws.memberForm.okEdit') : t('ws.memberForm.okAdd')}
      cancelText={t('ws.cancel')}
      confirmLoading={save.isPending}
      onOk={submit}
      onCancel={onClose}
      mask={{ closable: false }}
      width={560}
      styles={{ body: { maxHeight: '65vh', overflowY: 'auto' } }}
    >
      <Form<MemberFormValues>
        form={form}
        layout="vertical"
        initialValues={member ? formFromMember(member) : emptyMemberForm}
        onFinish={submit}
        autoComplete="off"
      >
        <Form.Item name="projectId" label={t('ws.memberForm.project')} required>
          <Select
            className="dwp-ws-select"
            disabled={editing}
            placeholder={t('ws.memberForm.projectPlaceholder')}
            loading={projects.isPending}
            showSearch={{ optionFilterProp: 'label' }}
            options={(projects.data?.data ?? []).map((project) => ({
              value: project.id,
              label: project.name,
            }))}
            onChange={() => form.setFieldValue('actionId', null)}
          />
        </Form.Item>
        <Form.Item
          name="actionId"
          label={t('ws.memberForm.action')}
          extra={t('ws.memberForm.actionExtra')}
        >
          <Select
            className="dwp-ws-select"
            allowClear
            disabled={!projectId}
            placeholder={
              projectId ? t('ws.memberForm.actionPlaceholder') : t('ws.memberForm.actionFirst')
            }
            loading={actions.isFetching}
            options={(actions.data ?? []).map((action) => ({
              value: action.id,
              label: action.name,
            }))}
            onChange={(value: string | undefined) => form.setFieldValue('actionId', value ?? null)}
          />
        </Form.Item>
        <Form.Item name="role" label={t('ws.memberForm.role')} extra={t('ws.memberForm.roleExtra')}>
          <Input maxLength={50} />
        </Form.Item>
        <Form.Item name="readiness" label={t('ws.memberForm.readiness')}>
          <Select className="dwp-ws-select" options={readinessOptions()} />
        </Form.Item>
        <Form.Item
          name="overridesText"
          label={t('ws.memberForm.overrides')}
          extra={t('ws.memberForm.overridesExtra')}
        >
          <Input.TextArea
            rows={3}
            spellCheck={false}
            autoComplete="off"
            placeholder={t('ws.memberForm.overridesPlaceholder')}
          />
        </Form.Item>
        {editing ? (
          <div className="dwp-ws-override-keys">
            <Typography.Text type="secondary">{t('ws.memberForm.existing')}</Typography.Text>
            <code>{overrideKeysText(existingKeys)}</code>
            {existingKeys.length > 0 ? (
              <Form.Item name="clearOverrides" valuePropName="checked" noStyle>
                <Checkbox disabled={hasNewOverrides}>{t('ws.memberForm.clear')}</Checkbox>
              </Form.Item>
            ) : null}
          </div>
        ) : null}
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
