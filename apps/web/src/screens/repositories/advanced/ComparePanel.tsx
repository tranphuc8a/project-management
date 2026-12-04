import { useId, useRef, useState } from 'react';
import { Button, Checkbox, Input, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import type { GitCompare } from '@dwp/contracts';
import { getCompare, gitAdvancedKeys } from '../../../api/git-advanced';
import type { GitTarget } from '../../../api/git-target';
import { EmptyState, ErrorState, LoadingState, useContainerSize } from '../../../design-system';
import { useT } from '../../../i18n';
import { describeGitError, formatCommitTime, pluralFiles } from '../git-model';
import { SplitPanes } from '../panes/SplitPanes';
import { CommitFilesList, PatchDiffPane, pickFile } from './CommitPanes';
import { shortSha } from './advanced-model';
import './advanced.css';

/** Wide enough for "files | diff" side by side; narrower stacks the diff under the files. */
const COMPARE_SIDE_BY_SIDE = 640;

/**
 * Compares two commits or refs as a pane of its own: the ref form and the summary on top, then the
 * files that differ and the diff of the selected one (side by side when there is room, stacked
 * otherwise). Ahead/behind, merge base and the commits only on head stay in the summary.
 */
export function ComparePanel({
  target,
  initialBase,
  initialHead,
  onSelectSha,
}: {
  target: GitTarget;
  initialBase: string;
  initialHead: string;
  onSelectSha?: (sha: string) => void;
}) {
  const { t } = useT();
  const id = useId();
  const rootRef = useRef<HTMLElement>(null);
  const { width } = useContainerSize(rootRef);
  const [baseDraft, setBaseDraft] = useState(initialBase);
  const [headDraft, setHeadDraft] = useState(initialHead);
  const [threeDot, setThreeDot] = useState(false);
  const [applied, setApplied] = useState({ base: initialBase, head: initialHead, threeDot: false });
  const [path, setPath] = useState<string | null>(null);

  const compare = useQuery({
    queryKey: gitAdvancedKeys.compare(target, applied.base, applied.head, applied.threeDot),
    queryFn: () => getCompare(target, applied.base, applied.head, applied.threeDot),
    enabled: applied.base !== '' && applied.head !== '',
  });
  const canApply = baseDraft.trim() !== '' && headDraft.trim() !== '';

  return (
    <section
      ref={rootRef}
      className="dwp-adv-detail dwp-compare"
      aria-label={t('adv.compare.aria')}
    >
      <form
        className="dwp-compare-form"
        aria-label={t('adv.compare.formAria')}
        onSubmit={(event) => {
          event.preventDefault();
          if (!canApply) return;
          setPath(null);
          setApplied({ base: baseDraft.trim(), head: headDraft.trim(), threeDot });
        }}
      >
        <label htmlFor={`${id}-base`}>{t('adv.compare.base')}</label>
        <Input
          id={`${id}-base`}
          size="small"
          value={baseDraft}
          onChange={(event) => setBaseDraft(event.target.value)}
          placeholder={t('adv.compare.refPlaceholder')}
        />
        <label htmlFor={`${id}-head`}>{t('adv.compare.head')}</label>
        <Input
          id={`${id}-head`}
          size="small"
          value={headDraft}
          onChange={(event) => setHeadDraft(event.target.value)}
          placeholder={t('adv.compare.refPlaceholder')}
        />
        <Checkbox checked={threeDot} onChange={(event) => setThreeDot(event.target.checked)}>
          {t('adv.compare.threeDot')}
        </Checkbox>
        <Button size="small" htmlType="submit" type="primary" disabled={!canApply}>
          {t('adv.compare.submit')}
        </Button>
      </form>
      {compare.isPending && compare.fetchStatus !== 'idle' ? (
        <LoadingState label={t('adv.compare.loading')} />
      ) : compare.isError ? (
        <ErrorState
          title={t('adv.compare.error')}
          description={describeGitError(compare.error).description}
          onRetry={() => void compare.refetch()}
        />
      ) : compare.data ? (
        <CompareResult
          data={compare.data}
          path={path}
          onPath={setPath}
          onSelectSha={onSelectSha}
          sideBySide={width >= COMPARE_SIDE_BY_SIDE}
        />
      ) : (
        <EmptyState compact title={t('adv.compare.empty')} />
      )}
    </section>
  );
}

function CompareResult({
  data,
  path,
  onPath,
  onSelectSha,
  sideBySide,
}: {
  data: GitCompare;
  path: string | null;
  onPath: (path: string) => void;
  onSelectSha?: ((sha: string) => void) | undefined;
  sideBySide: boolean;
}) {
  const { t } = useT();
  const selected = pickFile(data.files, path);
  const step = (direction: 1 | -1) => {
    if (data.files.length === 0) return;
    const at = data.files.findIndex((file) => file.path === selected);
    const next = data.files[(at + direction + data.files.length) % data.files.length];
    if (next) onPath(next.path);
  };
  const files = (
    <div className="dwp-compare-files">
      <div className="dwp-compare-summary">
        <Typography.Text role="status">
          {t('adv.compare.summary', {
            head: data.head,
            base: data.base,
            ahead: t('adv.compare.commitCount', { n: data.ahead }),
            behind: t('adv.compare.commitCount', { n: data.behind }),
          })}
          {data.mergeBase
            ? t('adv.compare.mergeBase', { sha: shortSha(data.mergeBase) })
            : t('adv.compare.noMergeBase')}
        </Typography.Text>
        <Typography.Text type="secondary">
          {t('adv.compare.stats', {
            files: pluralFiles(data.stats.files),
            additions: data.stats.additions,
            deletions: data.stats.deletions,
            threeDot: data.threeDot ? t('adv.compare.statsThreeDot') : '',
          })}
        </Typography.Text>
        {data.commits.length > 0 ? (
          <>
            <Typography.Text strong>
              {t('adv.compare.onlyHead', { head: data.head })}
            </Typography.Text>
            <ul className="dwp-adv-compare-commits" aria-label={t('adv.compare.onlyHeadAria')}>
              {data.commits.map((commit) => (
                <li key={commit.sha}>
                  <Button type="link" size="small" onClick={() => onSelectSha?.(commit.sha)}>
                    <code>{commit.shortSha}</code>
                  </Button>{' '}
                  {commit.subject}{' '}
                  <Typography.Text type="secondary">
                    · {commit.authorName} · {formatCommitTime(commit.authoredAt)}
                  </Typography.Text>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </div>
      <CommitFilesList
        files={data.files}
        selectedPath={selected}
        onSelect={onPath}
        label={t('adv.compare.filesAria')}
      />
    </div>
  );
  const diff = (
    <PatchDiffPane
      title={t('adv.compare.diffTitle')}
      patch={data.patch}
      files={data.files}
      truncated={data.truncated}
      loading={false}
      path={selected}
      onStep={step}
      emptyTitle={t('adv.compare.identical')}
    />
  );
  return (
    <div className="dwp-compare-body">
      <SplitPanes
        key={sideBySide ? 'compare-h' : 'compare-v'}
        storageKey={sideBySide ? 'repo.compare.h' : 'repo.compare.v'}
        orientation={sideBySide ? 'horizontal' : 'vertical'}
        panes={[
          {
            id: 'files',
            label: t('adv.compare.paneFiles'),
            node: files,
            min: sideBySide ? 240 : 140,
            initial: sideBySide ? 0.38 : 0.4,
          },
          { id: 'diff', label: 'Diff', node: diff, min: sideBySide ? 280 : 160 },
        ]}
      />
    </div>
  );
}
