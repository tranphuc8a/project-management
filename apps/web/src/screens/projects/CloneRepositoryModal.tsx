import { useEffect, useState } from 'react';
import { Alert, Checkbox, Form, Input, Modal, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { cancelCloneJob, getCloneJob, repoKeys, startClone } from '../../api/repos';
import { projectKeys } from '../../api/projects';
import { useFeature } from '../../api/features';
import { navigateTo } from '../../shell/navigation';
import { CloneJobCard } from '../repositories/CloneRepoModal';
import { RepoFailureAlert } from '../repositories/RepoField';
import {
  buildCloneRequest,
  cloneTargetPreview,
  describeRepoError,
  emptyCloneForm,
  isCloneActive,
  validateCloneForm,
  type CloneForm,
} from '../repositories/repo-model';

/**
 * "Clone từ remote" on the Projects page: starts `POST /repos/clone` with `asProject`, follows the
 * background job (progress, cancel) and opens the new project when it is done. Authentication is
 * whatever the machine already has (ssh-agent, credential helper); no secret is typed here.
 * The form model and the job card are the Repositories screen's own, imported rather than copied.
 */
export function CloneRepositoryModal({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const feature = useFeature('repos.clone');
  const [form, setForm] = useState<CloneForm>({ ...emptyCloneForm, asProject: true });
  const [projectName, setProjectName] = useState('');
  const [touched, setTouched] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);

  const errors = validateCloneForm(form);
  const preview = cloneTargetPreview(form);
  const set = (patch: Partial<CloneForm>) => setForm((current) => ({ ...current, ...patch }));

  const start = useMutation({
    mutationFn: () => {
      const request = buildCloneRequest(form);
      if (!request) throw new Error('Biểu mẫu chưa hợp lệ.');
      return startClone({
        ...request,
        ...(form.asProject
          ? { asProject: projectName.trim() ? { name: projectName.trim() } : {} }
          : {}),
      });
    },
    onSuccess: (job) => setJobId(job.id),
  });

  const job = useQuery({
    queryKey: repoKeys.cloneJob(jobId ?? ''),
    queryFn: () => getCloneJob(jobId as string),
    enabled: jobId !== null,
    refetchInterval: (query) =>
      query.state.data && !isCloneActive(query.state.data) ? false : 1000,
  });
  const cancel = useMutation({
    mutationFn: () => cancelCloneJob(jobId as string),
    onSuccess: (cancelled) => queryClient.setQueryData(repoKeys.cloneJob(cancelled.id), cancelled),
  });

  const running = jobId !== null;
  const current = job.data;
  const createdProject = current?.state === 'succeeded' ? current.project : null;
  const failedProject = current?.state === 'succeeded' && current.projectError !== null;
  // A clean success goes straight to the new project; a failed project creation stays on screen.
  useEffect(() => {
    if (!createdProject) return;
    void queryClient.invalidateQueries({ queryKey: projectKeys.lists });
    void queryClient.invalidateQueries({ queryKey: repoKeys.all });
    onClose();
    navigateTo(`/projects/${encodeURIComponent(createdProject.id)}`);
  }, [createdProject, queryClient, onClose]);

  const active = running && (current === undefined || isCloneActive(current));
  // Closing while the job runs leaves it running in the background (the card's own "Hủy clone"
  // is what stops it): the lists are refreshed so the result shows up once it is done.
  const close = () => {
    if (jobId !== null) {
      void queryClient.invalidateQueries({ queryKey: projectKeys.lists });
      void queryClient.invalidateQueries({ queryKey: repoKeys.all });
    }
    onClose();
  };

  const submit = () => {
    setTouched(true);
    if (Object.keys(errors).length === 0 && feature.supported) start.mutate();
  };

  return (
    <Modal
      open
      title="Clone từ remote"
      okText="Clone"
      cancelText={active ? 'Đóng (clone vẫn chạy nền)' : running ? 'Đóng' : 'Hủy'}
      okButtonProps={{
        loading: start.isPending,
        disabled: !feature.supported || running,
        style: running ? { display: 'none' } : {},
      }}
      onOk={submit}
      onCancel={close}
      mask={{ closable: false }}
    >
      {!feature.supported ? (
        <Alert
          type="info"
          showIcon
          title="Máy chủ chưa hỗ trợ clone"
          description="Biểu mẫu đã sẵn sàng; nút Clone sẽ bật khi máy chủ công bố tính năng clone."
          style={{ marginBottom: 'var(--dwp-space-3)' }}
        />
      ) : null}
      {running ? (
        current ? (
          <>
            <CloneJobCard
              job={current}
              onCancel={() => cancel.mutate()}
              cancelling={cancel.isPending}
            />
            {active ? (
              <Typography.Paragraph
                type="secondary"
                id="clone-background-note"
                style={{ marginTop: 'var(--dwp-space-2)', marginBottom: 0 }}
              >
                Có thể đóng hộp này: clone tiếp tục ở nền, xem tiến độ ở màn Repositories. Chỉ nút
                "Hủy clone" mới dừng clone.
              </Typography.Paragraph>
            ) : null}
            {failedProject ? (
              <Alert
                style={{ marginTop: 'var(--dwp-space-2)' }}
                type="info"
                showIcon
                title="Repository đã được clone và đăng ký"
                description="Chỉ việc tạo project gặp lỗi (xem trên); file vẫn nguyên vẹn."
              />
            ) : null}
          </>
        ) : job.isError ? (
          <RepoFailureAlert failure={describeRepoError(job.error)} />
        ) : (
          <p role="status">Đang bắt đầu clone…</p>
        )
      ) : (
        <Form layout="vertical" onFinish={submit} requiredMark="optional">
          <Form.Item
            label="Địa chỉ remote"
            htmlFor="clone-url"
            required
            extra="Xác thực dùng ssh key hoặc credential helper của máy này; portal không lưu mật khẩu hay token."
            validateStatus={touched && errors.url ? 'error' : ''}
            help={touched ? errors.url : undefined}
          >
            <Input
              id="clone-url"
              value={form.url}
              placeholder="https://host/org/repo.git"
              onChange={(event) => set({ url: event.target.value })}
            />
          </Form.Item>
          <Form.Item
            label="Thư mục cha"
            htmlFor="clone-directory"
            required
            validateStatus={touched && errors.parentDir ? 'error' : ''}
            help={touched ? errors.parentDir : undefined}
          >
            <Input
              id="clone-directory"
              value={form.parentDir}
              onChange={(event) => set({ parentDir: event.target.value })}
            />
          </Form.Item>
          <Form.Item
            label="Tên thư mục clone"
            htmlFor="clone-name"
            extra={preview ? `Sẽ clone vào ${preview}` : undefined}
            validateStatus={touched && errors.directoryName ? 'error' : ''}
            help={touched ? errors.directoryName : undefined}
          >
            <Input
              id="clone-name"
              value={form.directoryName}
              placeholder="Mặc định: tên repo"
              onChange={(event) => set({ directoryName: event.target.value })}
            />
          </Form.Item>
          <Form.Item
            label="Nhánh"
            htmlFor="clone-branch"
            validateStatus={touched && errors.branch ? 'error' : ''}
            help={touched ? errors.branch : undefined}
          >
            <Input
              id="clone-branch"
              value={form.branch}
              placeholder="Mặc định của remote"
              onChange={(event) => set({ branch: event.target.value })}
            />
          </Form.Item>
          <Form.Item>
            <Checkbox
              checked={form.asProject}
              onChange={(event) => set({ asProject: event.target.checked })}
            >
              Đăng ký thành project sau khi clone
            </Checkbox>
          </Form.Item>
          {form.asProject ? (
            <Form.Item label="Tên project" htmlFor="clone-project-name">
              <Input
                id="clone-project-name"
                value={projectName}
                placeholder="Mặc định: tên thư mục"
                onChange={(event) => setProjectName(event.target.value)}
              />
            </Form.Item>
          ) : null}
        </Form>
      )}
      {start.isError ? <RepoFailureAlert failure={describeRepoError(start.error)} /> : null}
    </Modal>
  );
}
