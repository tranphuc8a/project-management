import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Input, Modal, Popconfirm, Progress, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CloneJobDto } from '@dwp/contracts';
import { cancelCloneJob, getCloneJob, listCloneJobs, repoKeys, startClone } from '../../api/repos';
import { useT } from '../../i18n';
import { navigateTo } from '../../shell/navigation';
import { Field, RepoFailureAlert } from './RepoField';
import {
  buildCloneRequest,
  cloneProgressView,
  cloneTargetPreview,
  deriveDirectoryName,
  describeCloneJobError,
  describeRepoError,
  emptyCloneForm,
  isCloneActive,
  repoPath,
  validateCloneForm,
  visibleCloneJobs,
  type CloneForm,
  type RepoFailure,
  cloneProgressDetail,
} from './repo-model';
import './repositories.css';

/** Progress, result and actions of one clone job (used in the dialog and on the list screen). */
export function CloneJobCard({
  job,
  onCancel,
  cancelling = false,
  onDismiss,
}: {
  job: CloneJobDto;
  onCancel?: () => void;
  cancelling?: boolean;
  onDismiss?: () => void;
}) {
  const { t } = useT();
  const progress = cloneProgressView(job);
  const detail = isCloneActive(job) ? cloneProgressDetail(job) : null;
  const failure = job.state === 'failed' ? describeCloneJobError(job) : null;
  const status =
    job.state === 'failed' ? 'exception' : job.state === 'succeeded' ? 'success' : 'active';
  return (
    <div className="dwp-clone-job" role="group" aria-label={t('rr.cl.job.label', { url: job.url })}>
      <div className="dwp-clone-job-head">
        <Typography.Text strong className="dwp-clone-job-url">
          {job.url}
        </Typography.Text>
        <Typography.Text type="secondary" className="dwp-project-path">
          → {job.targetPath}
          {job.branch ? t('rr.cl.job.branch', { branch: job.branch }) : ''}
          {job.depth ? t('rr.cl.job.depth', { depth: job.depth }) : ''}
        </Typography.Text>
      </div>
      {isCloneActive(job) || job.state === 'succeeded' ? (
        <Progress
          percent={progress.percent ?? 100}
          status={progress.percent === null ? 'active' : status}
          showInfo={progress.percent !== null}
          aria-label={t('rr.cl.job.progressLabel')}
        />
      ) : null}
      <Typography.Text role="status" aria-live="polite">
        {detail ? t('rr.cl.job.status', { label: progress.label, detail }) : progress.label}
      </Typography.Text>
      {failure ? <RepoFailureAlert failure={failure} /> : null}
      {job.state === 'cancelled' ? (
        <Alert
          type="info"
          showIcon
          title={t('rr.cl.job.cancelled.title')}
          description={t('rr.cl.job.cancelled.desc')}
        />
      ) : null}
      {job.state === 'succeeded' && job.projectError ? (
        <Alert
          type="warning"
          showIcon
          title={t('rr.cl.job.projectError')}
          description={job.projectError}
        />
      ) : null}
      <div className="dwp-project-form-row">
        {isCloneActive(job) && onCancel ? (
          <Popconfirm
            title={t('rr.cl.job.confirm.title')}
            description={t('rr.cl.job.confirm.desc', { path: job.targetPath })}
            okText={t('rr.cl.job.confirm.ok')}
            cancelText={t('rr.cl.job.confirm.keep')}
            okButtonProps={{ danger: true }}
            onConfirm={onCancel}
          >
            <Button danger loading={cancelling}>
              {t('rr.cl.job.cancel')}
            </Button>
          </Popconfirm>
        ) : null}
        {job.state === 'succeeded' && job.repo ? (
          <Button
            type="primary"
            onClick={() => navigateTo(repoPath((job.repo as { id: string }).id))}
          >
            {t('rr.cl.job.openRepo')}
          </Button>
        ) : null}
        {job.state === 'succeeded' && job.project ? (
          <Button
            onClick={() =>
              navigateTo(`/projects/${encodeURIComponent((job.project as { id: string }).id)}`)
            }
          >
            {t('rr.cl.job.openProject')}
          </Button>
        ) : null}
        {!isCloneActive(job) && onDismiss ? (
          <Button onClick={onDismiss}>{t('rr.cl.job.dismiss')}</Button>
        ) : null}
      </div>
    </div>
  );
}

