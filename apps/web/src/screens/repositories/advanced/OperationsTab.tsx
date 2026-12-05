import { useId, useMemo, useState, type ReactNode } from 'react';
import {
  App as AntdApp,
  AutoComplete,
  Alert,
  Button,
  Checkbox,
  Input,
  InputNumber,
  Radio,
  Typography,
} from 'antd';
import { useQuery } from '@tanstack/react-query';
import type { GitMergeStrategy, GitResetMode } from '@dwp/contracts';
import {
  cherryPickGit,
  commitAdvancedGit,
  getCompare,
  getRepoState,
  gitAdvancedKeys,
  listBranches,
  mergeGit,
  revertGit,
} from '../../../api/git-advanced';
import type { GitTarget } from '../../../api/git-target';
import { ErrorState, LoadingState } from '../../../design-system';
import { useT, type PlainKey } from '../../../i18n';
import { describeGitError } from '../git-model';
import { GitFailureAlert } from '../GitFailureAlert';
import { LockNotice, ResultNotice, useLockReason } from './AdvancedShared';
import { RebaseTodoEditor } from './RebaseTodoEditor';
import { RepoStateBanner } from './RepoStateBanner';
import type { AdvancedActions } from './useAdvancedAction';
import { useAdvancedAction } from './useAdvancedAction';
import { useAdvancedDestructive } from './useDestructive';
import type { AdvancedTabProps } from './advanced-model';
import { translateGitText } from '../git-consequences';
import './advanced.css';

type Section =
  'merge' | 'rebase' | 'rebase-i' | 'cherry-pick' | 'revert' | 'commit' | 'amend' | 'reset';

const sections: Array<{ value: Section; label: string }> = [
  { value: 'merge', label: 'Merge' },
  { value: 'rebase', label: 'Rebase' },
  { value: 'rebase-i', label: 'Rebase -i' },
  { value: 'cherry-pick', label: 'Cherry-pick' },
  { value: 'revert', label: 'Revert' },
  { value: 'commit', label: 'Commit' },
  { value: 'amend', label: 'Amend' },
  { value: 'reset', label: 'Reset' },
];

/** Splits "a1b2 c3d4, e5f6" or one sha per line into distinct tokens. */
export function parseShaList(text: string): string[] {
  return [...new Set(text.split(/[\s,]+/).filter((token) => token.length > 0))];
}

function useRefOptions(target: GitTarget) {
  const branches = useQuery({
    queryKey: gitAdvancedKeys.branches(target),
    queryFn: () => listBranches(target),
  });
  return useMemo(
    () => (branches.data?.branches ?? []).map((branch) => ({ value: branch.name })),
    [branches.data],
  );
}

/**
 * Merge, rebase (plain and interactive), cherry-pick, revert, commit, amend and reset. While the
 * repository is mid-operation every one of them is disabled with the reason spelled out; the only
 * way forward is the banner (continue / skip / abort) and the Conflicts tab.
 */
export function OperationsTab({ target, onOpenTab }: AdvancedTabProps) {
  const { t } = useT();
  const [section, setSection] = useState<Section>('merge');
  const actions = useAdvancedAction(target);
  const { reason } = useLockReason(target);

  return (
    <div className="dwp-adv-tab">
      <RepoStateBanner target={target} {...(onOpenTab ? { onOpenTab } : {})} />
      <LockNotice reason={reason} />
      <Radio.Group
        className="dwp-adv-sections"
        optionType="button"
        buttonStyle="solid"
        value={section}
        aria-label={t('adv.ops.choose')}
        options={sections}
        onChange={(event) => setSection(event.target.value as Section)}
      />
      {actions.failure ? (
        <GitFailureAlert failure={actions.failure} onClose={actions.clear} />
      ) : null}
      {actions.failure?.kind === 'conflicts' && onOpenTab ? (
        <Button onClick={() => onOpenTab('conflicts')}>{t('adv.ops.openConflicts')}</Button>
      ) : null}
      <ResultNotice result={actions.result} onClose={actions.clear} />
      <div className="dwp-adv-card">
        {section === 'merge' ? (
          <MergeForm target={target} actions={actions} locked={reason} />
        ) : null}
        {section === 'rebase' ? (
          <RebaseForm target={target} actions={actions} locked={reason} />
        ) : null}
        {section === 'rebase-i' ? (
          <InteractiveRebase target={target} actions={actions} locked={reason} />
        ) : null}
        {section === 'cherry-pick' ? (
          <CherryPickForm target={target} actions={actions} locked={reason} />
        ) : null}
        {section === 'revert' ? (
          <RevertForm target={target} actions={actions} locked={reason} />
        ) : null}
        {section === 'commit' ? (
          <CommitForm target={target} actions={actions} locked={reason} />
        ) : null}
        {section === 'amend' ? (
          <AmendForm target={target} actions={actions} locked={reason} />
        ) : null}
        {section === 'reset' ? (
          <ResetForm target={target} actions={actions} locked={reason} />
        ) : null}
      </div>
    </div>
  );
}

