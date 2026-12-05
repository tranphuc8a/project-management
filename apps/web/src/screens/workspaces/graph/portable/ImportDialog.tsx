import { useEffect, useRef, useState } from 'react';
import { Alert, App as AntdApp, Button, Input, Modal, Select } from 'antd';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { WorkspaceImportReportDto, WorkspaceImportResolution } from '@dwp/contracts';
import {
  applyWorkspaceImport,
  checkWorkspaceImport,
  workspaceKeys,
} from '../../../../api/workspaces';
import { ApiClientError } from '../../../../api/client';
import { describeError, useT } from '../../../../i18n';
import { navigateTo } from '../../../../shell/navigation';
import { workspacePath } from '../../workspace-model';
import {
  importIssueText,
  importWarningText,
  memberNameIn,
  pickerValue,
  SKIP,
  withResolution,
  type ImportFile,
} from './portable-model';
import './portable.css';

/** The report a refused apply (422) carries, if it carries one. */
function reportOf(error: unknown): WorkspaceImportReportDto | null {
  if (!(error instanceof ApiClientError)) return null;
  const report = error.details?.report;
  return typeof report === 'object' && report !== null
    ? (report as WorkspaceImportReportDto)
    : null;
}

/**
 * Review step of an import: the file is read against this machine (`mode: check`, nothing is
 * written), every node shows which project it found, and what is missing or ambiguous is settled
 * here (pick a project or skip the node) before "Nhập" creates a NEW workspace. A taken name must
 * be changed: import never overwrites.
 */