function useCancelClone() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) => cancelCloneJob(jobId),
    onSuccess: async (job) => {
      queryClient.setQueryData(repoKeys.cloneJob(job.id), job);
      await queryClient.invalidateQueries({ queryKey: repoKeys.cloneJobs });
    },
  });
}

/** Refreshes the repository list once for every job that finished successfully. */
function useRefreshOnSuccess(jobs: readonly CloneJobDto[]) {
  const queryClient = useQueryClient();
  const seen = useRef(new Set<string>());
  useEffect(() => {
    let changed = false;
    for (const job of jobs) {
      if (job.state === 'succeeded' && !seen.current.has(job.id)) {
        seen.current.add(job.id);
        changed = true;
      }
    }
    if (changed) void queryClient.invalidateQueries({ queryKey: repoKeys.lists });
  }, [jobs, queryClient]);
}

/** Running and recently finished clones above the repository list; polls while any is running. */
export function CloneJobsBanner() {
  const { t } = useT();
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  const cancel = useCancelClone();
  const jobs = useQuery({
    queryKey: repoKeys.cloneJobs,
    queryFn: listCloneJobs,
    refetchInterval: (query) =>
      query.state.data?.some((job) => job.state === 'running') ? 1000 : false,
  });
  const all = jobs.data ?? [];
  useRefreshOnSuccess(all);
  const shown = visibleCloneJobs(all, Date.now(), dismissed);
  if (shown.length === 0) return null;
  return (
    <section className="dwp-project-panel" aria-labelledby="clone-jobs-heading">
      <Typography.Title level={2} id="clone-jobs-heading" className="dwp-project-section-title">
        {t('rr.cl.title')}
      </Typography.Title>
      {shown.map((job) => (
        <CloneJobCard
          key={job.id}
          job={job}
          cancelling={cancel.isPending && cancel.variables === job.id}
          onCancel={() => cancel.mutate(job.id)}
          onDismiss={() => setDismissed((current) => new Set(current).add(job.id))}
        />
      ))}
    </section>
  );
}

/**
 * "Clone từ remote": URL, parent folder, folder name, branch, depth and "also register as a
 * project". Clone is a background job: the dialog follows its progress, can cancel it, and can be
 * closed while it keeps running (the list screen then shows it).
 */
