import { useState, type ReactNode } from 'react';
import { DownOutlined } from '@ant-design/icons';
import {
  App as AntdApp,
  Button,
  Checkbox,
  Dropdown,
  Input,
  InputNumber,
  Modal,
  Typography,
} from 'antd';
import type { MenuProps } from 'antd';
import type { GitGraphCommit } from '@dwp/contracts';
import {
  cherryPickGit,
  checkoutRefGit,
  createBranchAtGit,
  createTagAtGit,
  revertGit,
} from '../../../api/git-advanced';
import type { GitTarget } from '../../../api/git-target';
import { useT } from '../../../i18n';
import type { AdvancedActions } from './useAdvancedAction';
import { useAdvancedDestructive } from './useDestructive';
import { translateGitText } from '../git-consequences';
import './advanced.css';

/** What an action needs of a commit: loaded graph rows and commit details both qualify. */
export type ActionCommit = Pick<GitGraphCommit, 'sha' | 'shortSha' | 'parents'>;

type NameDialog = { kind: 'branch' | 'tag'; commit: ActionCommit } | null;
type MainlineDialog = { kind: 'cherry-pick' | 'revert'; commit: ActionCommit } | null;

const REFLOG_KEYS = new Set(['checkout', 'branch', 'tag', 'reset', 'copy']);

