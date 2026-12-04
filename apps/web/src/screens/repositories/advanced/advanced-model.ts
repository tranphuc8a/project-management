import type {
  GitConflictKind,
  GitGraphRef,
  GitOperationResult,
  GitRepoState,
  GitRepoStateKind,
} from '@dwp/contracts';
import { ApiClientError } from '../../../api/client';
import { labelTable, translate, translateDynamic } from '../../../i18n';

// Pure logic shared by the advanced Git screens: repository state, lock reasons, error details.

export type AdvancedTabKey = 'graph' | 'operations' | 'stash' | 'reflog' | 'conflicts';

/** Props of every tab of the advanced Git area. `onOpenTab` is optional: tabs work standalone. */
export type AdvancedTabProps = {
  target: import('../../../api/git-target').GitTarget;
  onOpenTab?: (tab: AdvancedTabKey) => void;
};

export const stateLabels: Record<GitRepoStateKind, string> = labelTable({
  idle: 'adv.state.idle',
  merging: 'adv.state.merging',
  rebasing: 'adv.state.rebasing',
  'cherry-picking': 'adv.state.cherry-picking',
  reverting: 'adv.state.reverting',
  bisecting: 'adv.state.bisecting',
});

/** Short noun used in sentences such as "Hủy merge". */
export const stateNouns: Record<GitRepoStateKind, string> = labelTable({
  idle: 'adv.noun.idle',
  merging: 'adv.noun.merging',
  rebasing: 'adv.noun.rebasing',
  'cherry-picking': 'adv.noun.cherry-picking',
  reverting: 'adv.noun.reverting',
  bisecting: 'adv.noun.bisecting',
});

export function isBusy(state: GitRepoState | null | undefined): state is GitRepoState {
  return Boolean(state && state.state !== 'idle');
}

export function stepText(state: GitRepoState): string | null {
  if (state.step !== null && state.total !== null && state.total > 0) {
    return translate('adv.step', { step: state.step, total: state.total });
  }
  return null;
}

/**
 * Why a history/tree-changing write is unavailable right now, or `null` when it is allowed.
 * Mirrors the server (`OPERATION_IN_PROGRESS`): the UI states the reason instead of hiding the
 * button, and the only ways out are continue / skip / abort / resolve.
 */
export function lockReason(state: GitRepoState | null | undefined): string | null {
  if (!isBusy(state)) return null;
  const step = stepText(state);
  return translate('adv.lock', {
    state: stateLabels[state.state],
    step: step ? ` (${step})` : '',
    noun: stateNouns[state.state],
  });
}

/** What the user must do next, in one sentence, for the banner. */
export function nextStepText(state: GitRepoState): string {
  if (state.conflicted) return translate('adv.next.conflicted');
  if (state.canContinue) {
    return state.state === 'rebasing' && state.interactive
      ? translate('adv.next.rebaseInteractive')
      : translate('adv.next.canContinue');
  }
  return translate('adv.next.abort');
}

export function abortConsequences(state: GitRepoState): string[] {
  return [
    translate('adv.abort.returns', { noun: stateNouns[state.state] }),
    translate('adv.abort.losesResolved'),
    ...(state.state === 'rebasing' ? [translate('adv.abort.rebaseDropped')] : []),
  ];
}

export function skipConsequences(state: GitRepoState): string[] {
  return [
    translate('adv.skip.dropped'),
    ...(state.state === 'rebasing' ? [translate('adv.skip.rebaseNext')] : []),
  ];
}

// --- Errors ---------------------------------------------------------------------------------

function isRepoState(value: unknown): value is GitRepoState {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { state?: unknown }).state === 'string' &&
    typeof (value as { canAbort?: unknown }).canAbort === 'boolean'
  );
}

/** The repository state a failed write carries in `error.details.repoState`, if any. */
export function errorRepoState(error: unknown): GitRepoState | null {
  if (!(error instanceof ApiClientError)) return null;
  const value = error.details?.repoState;
  return isRepoState(value) ? value : null;
}

export function errorCode(error: unknown): string | null {
  if (!(error instanceof ApiClientError)) return null;
  const code = error.details?.errorCode;
  return typeof code === 'string' ? code : null;
}

export function errorProblems(error: unknown): string[] {
  if (!(error instanceof ApiClientError)) return [];
  const problems = error.details?.problems;
  return Array.isArray(problems)
    ? problems.map((item) =>
        typeof item === 'string'
          ? item
          : typeof item === 'object' && item !== null && 'message' in item
            ? String((item as { message: unknown }).message)
            : JSON.stringify(item),
      )
    : [];
}