type FormProps = { target: GitTarget; actions: AdvancedActions; locked: string | null };

function Field({
  id,
  label,
  children,
  hint,
}: {
  id: string;
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <div className="dwp-adv-field">
      <label htmlFor={id}>{label}</label>
      {children}
      {hint ? (
        <Typography.Text type="secondary" className="dwp-adv-hint">
          {hint}
        </Typography.Text>
      ) : null}
    </div>
  );
}

function RefInput({
  id,
  value,
  onChange,
  target,
  placeholder,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  target: GitTarget;
  placeholder?: string;
}) {
  const { t } = useT();
  const options = useRefOptions(target);
  return (
    <AutoComplete
      id={id}
      className="dwp-adv-ref-input"
      value={value}
      options={options}
      onChange={onChange}
      placeholder={placeholder ?? t('adv.ops.refPlaceholder')}
      filterOption={(input, option) =>
        (option?.value ?? '').toLowerCase().includes(input.toLowerCase())
      }
    />
  );
}

function SubmitRow({ children, locked }: { children: ReactNode; locked: string | null }) {
  return (
    <div className="dwp-adv-actions">
      {children}
      {locked ? (
        <Typography.Text type="secondary" className="dwp-adv-hint">
          {locked}
        </Typography.Text>
      ) : null}
    </div>
  );
}

function useNotify(actions: AdvancedActions) {
  const { message } = AntdApp.useApp();
  return async (label: string, fn: Parameters<AdvancedActions['run']>[1]) => {
    const done = await actions.run(label, fn);
    if (done && done.repoState?.state === 'idle')
      void message.success(translateGitText(done.summary));
    return done;
  };
}

// --- Merge -----------------------------------------------------------------------------------

function MergeForm({ target, actions, locked }: FormProps) {
  const { t } = useT();
  const id = useId();
  const [ref, setRef] = useState('');
  const [strategy, setStrategy] = useState<GitMergeStrategy>('default');
  const [squash, setSquash] = useState(false);
  const [message, setMessage] = useState('');
  const run = useNotify(actions);
  const state = useQuery({
    queryKey: gitAdvancedKeys.state(target),
    queryFn: () => getRepoState(target),
  });
  const submit = () =>
    run('merge', () =>
      mergeGit(target, {
        ref: ref.trim(),
        strategy,
        squash,
        ...(message.trim() ? { message: message.trim() } : {}),
      }),
    );
  return (
    <form
      className="dwp-adv-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!locked && ref.trim()) void submit();
      }}
    >
      <Typography.Title level={3} className="dwp-adv-card-title">
        {t('adv.ops.mergeTitle', { branch: state.data?.branch ? ` (${state.data.branch})` : '' })}
      </Typography.Title>
      <Field id={`${id}-ref`} label={t('adv.ops.mergeSource')} hint={t('adv.ops.mergeSourceHint')}>
        <RefInput id={`${id}-ref`} value={ref} onChange={setRef} target={target} />
      </Field>
      <fieldset className="dwp-adv-fieldset">
        <legend>{t('adv.ops.strategy')}</legend>
        <Radio.Group
          value={strategy}
          onChange={(event) => setStrategy(event.target.value as GitMergeStrategy)}
        >
          <Radio value="default">{t('adv.ops.strategyDefault')}</Radio>
          <Radio value="no-ff">{t('adv.ops.strategyNoFf')}</Radio>
          <Radio value="ff-only">{t('adv.ops.strategyFfOnly')}</Radio>
        </Radio.Group>
      </fieldset>
      <Checkbox checked={squash} onChange={(event) => setSquash(event.target.checked)}>
        {t('adv.ops.squash')}
      </Checkbox>
      {squash ? (
        <Typography.Text type="secondary" className="dwp-adv-hint">
          {t('adv.ops.squashHint')}
        </Typography.Text>
      ) : null}
      <Field id={`${id}-msg`} label={t('adv.ops.mergeMessage')}>
        <Input.TextArea
          id={`${id}-msg`}
          autoSize={{ minRows: 2, maxRows: 6 }}
          value={message}
          onChange={(event) => setMessage(event.target.value)}
        />
      </Field>
      <SubmitRow locked={locked}>
        <Button
          type="primary"
          htmlType="submit"
          disabled={locked !== null || !ref.trim() || actions.busy}
          loading={actions.pending === 'merge'}
        >
          {'Merge'}
        </Button>
      </SubmitRow>
    </form>
  );
}