export function ImportDialog({
  file,
  fileKey,
  onClose,
}: {
  file: ImportFile;
  /** Changes with every chosen file, so a new file starts a new check. */
  fileKey: number;
  onClose: () => void;
}) {
  const { t } = useT();
  const { message } = AntdApp.useApp();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [committedName, setCommittedName] = useState<string | null>(null);
  const [resolutions, setResolutions] = useState<Record<string, WorkspaceImportResolution>>({});
  const seeded = useRef(false);

  // The name settles half a second after typing stops, then the file is checked again.
  useEffect(() => {
    if (!seeded.current) return undefined;
    const timer = setTimeout(() => setCommittedName(name.trim()), 400);
    return () => clearTimeout(timer);
  }, [name]);

  const check = useQuery({
    queryKey: [
      'workspaces',
      'import-check',
      fileKey,
      committedName ?? '',
      JSON.stringify(resolutions),
    ],
    queryFn: () =>
      checkWorkspaceImport({
        file,
        ...(committedName ? { name: committedName } : {}),
        resolutions,
      }),
    placeholderData: keepPreviousData,
    gcTime: 0,
    retry: false,
  });
  const report = check.data;
  useEffect(() => {
    if (report && !seeded.current) {
      seeded.current = true;
      setName(report.name);
    }
  }, [report]);

  const apply = useMutation({
    mutationFn: () =>
      applyWorkspaceImport({
        file,
        ...(name.trim() ? { name: name.trim() } : {}),
        resolutions,
      }),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: workspaceKeys.all });
      void message.success(
        t('wsdag.portable.import.done', { name: result.workspace.workspace.name }),
      );
      onClose();
      navigateTo(workspacePath(result.workspace.workspace.id));
    },
    onError: (error) => {
      const refused = reportOf(error);
      if (refused) {
        queryClient.setQueryData(
          ['workspaces', 'import-check', fileKey, committedName ?? '', JSON.stringify(resolutions)],
          refused,
        );
      }
    },
  });

  const nameOf = report ? memberNameIn(report) : (key: string) => key;
  const actionOf = (key: string) =>
    report?.members.find((member) => member.key === key)?.actionName ?? '';
  const stale = name.trim() !== (committedName ?? report?.name ?? '');
  const canApply = report?.canApply === true && !stale && !apply.isPending;
  const checkFailure = check.isError ? describeError(check.error) : null;
  const applyFailure = apply.isError && !reportOf(apply.error) ? describeError(apply.error) : null;

  return (
    <Modal
      open
      width="min(820px, calc(100vw - 16px))"
      title={t('wsdag.portable.import.title')}
      onCancel={() => {
        if (!apply.isPending) onClose();
      }}
      mask={{ closable: false }}
      destroyOnHidden
      styles={{ body: { maxHeight: 'calc(100vh - 220px)', overflowY: 'auto' } }}
      footer={
        <>
          <Button autoFocus disabled={apply.isPending} onClick={onClose}>
            {t('wsdag.portable.import.cancel')}
          </Button>
          <Button
            type="primary"
            disabled={!canApply}
            loading={apply.isPending}
            onClick={() => apply.mutate()}
          >
            {t('wsdag.portable.import.apply')}
          </Button>
        </>
      }
    >
      <div className="dwp-portable" data-testid="dag-import" aria-busy={check.isFetching}>
        <p className="dwp-portable-muted">{t('wsdag.portable.import.intro')}</p>

        {checkFailure ? (
          <Alert
            type="error"
            showIcon
            role="alert"
            title={t('wsdag.portable.import.failed')}
            description={checkFailure.description}
            action={
              <Button size="small" onClick={() => void check.refetch()}>
                {t('wsdag.portable.import.retry')}
              </Button>
            }
          />
        ) : null}
        {applyFailure ? (
          <Alert
            type="error"
            showIcon
            role="alert"
            title={t('wsdag.portable.import.failed')}
            description={applyFailure.description}
          />
        ) : null}

        {!report && !checkFailure ? (
          <p role="status">{t('wsdag.portable.import.checking')}</p>
        ) : null}

        {report ? (
          <>
            <div className="dwp-portable-name">
              <label htmlFor="dwp-import-name" className="dwp-portable-section-title">
                {t('wsdag.portable.import.nameLabel')}
              </label>
              <Input
                id="dwp-import-name"
                value={name}
                maxLength={200}
                aria-describedby="dwp-import-name-hint"
                onChange={(event) => setName(event.target.value)}
              />
              <span id="dwp-import-name-hint" className="dwp-portable-muted">
                {t('wsdag.portable.import.nameHint')}
              </span>
            </div>

            <div role="status" data-testid="dag-import-status">
              {report.canApply && !stale ? (
                <p className="dwp-portable-summary">
                  {t('wsdag.portable.import.summary', {
                    name: report.name,
                    nodes: report.members.filter((m) => m.match !== 'skipped').length,
                    edges: report.dependencyCount,
                  })}{' '}
                  {t('wsdag.portable.import.ready')}
                </p>
              ) : (
                <p className="dwp-portable-summary">
                  {t('wsdag.portable.import.blocked', { n: Math.max(report.issues.length, 1) })}
                </p>
              )}
            </div>

            {report.issues.length > 0 ? (
              <div className="dwp-portable-problems" role="note" data-testid="dag-import-issues">
                <h3 className="dwp-portable-section-title">{t('wsdag.portable.issuesTitle')}</h3>
                <ul className="dwp-portable-list">
                  {report.issues.map((issue, index) => (
                    <li key={`${issue.code}-${issue.key ?? ''}-${index}`}>
                      {importIssueText(issue, nameOf)}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <section aria-labelledby="dwp-import-members-title">
              <h3 id="dwp-import-members-title" className="dwp-portable-section-title">
                {t('wsdag.portable.import.membersTitle', { n: report.members.length })}
              </h3>
              <ul className="dwp-portable-rows dwp-portable-list" data-testid="dag-import-members">
                {report.members.map((member) => {
                  const needs = member.match === 'missing' || member.match === 'ambiguous';
                  const picker = needs || member.match === 'chosen' || member.match === 'skipped';
                  const display = nameOf(member.key);
                  return (
                    <li
                      key={member.key}
                      className="dwp-portable-row"
                      data-needs={needs ? 'true' : undefined}
                      data-testid={`dag-import-row-${member.key}`}
                    >
                      <div className="dwp-portable-row-head">
                        <span className="dwp-portable-row-name">{display}</span>
                        <span className="dwp-portable-tag">
                          {t(
                            `wsdag.portable.match.${member.match}` as 'wsdag.portable.match.matched',
                          )}
                        </span>
                      </div>
                      <span className="dwp-portable-muted">
                        {t('wsdag.portable.row.project', {
                          name: member.project.name,
                          path: member.project.path || '—',
                        })}
                      </span>
                      <span className="dwp-portable-muted">
                        {member.actionName === null
                          ? t('wsdag.portable.row.noAction')
                          : member.actionMissing
                            ? t('wsdag.portable.row.actionMissing', { action: member.actionName })
                            : t('wsdag.portable.row.action', { action: member.actionName })}
                      </span>
                      {member.envOverrideKeys.length > 0 ? (
                        <span className="dwp-portable-muted">
                          {t('wsdag.portable.row.env', {
                            names: member.envOverrideKeys.join(', '),
                          })}
                        </span>
                      ) : null}
                      {picker ? (
                        <Select
                          className="dwp-portable-picker"
                          showSearch
                          allowClear={member.match === 'chosen' || member.match === 'skipped'}
                          aria-label={t('wsdag.portable.chooseProject', { name: display })}
                          placeholder={t('wsdag.portable.choosePlaceholder')}
                          value={pickerValue(resolutions, member.key)}
                          optionFilterProp="label"
                          onChange={(value: string | undefined) =>
                            setResolutions((current) => withResolution(current, member.key, value))
                          }
                          options={[
                            { value: SKIP, label: t('wsdag.portable.skipOption') },
                            ...member.candidates.map((candidate) => ({
                              value: candidate.id,
                              label: `${candidate.name} — ${candidate.path}`,
                            })),
                          ]}
                        />
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </section>

            {report.warnings.length > 0 ? (
              <section
                aria-labelledby="dwp-import-warnings-title"
                data-testid="dag-import-warnings"
              >
                <h3 id="dwp-import-warnings-title" className="dwp-portable-section-title">
                  {t('wsdag.portable.warningsTitle')}
                </h3>
                <ul className="dwp-portable-list">
                  {report.warnings.map((warning, index) => (
                    <li
                      key={`${warning.code}-${warning.key}-${index}`}
                      className="dwp-portable-muted"
                    >
                      {importWarningText(warning, nameOf, actionOf)}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </>
        ) : null}
      </div>
    </Modal>
  );
}