export function CloneRepoModal({ onClose }: { onClose: () => void }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<CloneForm>(emptyCloneForm);
  const [submitted, setSubmitted] = useState(false);
  const [failure, setFailure] = useState<RepoFailure | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const cancel = useCancelClone();

  const errors = validateCloneForm(form);
  const shown = (key: keyof CloneForm) => (submitted ? errors[key] : undefined);
  const set = <K extends keyof CloneForm>(key: K, value: CloneForm[K]) =>
    setForm((current) => ({ ...current, [key]: value }));
  const target = cloneTargetPreview(form);

  const start = useMutation({
    mutationFn: (request: NonNullable<ReturnType<typeof buildCloneRequest>>) => startClone(request),
    onSuccess: async (job) => {
      queryClient.setQueryData(repoKeys.cloneJob(job.id), job);
      await queryClient.invalidateQueries({ queryKey: repoKeys.cloneJobs });
      setJobId(job.id);
    },
    onError: (error) => setFailure(describeRepoError(error)),
  });

  const job = useQuery({
    queryKey: repoKeys.cloneJob(jobId ?? ''),
    queryFn: () => getCloneJob(jobId as string),
    enabled: jobId !== null,
    refetchInterval: (query) => (query.state.data?.state === 'running' ? 1000 : false),
  });
  useRefreshOnSuccess(job.data ? [job.data] : []);

  const submit = () => {
    setSubmitted(true);
    setFailure(null);
    const request = buildCloneRequest(form);
    if (request) start.mutate(request);
  };

  if (jobId !== null) {
    const current = job.data;
    const running = current ? isCloneActive(current) : job.isPending;
    return (
      <Modal
        open
        title={t('rr.cl.title')}
        onCancel={onClose}
        mask={{ closable: false }}
        width={620}
        footer={
          <>
            {current && !running && current.state !== 'succeeded' ? (
              <Button
                onClick={() => {
                  setJobId(null);
                  setFailure(null);
                }}
              >
                {t('rr.cl.back')}
              </Button>
            ) : null}
            <Button autoFocus onClick={onClose}>
              {running ? t('rr.cl.closeBackground') : t('rr.cl.close')}
            </Button>
          </>
        }
      >
        {job.isError ? (
          <RepoFailureAlert failure={describeRepoError(job.error)} />
        ) : current ? (
          <CloneJobCard
            job={current}
            cancelling={cancel.isPending}
            onCancel={() => cancel.mutate(current.id)}
          />
        ) : (
          <Typography.Text role="status">{t('rr.cl.starting')}</Typography.Text>
        )}
      </Modal>
    );
  }

  return (
    <Modal
      open
      title={t('rr.cl.title')}
      onCancel={onClose}
      mask={{ closable: false }}
      width={620}
      footer={
        <>
          <Button disabled={start.isPending} onClick={onClose}>
            {t('rr.cl.cancel')}
          </Button>
          <Button type="primary" loading={start.isPending} onClick={submit}>
            {t('rr.cl.start')}
          </Button>
        </>
      }
    >
      <form
        className="dwp-repo-form"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Field
          id="clone-url"
          label={t('rr.cl.url.label')}
          required
          error={shown('url')}
          help={t('rr.cl.url.help')}
        >
          {(aria) => (
            <Input
              {...aria}
              autoFocus
              value={form.url}
              spellCheck={false}
              placeholder={'git@github.com:acme/app.git'}
              onChange={(event) => set('url', event.target.value)}
            />
          )}
        </Field>
        <Field
          id="clone-parent"
          label={t('rr.cl.parent.label')}
          required
          error={shown('parentDir')}
          help={t('rr.cl.parent.help')}
        >
          {(aria) => (
            <Input
              {...aria}
              value={form.parentDir}
              spellCheck={false}
              placeholder={'/home/dev/work'}
              onChange={(event) => set('parentDir', event.target.value)}
            />
          )}
        </Field>
        <Field
          id="clone-dir"
          label={t('rr.cl.dir.label')}
          error={shown('directoryName')}
          help={
            deriveDirectoryName(form.url)
              ? t('rr.cl.dir.helpDerived', { name: deriveDirectoryName(form.url) })
              : t('rr.cl.dir.helpUrl')
          }
        >
          {(aria) => (
            <Input
              {...aria}
              value={form.directoryName}
              spellCheck={false}
              onChange={(event) => set('directoryName', event.target.value)}
            />
          )}
        </Field>
        <div className="dwp-repo-form-pair">
          <Field id="clone-branch" label={t('rr.cl.branch.label')} error={shown('branch')}>
            {(aria) => (
              <Input
                {...aria}
                value={form.branch}
                spellCheck={false}
                placeholder={t('rr.cl.branch.placeholder')}
                onChange={(event) => set('branch', event.target.value)}
              />
            )}
          </Field>
          <Field
            id="clone-depth"
            label={t('rr.cl.depth.label')}
            error={shown('depth')}
            help={t('rr.cl.depth.help')}
          >
            {(aria) => (
              <Input
                {...aria}
                value={form.depth}
                inputMode="numeric"
                placeholder={t('rr.cl.depth.placeholder')}
                onChange={(event) => set('depth', event.target.value)}
              />
            )}
          </Field>
        </div>
        <Field id="clone-name" label={t('rr.cl.name.label')}>
          {(aria) => (
            <Input
              {...aria}
              value={form.name}
              maxLength={200}
              onChange={(event) => set('name', event.target.value)}
            />
          )}
        </Field>
        <Checkbox
          checked={form.asProject}
          onChange={(event) => set('asProject', event.target.checked)}
        >
          {t('rr.cl.asProject')}
        </Checkbox>
        {target ? (
          <Typography.Text type="secondary" className="dwp-project-path">
            {t('rr.cl.target', { target })}
          </Typography.Text>
        ) : null}
        <Alert
          type="info"
          showIcon
          title={t('rr.cl.auth.title')}
          description={t('rr.cl.auth.desc')}
        />
        {failure ? <RepoFailureAlert failure={failure} onClose={() => setFailure(null)} /> : null}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </Modal>
  );
}