// --- Rebase ----------------------------------------------------------------------------------

function RebaseForm({ target, actions, locked }: FormProps) {
  const { t } = useT();
  const id = useId();
  const [onto, setOnto] = useState('');
  const destructive = useAdvancedDestructive(target, actions);
  return (
    <form
      className="dwp-adv-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!locked && onto.trim()) {
          destructive.start({ operation: 'rebase', onto: onto.trim(), onConflict: 'stop' });
        }
      }}
    >
      <Typography.Title level={3} className="dwp-adv-card-title">
        {t('adv.ops.rebaseTitle')}
      </Typography.Title>
      <Alert
        type="warning"
        showIcon
        title={t('adv.ops.rebaseWarnTitle')}
        description={t('adv.ops.rebaseWarn')}
      />
      <Field id={`${id}-onto`} label={t('adv.ops.onto')}>
        <RefInput id={`${id}-onto`} value={onto} onChange={setOnto} target={target} />
      </Field>
      <SubmitRow locked={locked}>
        <Button
          type="primary"
          htmlType="submit"
          disabled={locked !== null || !onto.trim() || actions.busy}
        >
          {t('adv.ops.review')}
        </Button>
      </SubmitRow>
      {destructive.dialog}
    </form>
  );
}

function InteractiveRebase({ target, actions, locked }: FormProps) {
  const { t } = useT();
  const id = useId();
  const [draft, setDraft] = useState('');
  const [loaded, setLoaded] = useState<string | null>(null);
  const compare = useQuery({
    queryKey: gitAdvancedKeys.compare(target, loaded ?? '', 'HEAD', false),
    queryFn: () => getCompare(target, loaded ?? '', 'HEAD'),
    enabled: loaded !== null,
  });
  return (
    <div className="dwp-adv-form">
      <Typography.Title level={3} className="dwp-adv-card-title">
        {t('adv.ops.rebaseITitle')}
      </Typography.Title>
      <form
        className="dwp-adv-inline"
        onSubmit={(event) => {
          event.preventDefault();
          if (draft.trim()) setLoaded(draft.trim());
        }}
      >
        <Field id={`${id}-onto`} label={t('adv.ops.onto')} hint={t('adv.ops.ontoHint')}>
          <RefInput id={`${id}-onto`} value={draft} onChange={setDraft} target={target} />
        </Field>
        <Button htmlType="submit" disabled={!draft.trim()} loading={compare.isFetching}>
          {t('adv.ops.loadCommits')}
        </Button>
      </form>
      {loaded === null ? null : compare.isPending ? (
        <LoadingState label={t('adv.ops.loadingCommits')} />
      ) : compare.isError ? (
        <ErrorState
          title={t('adv.ops.commitsError')}
          description={describeGitError(compare.error).description}
          onRetry={() => void compare.refetch()}
        />
      ) : compare.data.ahead > compare.data.commits.length ? (
        <Alert
          type="error"
          showIcon
          role="alert"
          title={t('adv.ops.tooMany')}
          description={t('adv.ops.tooManyHint', {
            ahead: compare.data.ahead,
            range: `${loaded}..HEAD`,
            got: compare.data.commits.length,
          })}
        />
      ) : (
        <RebaseTodoEditor
          key={`${loaded}:${compare.data.headSha}`}
          target={target}
          actions={actions}
          onto={loaded}
          commitsNewestFirst={compare.data.commits}
          disabledReason={locked}
        />
      )}
    </div>
  );
}

// --- Cherry-pick, revert ---------------------------------------------------------------------

