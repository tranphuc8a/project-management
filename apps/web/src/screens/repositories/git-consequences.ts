import type { GitOperationDescription } from '@dwp/contracts';
import { translateDynamic, type MessageParams } from '../../i18n';

// The server describes what an operation does (summary, consequences) and reports what it did in
// English (`packages/modules/src/git/{planners,advanced-planners,rebase-todo}.ts`). Every known
// sentence pattern is matched here and rendered from the dictionary (`gc.*` keys, one per pattern,
// in both languages), keeping the numbers, names and shas exactly. A line that matches no pattern
// is shown unchanged (never guessed at).

/** "3 untracked files", "1 commit", "2 remote-tracking branchs" (the server appends a bare "s"). */
const QTY =
  '(\\d+ (?:(?:tracked|untracked|staged|conflicted|changed) )?(?:files?|commits?|remote-tracking branch(?:es|s)?))';

const QTY_KEYS: Array<[RegExp, string]> = [
  [/^(\d+) tracked files?$/, 'gc.qty.trackedFile'],
  [/^(\d+) untracked files?$/, 'gc.qty.untrackedFile'],
  [/^(\d+) staged files?$/, 'gc.qty.stagedFile'],
  [/^(\d+) conflicted files?$/, 'gc.qty.conflictedFile'],
  [/^(\d+) changed files?$/, 'gc.qty.changedFile'],
  [/^(\d+) files?$/, 'gc.qty.file'],
  [/^(\d+) commits?$/, 'gc.qty.commit'],
  [/^(\d+) remote-tracking branch(?:es|s)?$/, 'gc.qty.branch'],
];

/**
 * "3 untracked files" in the current language ("3 file chưa theo dõi" in Vietnamese, which has no
 * plural; English gets the right singular/plural, which the server does not).
 */
export function translateQuantity(text: string): string {
  for (const [pattern, key] of QTY_KEYS) {
    const match = pattern.exec(text);
    if (match) return translateDynamic(key, { n: Number(match[1]) });
  }
  return text;
}

/**
 * One server sentence: the pattern, its dictionary key and the placeholder names of its capture
 * groups in order. `#name` is a quantity ("3 files"), `~name` an operation noun ("merge",
 * "operation").
 */
type Rule = readonly [pattern: RegExp, key: string, names?: readonly string[]];