/** `lines` of a CONFLICT_MARKERS_REMAIN error. */
export function errorMarkerLines(error: unknown): number | null {
  if (!(error instanceof ApiClientError)) return null;
  const lines = error.details?.lines;
  return typeof lines === 'number' ? lines : null;
}

/** True when a write stopped on conflicts (repository left mid-way, nothing was aborted). */
export function stoppedOnConflicts(error: unknown): boolean {
  return errorCode(error) === 'CONFLICTS';
}

export function resultLeftBusy(result: GitOperationResult): boolean {
  return isBusy(result.repoState);
}

// --- Conflict kinds --------------------------------------------------------------------------

export const conflictKindText: Record<GitConflictKind, string> = labelTable({
  'both-modified': 'adv.conflict.both-modified',
  'both-added': 'adv.conflict.both-added',
  'both-deleted': 'adv.conflict.both-deleted',
  'added-by-us': 'adv.conflict.added-by-us',
  'added-by-them': 'adv.conflict.added-by-them',
  'deleted-by-us': 'adv.conflict.deleted-by-us',
  'deleted-by-them': 'adv.conflict.deleted-by-them',
});

// --- Refs ------------------------------------------------------------------------------------

export type RefChip = { text: string; label: string; kind: GitGraphRef['kind']; current: boolean };

/** Chip text always names the kind in words (tags are prefixed), so colour is never the cue. */
export function refChip(ref: GitGraphRef): RefChip {
  switch (ref.kind) {
    case 'head':
      return { text: 'HEAD', label: translate('adv.ref.head'), kind: ref.kind, current: true };
    case 'tag':
      return {
        text: `tag: ${ref.name}`,
        label: translate('adv.ref.tag', { name: ref.name }),
        kind: ref.kind,
        current: false,
      };
    case 'remote':
      return {
        text: ref.name,
        label: translate('adv.ref.remote', { name: ref.name }),
        kind: ref.kind,
        current: false,
      };
    default:
      return {
        text: ref.name,
        label: translate(ref.current ? 'adv.ref.branchCurrent' : 'adv.ref.branch', {
          name: ref.name,
        }),
        kind: ref.kind,
        current: ref.current,
      };
  }
}

export function shortSha(sha: string): string {
  return sha.slice(0, 7);
}

const CHANGE_KIND_LETTER = {
  added: 'A',
  modified: 'M',
  deleted: 'D',
  renamed: 'R',
  copied: 'C',
  typechange: 'T',
} as const;

/** Display text for a file change kind in the commit file list. */
export const changeKindText = {
  added: { letter: CHANGE_KIND_LETTER.added, label: 'adv.change.added' },
  modified: { letter: CHANGE_KIND_LETTER.modified, label: 'adv.change.modified' },
  deleted: { letter: CHANGE_KIND_LETTER.deleted, label: 'adv.change.deleted' },
  renamed: { letter: CHANGE_KIND_LETTER.renamed, label: 'adv.change.renamed' },
  copied: { letter: CHANGE_KIND_LETTER.copied, label: 'adv.change.copied' },
  typechange: { letter: CHANGE_KIND_LETTER.typechange, label: 'adv.change.typechange' },
} as const;

export function changeKindOf(kind: string): { letter: string; label: string } {
  const known = (changeKindText as Record<string, { letter: string; label: string }>)[kind];
  return known
    ? { letter: known.letter, label: translateDynamic(known.label) }
    : { letter: '?', label: kind };
}

// --- Reflog ------------------------------------------------------------------------------------

const REFLOG_BASE = [
  'commit',
  'checkout',
  'reset',
  'merge',
  'rebase',
  'cherry-pick',
  'revert',
  'pull',
  'clone',
  'branch',
  'stash',
  'fetch',
  'push',
];

const REFLOG_DETAIL = [
  'amend',
  'initial',
  'merge',
  'finish',
  'start',
  'continue',
  'abort',
  'pick',
  'reword',
  'squash',
  'fixup',
  'edit',
  'drop',
  'fast-forward',
];

/** Label of a reflog action such as `commit (amend)` or `rebase (finish)`; unknown stays. */
export function reflogActionText(action: string): string {
  const match = /^([a-z-]+)(?: \((.+)\))?$/.exec(action.trim());
  const name = match?.[1];
  if (!match || !name || !REFLOG_BASE.includes(name)) return action;
  const base = translateDynamic(`adv.reflog.${name}`);
  const detail = match[2];
  if (!detail) return base;
  return `${base} (${REFLOG_DETAIL.includes(detail) ? translateDynamic(`adv.reflogDetail.${detail}`) : detail})`;
}