function CherryPickForm({ target, actions, locked }: FormProps) {
  const { t } = useT();
  const id = useId();
  const [text, setText] = useState('');
  const [noCommit, setNoCommit] = useState(false);
  const [mainline, setMainline] = useState<number | null>(null);
  const run = useNotify(actions);
  const shas = parseShaList(text);
  const tooMany = shas.length > 50;
  return (
    <form
      className="dwp-adv-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (locked || shas.length === 0 || tooMany) return;
        void run('cherry-pick', () =>
          cherryPickGit(target, { shas, noCommit, ...(mainline ? { mainline } : {}) }),
        );
      }}
    >
      <Typography.Title level={3} className="dwp-adv-card-title">
        {t('adv.ops.cherryTitle')}
      </Typography.Title>
      <Field id={`${id}-shas`} label={t('adv.ops.cherryShas')} hint={t('adv.ops.cherryHint')}>
        <Input.TextArea
          id={`${id}-shas`}
          autoSize={{ minRows: 2, maxRows: 8 }}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </Field>
      {tooMany ? (
        <Typography.Text type="danger" role="alert">
          {t('adv.ops.cherryTooMany', { n: shas.length })}
        </Typography.Text>
      ) : null}
      <Checkbox checked={noCommit} onChange={(event) => setNoCommit(event.target.checked)}>
        {t('adv.ops.noCommit')}
      </Checkbox>
      <Field id={`${id}-mainline`} label={t('adv.ops.mainline')}>
        <InputNumber
          id={`${id}-mainline`}
          min={1}
          max={20}
          value={mainline}
          onChange={setMainline}
        />
      </Field>
      <SubmitRow locked={locked}>
        <Button
          type="primary"
          htmlType="submit"
          disabled={locked !== null || shas.length === 0 || tooMany || actions.busy}
          loading={actions.pending === 'cherry-pick'}
        >
          {shas.length > 1 ? t('adv.ops.cherryRunN', { n: shas.length }) : t('adv.ops.cherryRun')}
        </Button>
      </SubmitRow>
    </form>
  );
}

function RevertForm({ target, actions, locked }: FormProps) {
  const { t } = useT();
  const id = useId();
  const [sha, setSha] = useState('');
  const [noCommit, setNoCommit] = useState(false);
  const [mainline, setMainline] = useState<number | null>(null);
  const run = useNotify(actions);
  return (
    <form
      className="dwp-adv-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (locked || !sha.trim()) return;
        void run('revert', () =>
          revertGit(target, { sha: sha.trim(), noCommit, ...(mainline ? { mainline } : {}) }),
        );
      }}
    >
      <Typography.Title level={3} className="dwp-adv-card-title">
        {t('adv.ops.revertTitle')}
      </Typography.Title>
      <Field id={`${id}-sha`} label={t('adv.ops.revertSha')} hint={t('adv.ops.revertHint')}>
        <Input id={`${id}-sha`} value={sha} onChange={(event) => setSha(event.target.value)} />
      </Field>
      <Checkbox checked={noCommit} onChange={(event) => setNoCommit(event.target.checked)}>
        {t('adv.ops.noCommit')}
      </Checkbox>
      <Field id={`${id}-mainline`} label={t('adv.ops.mainline')}>
        <InputNumber
          id={`${id}-mainline`}
          min={1}
          max={20}
          value={mainline}
          onChange={setMainline}
        />
      </Field>
      <SubmitRow locked={locked}>
        <Button
          type="primary"
          htmlType="submit"
          disabled={locked !== null || !sha.trim() || actions.busy}
          loading={actions.pending === 'revert'}
        >
          {'Revert'}
        </Button>
      </SubmitRow>
    </form>
  );
}

// --- Commit, amend, reset ----------------------------------------------------------------------