const RULES: Rule[] = [
  // Specific sentences first: some generic patterns below would otherwise swallow them.
  [
    /^Create branch (.+) from (stash@\{\d+\})\.$/,
    'gc.create_branch_name_from_sel',
    ['name', 'sel'],
  ],
  [
    /^Branch (.+) created from (stash@\{\d+\})\.$/,
    'gc.branch_name_created_from_sel',
    ['name', 'sel'],
  ],
  [/^Revert of (\w+)\.$/, 'gc.revert_of_sha', ['sha']],
  [/^Push tag (.+) to (.+)\.$/, 'gc.push_tag_name_to_remote', ['name', 'remote']],
  [/^Pushed tag (.+) to (.+)\.$/, 'gc.pushed_tag_name_to_remote', ['name', 'remote']],
  [new RegExp(`^Stage ${QTY}\\.$`), 'gc.stage_qty', ['#qty']],
  [new RegExp(`^Staged ${QTY}\\.$`), 'gc.staged_qty', ['#qty']],
  [new RegExp(`^Unstage ${QTY}\\.$`), 'gc.unstage_qty', ['#qty']],
  [new RegExp(`^Unstaged ${QTY}\\.$`), 'gc.unstaged_qty', ['#qty']],
  [/^The files keep their current content on disk\.$/, 'gc.the_files_keep_their_current_content'],
  [/^Create an empty commit\.$/, 'gc.create_an_empty_commit'],
  [new RegExp(`^Commit ${QTY}\\.$`), 'gc.commit_qty', ['#qty']],
  [/^Created a commit\.$/, 'gc.created_a_commit'],
  [/^Create branch (.+) and switch to it\.$/, 'gc.create_branch_name_and_switch_to', ['name']],
  [/^Create branch (.+)\.$/, 'gc.create_branch_name', ['name']],
  [/^Created branch (.+)\.$/, 'gc.created_branch_name', ['name']],
  [
    /^Switch to (.+) and discard uncommitted changes in (.+)\.$/,
    'gc.switch_to_ref_and_discard_uncommitted',
    ['ref', '#qty'],
  ],
  [/^Switch to (.+)\.$/, 'gc.switch_to_ref', ['ref']],
  [/^Switched to (.+), discarding changes\.$/, 'gc.switched_to_ref_discarding_changes', ['ref']],
  [/^Switched to (.+)\.$/, 'gc.switched_to_ref', ['ref']],
  [
    new RegExp(`^Uncommitted changes to ${QTY} will be permanently lost\\.$`),
    'gc.uncommitted_changes_to_qty_will_be',
    ['#qty'],
  ],
  [/^Untracked files are kept\.$/, 'gc.untracked_files_are_kept'],
  [/^Fetch from (.+)\.$/, 'gc.fetch_from_what', ['what']],
  [/^Fetched from (.+)\.$/, 'gc.fetched_from_what', ['what']],
  [
    /^Only remote-tracking refs change; your branches and files are untouched\.$/,
    'gc.only_remote_tracking_refs_change_your',
  ],
  [/^Fast-forward from (.+)\.$/, 'gc.fast_forward_from_target', ['target']],
  [/^Merge (.+) into the current branch\.$/, 'gc.merge_target_into_the_current_branch', ['target']],
  [
    /^Rebase the current branch onto (.+)\.$/,
    'gc.rebase_the_current_branch_onto_target',
    ['target'],
  ],
  [/^Pulled from (.+)\.$/, 'gc.pulled_from_target', ['target']],
  [
    /^Fast-forward only: git refuses if it would need a merge or overwrite changes\.$/,
    'gc.fast_forward_only_git_refuses_if',
  ],
  [
    /^May create a merge commit; conflicts leave the merge in progress \(see status to resolve it\)\.$/,
    'gc.may_create_a_merge_commit_conflicts',
  ],
  [
    /^Local commits that are not on the remote are replayed on top of it and get new ids\.$/,
    'gc.local_commits_that_are_not_on',
  ],
  [
    /^Conflicts leave the rebase in progress \(see status to resolve it\)\.$/,
    'gc.conflicts_leave_the_rebase_in_progress',
  ],
  [/^Push (.+) to (.+) with tags\.$/, 'gc.push_branch_to_remote_with_tags', ['branch', 'remote']],
  [/^Push (.+) to (.+)\.$/, 'gc.push_branch_to_remote', ['branch', 'remote']],
  [/^Pushed (.+) to (.+)\.$/, 'gc.pushed_branch_to_remote', ['branch', 'remote']],
  [
    /^Not forced: the remote rejects the push if it would drop commits\.$/,
    'gc.not_forced_the_remote_rejects_the',
  ],
  [/^Delete merged branch (.+)\.$/, 'gc.delete_merged_branch_branch', ['branch']],
  [
    /^git refuses if the branch has unmerged commits; use the force variant then\.$/,
    'gc.git_refuses_if_the_branch_has',
  ],
  [/^Deleted branch (.+)\.$/, 'gc.deleted_branch_branch', ['branch']],
  [
    new RegExp(`^Force-delete branch (.+) \\(${QTY} only exist there\\)\\.$`),
    'gc.force_delete_branch_branch_qty_only',
    ['branch', '#qty'],
  ],
  [
    /^Every commit of this branch is also reachable from another branch, tag or remote\.$/,
    'gc.every_commit_of_this_branch_is',
  ],
  [
    new RegExp(`^${QTY} will become unreachable \\(recoverable only through the reflog\\):$`),
    'gc.qty_will_become_unreachable_recoverable_only',
    ['#qty'],
  ],
  [
    new RegExp(`^Discard unstaged changes in ${QTY}\\.$`),
    'gc.discard_unstaged_changes_in_qty',
    ['#qty'],
  ],
  [
    new RegExp(`^Unstaged edits to ${QTY} will be permanently lost\\.$`),
    'gc.unstaged_edits_to_qty_will_be',
    ['#qty'],
  ],
  [/^Staged changes and untracked files are kept\.$/, 'gc.staged_changes_and_untracked_files_are'],
  [new RegExp(`^Discarded changes in ${QTY}\\.$`), 'gc.discarded_changes_in_qty', ['#qty']],
  [
    new RegExp(
      `^${QTY} will no longer be on the current branch \\(recoverable only through the reflog\\):$`,
    ),
    'gc.qty_will_no_longer_be_on',
    ['#qty'],
  ],
  [
    /^No uncommitted changes or commits would be lost\.$/,
    'gc.no_uncommitted_changes_or_commits_would',
  ],
  [
    /^Untracked files are kept unless the target commit contains them\.$/,
    'gc.untracked_files_are_kept_unless_the',
  ],
  [
    /^Hard-reset the current branch to (.+) \((\w+)\)\.$/,
    'gc.hard_reset_the_current_branch_to',
    ['ref', 'sha'],
  ],
  [/^Reset to (\w+)\.$/, 'gc.reset_to_sha', ['sha']],
  [new RegExp(`^Delete ${QTY} from disk\\.$`), 'gc.delete_qty_from_disk', ['#qty']],
  [
    new RegExp(`^${QTY} will be permanently deleted; they are in no commit\\.$`),
    'gc.qty_will_be_permanently_deleted_they',
    ['#qty'],
  ],
  [
    /^Ignored files and nested repositories are kept\.$/,
    'gc.ignored_files_and_nested_repositories_are',
  ],
  [new RegExp(`^Deleted ${QTY}\\.$`), 'gc.deleted_qty', ['#qty']],
  [
    /^(.+)\/(.+) will be overwritten with your local (.+)\.$/,
    'gc.remote_branch_will_be_overwritten_with',
    ['remote', 'branch', 'local'],
  ],
  [
    /^The push is refused if the remote changed since your last fetch \(--force-with-lease\)\.$/,
    'gc.the_push_is_refused_if_the',
  ],
  [
    new RegExp(`^${QTY} on (.+) that you do not have locally will be lost for everyone:$`),
    'gc.qty_on_ref_that_you_do',
    ['#qty', 'ref'],
  ],
  [
    /^No remote-tracking branch for (.+): fetch first to see what is there\.$/,
    'gc.no_remote_tracking_branch_for_ref',
    ['ref'],
  ],
  [/^Force-push (.+) to (.+)\.$/, 'gc.force_push_branch_to_remote', ['branch', 'remote']],
  [/^Force-pushed (.+) to (.+)\.$/, 'gc.force_pushed_branch_to_remote', ['branch', 'remote']],
  [
    /^Commit (\w*) "(.*)" will be replaced by a new commit with a different id\.$/,
    'gc.commit_sha_subject_will_be_replaced',
    ['sha', 'subject'],
  ],
  [new RegExp(`^${QTY} will be folded into it\\.$`), 'gc.qty_will_be_folded_into_it', ['#qty']],
  [
    /^No staged changes: only the message \/ commit metadata changes\.$/,
    'gc.no_staged_changes_only_the_message',
  ],
  [
    /^This commit is already on (.+): publishing the amended commit will need a force push\.$/,
    'gc.this_commit_is_already_on_refs',
    ['refs'],
  ],
  [/^Amend the last commit\.$/, 'gc.amend_the_last_commit'],
  [/^Amended the last commit\.$/, 'gc.amended_the_last_commit'],
  [/^Rebase (.+) onto (.+)\.$/, 'gc.rebase_branch_onto_onto', ['branch', 'onto']],
  [/^No commits to replay: the branch is simply moved\.$/, 'gc.no_commits_to_replay_the_branch'],
  [
    new RegExp(`^${QTY} will be rewritten and get new ids:$`),
    'gc.qty_will_be_rewritten_and_get',
    ['#qty'],
  ],
  [
    /^If a conflict occurs the rebase stops: resolve it and continue, skip the commit, or abort\.$/,
    'gc.if_a_conflict_occurs_the_rebase',
  ],
  [
    /^If a conflict occurs the rebase is aborted and the repository is left as it was\.$/,
    'gc.if_a_conflict_occurs_the_rebase_2',
  ],
  [/^Rebase onto (.+) stopped\.$/, 'gc.rebase_onto_onto_stopped', ['onto']],
  [
    /^The rebase stopped \(conflicts\?\) and was aborted; the repository is unchanged\.$/,
    'gc.the_rebase_stopped_conflicts_and_was',
  ],
  [/^Rebased onto (.+)\.$/, 'gc.rebased_onto_onto', ['onto']],
  [/^Add remote (.+?) \((.*)\)\.$/, 'gc.add_remote_name_url', ['name', 'url']],
  [
    /^Nothing is downloaded; run fetch to see its branches\.$/,
    'gc.nothing_is_downloaded_run_fetch_to',
  ],
  [/^Added remote (.+)\.$/, 'gc.added_remote_name', ['name']],
  [/^Rename remote (.+) to (.+)\.$/, 'gc.rename_remote_from_to_to', ['from', 'to']],
  [
    /^Remote-tracking branches and upstream settings are renamed with it\.$/,
    'gc.remote_tracking_branches_and_upstream_settings',
  ],
  [/^Renamed remote (.+) to (.+)\.$/, 'gc.renamed_remote_from_to_to', ['from', 'to']],
  [
    /^Set the (push|fetch) URL of (.+) to (.*)\.$/,
    'gc.set_the_kind_url_of_name',
    ['kind', 'name', 'url'],
  ],
  [/^Updated the URL of (.+)\.$/, 'gc.updated_the_url_of_name', ['name']],
  [/^Remove remote (.+)\.$/, 'gc.remove_remote_name', ['name']],
  [/^The URL (.*) is forgotten\.$/, 'gc.the_url_url_is_forgotten', ['url']],
  [
    new RegExp(`^${QTY} will be deleted locally; the remote itself is untouched\\.$`),
    'gc.qty_will_be_deleted_locally_the',
    ['#qty'],
  ],
  [/^Removed remote (.+)\.$/, 'gc.removed_remote_name', ['name']],
  [/^Rename branch (.+) to (.+)\.$/, 'gc.rename_branch_from_to_to', ['from', 'to']],
  [
    /^The remote branch is not renamed; push the new name to publish it\.$/,
    'gc.the_remote_branch_is_not_renamed',
  ],
  [/^Renamed branch (.+) to (.+)\.$/, 'gc.renamed_branch_from_to_to', ['from', 'to']],
  [/^Unset the upstream of (.+)\.$/, 'gc.unset_the_upstream_of_branch', ['branch']],
  [/^Track (.+) from (.+)\.$/, 'gc.track_tracking_from_branch', ['tracking', 'branch']],
  [/^(.+) now tracks (.+)\.$/, 'gc.branch_now_tracks_tracking', ['branch', 'tracking']],
  [/^Create annotated tag (.+)\.$/, 'gc.create_annotated_tag_name', ['name']],
  [/^Create lightweight tag (.+)\.$/, 'gc.create_lightweight_tag_name', ['name']],
  [/^The tag is local until pushed\.$/, 'gc.the_tag_is_local_until_pushed'],
  [/^Created tag (.+)\.$/, 'gc.created_tag_name', ['name']],
  [/^Delete local tag (.+)\.$/, 'gc.delete_local_tag_name', ['name']],
  [
    /^Only the local tag is deleted; a tag already pushed stays on the remote\.$/,
    'gc.only_the_local_tag_is_deleted',
  ],
  [/^Deleted tag (.+)\.$/, 'gc.deleted_tag_name', ['name']],
  [
    /^Not forced: the remote rejects the push if it already has a different tag\.$/,
    'gc.not_forced_the_remote_rejects_the_2',
  ],
  [/^Already up to date: nothing to merge\.$/, 'gc.already_up_to_date_nothing_to'],
  [
    new RegExp(`^${QTY} from (.+) will be merged:$`),
    'gc.qty_from_ref_will_be_merged',
    ['#qty', 'ref'],
  ],
  [
    /^Squash: the changes are staged but not committed; commit them yourself\.$/,
    'gc.squash_the_changes_are_staged_but',
  ],
  [
    /^The branch fast-forwards: no merge commit is created\.$/,
    'gc.the_branch_fast_forwards_no_merge',
  ],
  [
    /^A merge commit is created\. If files conflict the merge stays in progress for you to resolve\.$/,
    'gc.a_merge_commit_is_created_if',
  ],
  [/^Merge (.+) into (.+)\.$/, 'gc.merge_ref_into_branch', ['ref', 'branch']],
  [/^Merge of (.+)\.$/, 'gc.merge_of_ref', ['ref']],
  [
    new RegExp(`^Cherry-pick ${QTY} without committing\\.$`),
    'gc.cherry_pick_qty_without_committing',
    ['#qty'],
  ],
  [new RegExp(`^Cherry-pick ${QTY}\\.$`), 'gc.cherry_pick_qty', ['#qty']],
  [
    /^The changes are applied to the working tree and index; nothing is committed\.$/,
    'gc.the_changes_are_applied_to_the',
  ],
  [
    /^Each commit is applied in this order and committed with a new id\.$/,
    'gc.each_commit_is_applied_in_this',
  ],
  [
    /^If a commit conflicts the cherry-pick stays in progress: resolve, then continue, skip or abort\.$/,
    'gc.if_a_commit_conflicts_the_cherry',
  ],
  [new RegExp(`^Cherry-pick of ${QTY}\\.$`), 'gc.cherry_pick_of_qty', ['#qty']],
  [/^Revert (.+)\.$/, 'gc.revert_line', ['line']],
  [
    /^The reverse changes are applied to the working tree and index; nothing is committed\.$/,
    'gc.the_reverse_changes_are_applied_to',
  ],
  [
    /^A new commit that undoes this commit is created; history is not rewritten\.$/,
    'gc.a_new_commit_that_undoes_this',
  ],
  [/^Continue the (.+) in progress\.$/, 'gc.continue_the_what_in_progress', ['~what']],
  [
    /^The merge commit is created from the resolved files\.$/,
    'gc.the_merge_commit_is_created_from',
  ],
  [
    /^The current step is committed and the remaining steps run\.$/,
    'gc.the_current_step_is_committed_and',
  ],
  [
    /^Skip the current commit of the (.+) in progress\.$/,
    'gc.skip_the_current_commit_of_the',
    ['~what'],
  ],
  [
    /^The changes of the commit that stopped are discarded; the remaining steps run\.$/,
    'gc.the_changes_of_the_commit_that',
  ],
  [/^Abort the (.+) in progress\.$/, 'gc.abort_the_what_in_progress', ['~what']],
  [
    /^The repository goes back to the state before the operation started; conflict resolutions made so far are discarded\.$/,
    'gc.the_repository_goes_back_to_the',
  ],
  [new RegExp(`^Stash ${QTY}: (.+)\\.$`), 'gc.stash_qty_msg', ['#qty', 'msg']],
  [new RegExp(`^Stash ${QTY}\\.$`), 'gc.stash_qty', ['#qty']],
  [
    /^The changes are saved in a new stash entry and removed from the working tree\.$/,
    'gc.the_changes_are_saved_in_a',
  ],
  [/^Staged changes stay in the index\.$/, 'gc.staged_changes_stay_in_the_index'],
  [/^The index is reset as well\.$/, 'gc.the_index_is_reset_as_well'],
  [/^Stashed local changes\.$/, 'gc.stashed_local_changes'],
  [/^(Apply|Pop) (stash@\{\d+\}) \((.*)\)\.$/, 'gc.mode_sel_msg', ['mode', 'sel', 'msg']],
  [/^The stash entry is kept\.$/, 'gc.the_stash_entry_is_kept'],
  [
    /^The stash entry is dropped after it applied cleanly; on conflicts it is kept\.$/,
    'gc.the_stash_entry_is_dropped_after',
  ],
  [/^Apply of (stash@\{\d+\})\.$/, 'gc.apply_of_sel', ['sel']],
  [/^Pop of (stash@\{\d+\})\.$/, 'gc.pop_of_sel', ['sel']],
  [/^Drop (stash@\{\d+\}) \((.*)\)\.$/, 'gc.drop_sel_msg', ['sel', 'msg']],
  [
    new RegExp(
      `^The stash entry (stash@\\{\\d+\\}) "(.*)" holds ${QTY} \\(\\+(\\d+) -(\\d+)\\) and ${QTY}; they will be deleted\\.$`,
    ),
    'gc.the_stash_entry_sel_msg_holds',
    ['sel', 'msg', '#files', 'add', 'del', '#untracked'],
  ],
  [
    new RegExp(
      `^The stash entry (stash@\\{\\d+\\}) "(.*)" holds ${QTY} \\(\\+(\\d+) -(\\d+)\\); they will be deleted\\.$`,
    ),
    'gc.the_stash_entry_sel_msg_holds_2',
    ['sel', 'msg', '#files', 'add', 'del'],
  ],
  [
    /^Entries after it are renumbered\. The commit (\w+) stays in git's object store until it is pruned\.$/,
    'gc.entries_after_it_are_renumbered_the',
    ['sha'],
  ],
  [
    /^The new branch starts at the commit the stash was made on, the stash is applied and then dropped\.$/,
    'gc.the_new_branch_starts_at_the',
  ],
  [/^No commit leaves the branch\.$/, 'gc.no_commit_leaves_the_branch'],
  [/^The changes of those commits stay staged\.$/, 'gc.the_changes_of_those_commits_stay'],
  [
    /^The changes of those commits stay in the working tree, unstaged; the index is reset\.$/,
    'gc.the_changes_of_those_commits_stay_2',
  ],
  [
    /^Reset \(soft\) the current branch to (.+) \((\w+)\)\.$/,
    'gc.reset_soft_the_current_branch_to',
    ['ref', 'sha'],
  ],
  [
    /^Reset \(mixed\) the current branch to (.+) \((\w+)\)\.$/,
    'gc.reset_mixed_the_current_branch_to',
    ['ref', 'sha'],
  ],
  [/^Reset \(soft\) to (\w+)\.$/, 'gc.reset_soft_to_sha', ['sha']],
  [/^Reset \(mixed\) to (\w+)\.$/, 'gc.reset_mixed_to_sha', ['sha']],
  [
    /^Interactive rebase of (\d+) commit\(s\): (\d+) drop, (\d+) squash\/fixup, (\d+) reword, (\d+) edit\. Onto (.+)\.$/,
    'gc.interactive_rebase_of_total_commit_s',
    ['total', 'drop', 'squash', 'reword', 'edit', 'onto'],
  ],
  [
    /^(\d+) commit\(s\) will be dropped and disappear from the branch \(recoverable only through the reflog\):$/,
    'gc.count_commit_s_will_be_dropped',
    ['count'],
  ],
  [
    /^(\d+) commit\(s\) will be combined into (.+):$/,
    'gc.count_commit_s_will_be_combined',
    ['count', 'target'],
  ],
  [
    /^(\s+- )(squash|fixup) (.*) \(its message is discarded\)$/,
    'gc.prefix_action_label_its_message_is',
    ['prefix', 'action', 'label'],
  ],
  [/^(\s+- )(squash|fixup) (.*)$/, 'gc.prefix_action_label', ['prefix', 'action', 'label']],
  [/^Reword (.+) -> "(.*)"$/, 'gc.reword_label_message', ['label', 'message']],
  [
    /^The rebase will stop after (.+) so you can edit it\.$/,
    'gc.the_rebase_will_stop_after_label',
    ['label'],
  ],
  [/^The order of the commits changes\.$/, 'gc.the_order_of_the_commits_changes'],
  [
    /^(\d+) commit\(s\) are replayed and get new ids; the branch moves to the rewritten head\.$/,
    'gc.count_commit_s_are_replayed_and',
    ['count'],
  ],
  [
    /^If a commit conflicts the rebase stops: resolve and continue, skip the commit, or abort\.$/,
    'gc.if_a_commit_conflicts_the_rebase',
  ],
  [
    /^If a commit conflicts the rebase is aborted and the repository is left as it was\.$/,
    'gc.if_a_commit_conflicts_the_rebase_2',
  ],
  [
    /^The rebase stopped \(conflict or failure\) and was aborted; the repository is unchanged\.$/,
    'gc.the_rebase_stopped_conflict_or_failure',
  ],
  [/^Continue\.$/, 'gc.continue'],
  [/^Skip\.$/, 'gc.skip'],
  [/^Aborted\.$/, 'gc.aborted'],
  [/^Dropped (stash@\{\d+\})\.$/, 'gc.dropped_sel', ['sel']],
  [/^Interactive rebase\.$/, 'gc.interactive_rebase'],
  [/^Resolve (.+) \((ours|theirs|manual)\)\.$/, 'gc.resolve_file_how', ['file', 'how']],
  [
    /^The file is replaced by the given content and staged as resolved\.$/,
    'gc.the_file_is_replaced_by_the',
  ],
  [
    /^The given content is saved in the working tree; the file stays conflicted until marked resolved\.$/,
    'gc.the_given_content_is_saved_in',
  ],
  [/^The file takes our version and is staged as resolved\.$/, 'gc.the_file_takes_our_version_and'],
  [
    /^The file takes their version and is staged as resolved\.$/,
    'gc.the_file_takes_their_version_and',
  ],
  [/^Our side deleted the file: the deletion is accepted\.$/, 'gc.our_side_deleted_the_file_the'],
  [
    /^Their side deleted the file: the deletion is accepted\.$/,
    'gc.their_side_deleted_the_file_the',
  ],
  [new RegExp(`^Resolved (.+); ${QTY} left\\.$`), 'gc.resolved_file_qty_left', ['file', '#qty']],
  [new RegExp(`^Saved (.+); ${QTY} left\\.$`), 'gc.saved_file_qty_left', ['file', '#qty']],
  [new RegExp(`^${QTY} left\\.$`), 'gc.qty_left', ['#qty']],
];

