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
            ok ? message.success('Đã sao chép sha') : message.warning('Không sao chép được sha'),
          );
          break;
        default:
          break;
      }
    },
    items: filterProfile(profile, [
      { key: 'checkout', label: 'Checkout commit này (detached HEAD)', disabled: locked },
      { key: 'branch', label: 'Tạo nhánh tại đây…' },
      { key: 'tag', label: 'Tạo tag tại đây…' },
      { type: 'divider' },
      { key: 'cherry-pick', label: 'Cherry-pick vào nhánh hiện tại', disabled: locked },
      { key: 'revert', label: 'Revert commit này', disabled: locked },
      { key: 'rebase-onto', label: 'Rebase nhánh hiện tại lên đây…', disabled: locked },
      { type: 'divider' },
      {
        key: 'reset',
        label: 'Reset nhánh hiện tại về đây',
        disabled: locked,
        children: [
          { key: 'reset-soft', label: 'Soft: giữ index và thay đổi…' },
          { key: 'reset-mixed', label: 'Mixed: giữ thay đổi, bỏ index…' },
          { key: 'reset-hard', label: 'Hard: bỏ cả thay đổi chưa commit…', danger: true },
        ],
      },
      { type: 'divider' },
      { key: 'compare-from', label: 'Đặt làm điểm so sánh' },
      {
        key: 'compare-with',
        label: 'So sánh với điểm đã đặt',
        disabled: compareSha === null || compareSha === commit.sha,
      },
      { key: 'copy', label: 'Sao chép sha' },
    ]),
  });

  const trigger = (commit: ActionCommit) => (
    <Dropdown menu={menu(commit)} trigger={['click']}>
      <Button size="small" aria-label={`Hành động với commit ${commit.shortSha}`}>
        Hành động <DownOutlined aria-hidden="true" />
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
      title={`${isBranch ? 'Tạo nhánh' : 'Tạo tag'} tại ${dialog.commit.shortSha}`}
      onCancel={onClose}
      mask={{ closable: false }}
      footer={
        <>
          <Button onClick={onClose}>Hủy</Button>
          <Button
            type="primary"
            disabled={!valid || busy}
            onClick={() => void onSubmit({ name: name.trim(), checkout, message: message.trim() })}
          >
            {isBranch ? 'Tạo nhánh' : 'Tạo tag'}
          </Button>
        </>
      }
    >
      <div className="dwp-adv-form">
        <label htmlFor={`${idPrefix}-name`}>{isBranch ? 'Tên nhánh' : 'Tên tag'}</label>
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
            Tên không được chứa khoảng trắng.
          </Typography.Text>
        ) : null}
        {isBranch ? (
          <Checkbox checked={checkout} onChange={(event) => setCheckout(event.target.checked)}>
            Checkout sang nhánh mới sau khi tạo
          </Checkbox>
        ) : (
          <>
            <label htmlFor={`${idPrefix}-message`}>
              Ghi chú (tag có chú thích, không bắt buộc)
            </label>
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
  const [mainline, setMainline] = useState<number | null>(1);
  const verb = dialog.kind === 'revert' ? 'Revert' : 'Cherry-pick';
  return (
    <Modal
      open
      destroyOnHidden
      title={`${verb} commit merge ${dialog.commit.shortSha}`}
      onCancel={onClose}
      mask={{ closable: false }}
      footer={
        <>
          <Button autoFocus onClick={onClose}>
            Hủy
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
      <p>
        Đây là commit merge ({dialog.commit.parents.length} cha). Chọn cha nào là dòng chính
        (mainline) để so sánh; thường là 1, nhánh đã nhận merge.
      </p>
      <label htmlFor="adv-mainline">Cha chính (1–{dialog.commit.parents.length})</label>{' '}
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
