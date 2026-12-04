import { useEffect, useState } from 'react';
import { Alert, Checkbox, Form, Input, Modal, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { cancelCloneJob, getCloneJob, repoKeys, startClone } from '../../api/repos';
import { projectKeys } from '../../api/projects';
import { useFeature } from '../../api/features';
import { useT } from '../../i18n';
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
  const { t } = useT();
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
      if (!request) throw new Error(t('projects.clone.invalid'));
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
      title={t('projects.clone.title')}
      okText={t('projects.clone.ok')}
      cancelText={
        active
          ? t('projects.clone.closeBackground')
          : running
            ? t('projects.btn.close')
            : t('projects.btn.cancel')
      }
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
          title={t('projects.clone.unsupportedTitle')}
          description={t('projects.clone.unsupportedDesc')}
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
                {t('projects.clone.background')}
              </Typography.Paragraph>
            ) : null}
            {failedProject ? (
              <Alert
                style={{ marginTop: 'var(--dwp-space-2)' }}
                type="info"
                showIcon
                title={t('projects.clone.registeredTitle')}
                description={t('projects.clone.registeredDesc')}
              />
            ) : null}
          </>
        ) : job.isError ? (
          <RepoFailureAlert failure={describeRepoError(job.error)} />
        ) : (
          <p role="status">{t('projects.clone.starting')}</p>
        )
      ) : (
        <Form layout="vertical" onFinish={submit} requiredMark="optional">
          <Form.Item
            label={t('projects.clone.urlLabel')}
            htmlFor="clone-url"
            required
            extra={t('projects.clone.urlExtra')}
            validateStatus={touched && errors.url ? 'error' : ''}
            help={touched ? errors.url : undefined}
          >
            <Input
              id="clone-url"
              value={form.url}
              placeholder={'https://host/org/repo.git'}
              onChange={(event) => set({ url: event.target.value })}
            />
          </Form.Item>
          <Form.Item
            label={t('projects.clone.parentLabel')}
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
            label={t('projects.clone.dirLabel')}
            htmlFor="clone-name"
            extra={preview ? t('projects.clone.dirPreview', { path: preview }) : undefined}
            validateStatus={touched && errors.directoryName ? 'error' : ''}
            help={touched ? errors.directoryName : undefined}
          >
            <Input
              id="clone-name"
              value={form.directoryName}
              placeholder={t('projects.clone.dirPlaceholder')}
              onChange={(event) => set({ directoryName: event.target.value })}
            />
          </Form.Item>
          <Form.Item
            label={t('projects.clone.branchLabel')}
            htmlFor="clone-branch"
            validateStatus={touched && errors.branch ? 'error' : ''}
            help={touched ? errors.branch : undefined}
          >
            <Input
              id="clone-branch"
              value={form.branch}
              placeholder={t('projects.clone.branchPlaceholder')}
              onChange={(event) => set({ branch: event.target.value })}
            />
          </Form.Item>
          <Form.Item>
            <Checkbox
              checked={form.asProject}
              onChange={(event) => set({ asProject: event.target.checked })}
            >
              {t('projects.clone.asProject')}
            </Checkbox>
          </Form.Item>
          {form.asProject ? (
            <Form.Item label={t('projects.clone.projectName')} htmlFor="clone-project-name">
              <Input
                id="clone-project-name"
                value={projectName}
                placeholder={t('projects.clone.projectNamePlaceholder')}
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