function paramsOf(names: readonly string[], groups: readonly string[]): MessageParams {
  const params: MessageParams = {};
  names.forEach((raw, index) => {
    const value = groups[index] ?? '';
    if (raw.startsWith('#')) params[raw.slice(1)] = translateQuantity(value);
    else if (raw.startsWith('~')) {
      params[raw.slice(1)] = value === 'operation' ? translateDynamic('gc.noun.operation') : value;
    } else params[raw] = value;
  });
  return params;
}

/** One server sentence in the current language, or the sentence unchanged when it is not a known pattern. */
export function translateGitText(text: string): string {
  for (const [pattern, key, names = []] of RULES) {
    const match = pattern.exec(text);
    if (match) return translateDynamic(key, paramsOf(names, match.slice(1)));
  }
  return text;
}

/** A description with its summary and consequences translated (file names are left untouched). */
export function translateDescription(
  description: GitOperationDescription,
): GitOperationDescription {
  return {
    ...description,
    summary: translateGitText(description.summary),
    consequences: description.consequences.map(translateGitText),
  };
}

const SIDE_LABEL_KEYS: Record<string, string> = {
  'Current version': 'gc.side.currentVersion',
  'Incoming version': 'gc.side.incomingVersion',
  'Current branch': 'gc.side.currentBranch',
  'Branch being merged': 'gc.side.branchBeingMerged',
  'Branch being rebased onto': 'gc.side.branchBeingRebasedOnto',
  'Commit being replayed': 'gc.side.commitBeingReplayed',
  'Cherry-picked commit': 'gc.side.cherryPickedCommit',
  'Reverted change': 'gc.side.revertedChange',
};

/** Name of a conflict side ("ours"/"theirs") as labelled by the server, in the current language. */
export function translateSideLabel(label: string): string {
  const key = SIDE_LABEL_KEYS[label];
  return key ? translateDynamic(key) : label;
}