/** Drops the items of a profile that do not apply, and dividers left without neighbours. */
function filterProfile(
  profile: 'commit' | 'reflog',
  items: NonNullable<MenuProps['items']>,
): NonNullable<MenuProps['items']> {
  if (profile === 'commit') return items;
  const kept = items.filter(
    (item) => item && 'key' in item && item.key && REFLOG_KEYS.has(String(item.key)),
  );
  return kept;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Everything one can do "at" a commit: checkout (detached), branch/tag here, cherry-pick, revert,
 * reset (all three modes are destructive and go through the confirmation token), rebase onto it,
 * set it as the comparison point, copy its sha. History-changing items are disabled with a
 * stated reason while the repository is mid-operation.
 */
export function useCommitActions({
  target,
  actions,
  lockReason,
  compareSha,
  onCompareFrom,
  onCompareWith,
  profile = 'commit',
}: {
  target: GitTarget;
  actions: AdvancedActions;
  lockReason: string | null;
  compareSha: string | null;
  onCompareFrom: (commit: ActionCommit) => void;
  onCompareWith: (commit: ActionCommit) => void;
  /** `reflog` keeps only what makes sense for a bare sha: checkout, branch, tag, reset, copy. */
  profile?: 'commit' | 'reflog';
}): {
  menu: (commit: ActionCommit) => MenuProps;
  trigger: (commit: ActionCommit) => ReactNode;
  dialogs: ReactNode;
} {
  const { t } = useT();
  const { message } = AntdApp.useApp();
  const destructive = useAdvancedDestructive(target, actions);
  const [nameDialog, setNameDialog] = useState<NameDialog>(null);
  const [mainlineDialog, setMainlineDialog] = useState<MainlineDialog>(null);

  const locked = lockReason !== null;

  const runSafe = async (
    label: string,
    fn: () => Promise<import('@dwp/contracts').GitOperationResult>,
  ) => {
    const done = await actions.run(label, fn);
    if (done) void message.success(translateGitText(done.summary));
  };

  const cherryPick = (commit: ActionCommit, mainline?: number) =>
    runSafe('cherry-pick', () =>
      cherryPickGit(target, {
        shas: [commit.sha],
        noCommit: false,
        ...(mainline ? { mainline } : {}),
      }),
    );
  const revert = (commit: ActionCommit, mainline?: number) =>
    runSafe('revert', () =>
      revertGit(target, { sha: commit.sha, noCommit: false, ...(mainline ? { mainline } : {}) }),
    );

  const menu = (commit: ActionCommit): MenuProps => ({
    onClick: ({ key }) => {
      switch (key) {
        case 'checkout':
          void runSafe('checkout', () => checkoutRefGit(target, commit.sha));
          break;
        case 'branch':
          setNameDialog({ kind: 'branch', commit });
          break;
        case 'tag':
          setNameDialog({ kind: 'tag', commit });
          break;
        case 'cherry-pick':
          if (commit.parents.length > 1) setMainlineDialog({ kind: 'cherry-pick', commit });
          else void cherryPick(commit);
          break;
        case 'revert':
          if (commit.parents.length > 1) setMainlineDialog({ kind: 'revert', commit });
          else void revert(commit);
          break;
        case 'reset-soft':
          destructive.start({ operation: 'resetSoft', ref: commit.sha });
          break;
        case 'reset-mixed':
          destructive.start({ operation: 'resetMixed', ref: commit.sha });
          break;
        case 'reset-hard':
          destructive.start({ operation: 'resetHard', ref: commit.sha });
          break;
        case 'rebase-onto':
          destructive.start({ operation: 'rebase', onto: commit.sha, onConflict: 'stop' });
          break;
        case 'compare-from':
          onCompareFrom(commit);
          break;
        case 'compare-with':
          onCompareWith(commit);
          break;
        case 'copy':
          void copyText(commit.sha).then((ok) =>
            ok ? message.success(t('adv.act.copied')) : message.warning(t('adv.act.copyFailed')),
          );
          break;
        default:
          break;
      }
    },
    items: filterProfile(profile, [
      { key: 'checkout', label: t('adv.act.checkout'), disabled: locked },
      { key: 'branch', label: t('adv.act.branchHere') },
      { key: 'tag', label: t('adv.act.tagHere') },
      { type: 'divider' },
      { key: 'cherry-pick', label: t('adv.act.cherryPick'), disabled: locked },
      { key: 'revert', label: t('adv.act.revert'), disabled: locked },
      { key: 'rebase-onto', label: t('adv.act.rebaseOnto'), disabled: locked },
      { type: 'divider' },
      {
        key: 'reset',
        label: t('adv.act.reset'),
        disabled: locked,
        children: [
          { key: 'reset-soft', label: t('adv.act.resetSoft') },
          { key: 'reset-mixed', label: t('adv.act.resetMixed') },
          { key: 'reset-hard', label: t('adv.act.resetHard'), danger: true },
        ],
      },
      { type: 'divider' },
      { key: 'compare-from', label: t('adv.act.compareFrom') },
      {
        key: 'compare-with',
        label: t('adv.act.compareWith'),
        disabled: compareSha === null || compareSha === commit.sha,
      },
      { key: 'copy', label: t('adv.act.copy') },
    ]),
  });

  const trigger = (commit: ActionCommit) => (
    <Dropdown menu={menu(commit)} trigger={['click']}>
      <Button size="small" aria-label={t('adv.act.aria', { sha: commit.shortSha })}>
        {t('adv.act.actions')} <DownOutlined aria-hidden="true" />
      </Button>
    </Dropdown>
  );

  const dialogs = (
    <>
      {destructive.dialog}
      {nameDialog ? (
        <NameModal
          key={`${nameDialog.kind}:${nameDialog.commit.sha}`}
          dialog={nameDialog}
          busy={actions.busy}
          onClose={() => setNameDialog(null)}
          onSubmit={async (values) => {
            if (!nameDialog) return;
            const { kind, commit } = nameDialog;
            setNameDialog(null);
            if (kind === 'branch') {
              await runSafe('branch', () =>
                createBranchAtGit(target, {
                  name: values.name,
                  from: commit.sha,
                  checkout: values.checkout,
                }),
              );
            } else {
              await runSafe('tag', () =>
                createTagAtGit(target, {
                  name: values.name,
                  ref: commit.sha,
                  ...(values.message ? { message: values.message } : {}),
                }),
              );
            }
          }}
        />
      ) : null}
      {mainlineDialog ? (
        <MainlineModal
          key={`${mainlineDialog.kind}:${mainlineDialog.commit.sha}`}
          dialog={mainlineDialog}
          onClose={() => setMainlineDialog(null)}
          onSubmit={(mainline) => {
            if (!mainlineDialog) return;
            const { kind, commit } = mainlineDialog;
            setMainlineDialog(null);
            void (kind === 'revert' ? revert(commit, mainline) : cherryPick(commit, mainline));
          }}
        />
      ) : null}
    </>
  );

  return { menu, trigger, dialogs };
}

function NameModal({
  dialog,
  busy,
  onClose,
  onSubmit,
}: {
  dialog: NonNullable<NameDialog>;
  busy: boolean;
  onClose: () => void;
  onSubmit: (values: { name: string; checkout: boolean; message: string }) => void | Promise<void>;
}) {
  const { t } = useT();
  const [name, setName] = useState('');
  const [checkout, setCheckout] = useState(false);
  const [message, setMessage] = useState('');
  const isBranch = dialog.kind === 'branch';
  const valid = name.trim() !== '' && !/\s/.test(name.trim());
  const idPrefix = `adv-name-${dialog.kind}`;
  return (
    <Modal
      open
      destroyOnHidden
      title={t(isBranch ? 'adv.act.nameBranchTitle' : 'adv.act.nameTagTitle', {
        sha: dialog.commit.shortSha,
      })}
      onCancel={onClose}
      mask={{ closable: false }}
      footer={
        <>
          <Button onClick={onClose}>{t('adv.act.cancel')}</Button>
          <Button
            type="primary"
            disabled={!valid || busy}
            onClick={() => void onSubmit({ name: name.trim(), checkout, message: message.trim() })}
          >
            {isBranch ? t('adv.act.createBranch') : t('adv.act.createTag')}
          </Button>
        </>
      }
    >
      <div className="dwp-adv-form">
        <label htmlFor={`${idPrefix}-name`}>
          {isBranch ? t('adv.act.branchName') : t('adv.act.tagName')}
        </label>
        <Input
          id={`${idPrefix}-name`}
          autoFocus
          value={name}
          onChange={(event) => setName(event.target.value)}
          onPressEnter={() =>
            valid && void onSubmit({ name: name.trim(), checkout, message: message.trim() })
          }
        />
        {!valid && name !== '' ? (
          <Typography.Text type="danger" role="alert">
            {t('adv.act.noSpaces')}
          </Typography.Text>
        ) : null}
        {isBranch ? (
          <Checkbox checked={checkout} onChange={(event) => setCheckout(event.target.checked)}>
            {t('adv.act.checkoutAfter')}
          </Checkbox>
        ) : (
          <>
            <label htmlFor={`${idPrefix}-message`}>{t('adv.act.tagNote')}</label>
            <Input
              id={`${idPrefix}-message`}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
            />
          </>
        )}
      </div>
    </Modal>
  );
}

function MainlineModal({
  dialog,
  onClose,
  onSubmit,
}: {
  dialog: NonNullable<MainlineDialog>;
  onClose: () => void;
  onSubmit: (mainline: number) => void;
}) {
  const { t } = useT();
  const [mainline, setMainline] = useState<number | null>(1);
  const verb = dialog.kind === 'revert' ? 'Revert' : 'Cherry-pick';
  return (
    <Modal
      open
      destroyOnHidden
      title={t('adv.act.mainlineTitle', { verb, sha: dialog.commit.shortSha })}
      onCancel={onClose}
      mask={{ closable: false }}
      footer={
        <>
          <Button autoFocus onClick={onClose}>
            {t('adv.act.cancel')}
          </Button>
          <Button
            type="primary"
            disabled={mainline === null}
            onClick={() => mainline && onSubmit(mainline)}
          >
            {verb}
          </Button>
        </>
      }
    >
      <p>{t('adv.act.mainlineHint', { n: dialog.commit.parents.length })}</p>
      <label htmlFor="adv-mainline">
        {t('adv.act.mainlineLabel', { n: dialog.commit.parents.length })}
      </label>{' '}
      <InputNumber
        id="adv-mainline"
        min={1}
        max={dialog.commit.parents.length}
        value={mainline}
        onChange={setMainline}
      />
    </Modal>
  );
}