function CommitForm({ target, actions, locked }: FormProps) {
  const { t } = useT();
  const id = useId();
  const [message, setMessage] = useState('');
  const [allowEmpty, setAllowEmpty] = useState(false);
  const [signoff, setSignoff] = useState(false);
  const run = useNotify(actions);
  return (
    <form
      className="dwp-adv-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (locked || !message.trim()) return;
        void run('commit', () =>
          commitAdvancedGit(target, {
            message: message.trim(),
            ...(allowEmpty ? { allowEmpty } : {}),
            ...(signoff ? { signoff } : {}),
          }),
        ).then((done) => {
          if (done) setMessage('');
        });
      }}
    >
      <Typography.Title level={3} className="dwp-adv-card-title">
        {t('adv.ops.commitTitle')}
      </Typography.Title>
      <Field id={`${id}-msg`} label={t('adv.ops.message')}>
        <Input.TextArea
          id={`${id}-msg`}
          autoSize={{ minRows: 2, maxRows: 8 }}
          value={message}
          onChange={(event) => setMessage(event.target.value)}
        />
      </Field>
      <Checkbox checked={allowEmpty} onChange={(event) => setAllowEmpty(event.target.checked)}>
        {t('adv.ops.allowEmpty')}
      </Checkbox>
      <Checkbox checked={signoff} onChange={(event) => setSignoff(event.target.checked)}>
        {t('adv.ops.signoff')}
      </Checkbox>
      <SubmitRow locked={locked}>
        <Button
          type="primary"
          htmlType="submit"
          disabled={locked !== null || !message.trim() || actions.busy}
          loading={actions.pending === 'commit'}
        >
          {'Commit'}
        </Button>
      </SubmitRow>
    </form>
  );
}

function AmendForm({ target, actions, locked }: FormProps) {
  const { t } = useT();
  const id = useId();
  const [message, setMessage] = useState('');
  const destructive = useAdvancedDestructive(target, actions);
  return (
    <form
      className="dwp-adv-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (locked) return;
        destructive.start({
          operation: 'amend',
          ...(message.trim() ? { message: message.trim() } : {}),
        });
      }}
    >
      <Typography.Title level={3} className="dwp-adv-card-title">
        {t('adv.ops.amendTitle')}
      </Typography.Title>
      <Alert
        type="warning"
        showIcon
        title={t('adv.ops.amendWarnTitle')}
        description={t('adv.ops.amendWarn')}
      />
      <Field id={`${id}-msg`} label={t('adv.ops.amendMessage')}>
        <Input.TextArea
          id={`${id}-msg`}
          autoSize={{ minRows: 2, maxRows: 8 }}
          value={message}
          onChange={(event) => setMessage(event.target.value)}
        />
      </Field>
      <SubmitRow locked={locked}>
        <Button type="primary" htmlType="submit" disabled={locked !== null || actions.busy}>
          {t('adv.ops.review')}
        </Button>
      </SubmitRow>
      {destructive.dialog}
    </form>
  );
}

const resetModes: Array<{ value: GitResetMode; label: string; hint: PlainKey }> = [
  { value: 'soft', label: 'Soft', hint: 'adv.ops.resetSoft' },
  { value: 'mixed', label: 'Mixed', hint: 'adv.ops.resetMixed' },
  { value: 'hard', label: 'Hard', hint: 'adv.ops.resetHard' },
];

function ResetForm({ target, actions, locked }: FormProps) {
  const { t } = useT();
  const id = useId();
  const [ref, setRef] = useState('');
  const [mode, setMode] = useState<GitResetMode>('mixed');
  const destructive = useAdvancedDestructive(target, actions);
  return (
    <form
      className="dwp-adv-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (locked || !ref.trim()) return;
        const operation =
          mode === 'soft' ? 'resetSoft' : mode === 'mixed' ? 'resetMixed' : 'resetHard';
        destructive.start({ operation, ref: ref.trim() });
      }}
    >
      <Typography.Title level={3} className="dwp-adv-card-title">
        {t('adv.ops.resetTitle')}
      </Typography.Title>
      <Alert
        type="warning"
        showIcon
        title={t('adv.ops.resetWarnTitle')}
        description={t('adv.ops.resetWarn')}
      />
      <Field id={`${id}-ref`} label={t('adv.ops.resetTo')}>
        <RefInput id={`${id}-ref`} value={ref} onChange={setRef} target={target} />
      </Field>
      <fieldset className="dwp-adv-fieldset">
        <legend>{t('adv.ops.mode')}</legend>
        <Radio.Group value={mode} onChange={(event) => setMode(event.target.value as GitResetMode)}>
          {resetModes.map((item) => (
            <Radio key={item.value} value={item.value}>
              {item.label} — {t(item.hint)}
            </Radio>
          ))}
        </Radio.Group>
      </fieldset>
      <SubmitRow locked={locked}>
        <Button
          type="primary"
          danger={mode === 'hard'}
          htmlType="submit"
          disabled={locked !== null || !ref.trim() || actions.busy}
        >
          {t('adv.ops.review')}
        </Button>
      </SubmitRow>
      {destructive.dialog}
    </form>
  );
}
