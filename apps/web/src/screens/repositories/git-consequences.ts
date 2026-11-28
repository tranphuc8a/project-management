import type { GitOperationDescription } from '@dwp/contracts';

// The server describes what an operation does (summary, consequences) and reports what it did in
// English (`packages/modules/src/git/{planners,advanced-planners,rebase-todo}.ts`). The UI is
// Vietnamese, so every known sentence pattern is translated here, keeping the numbers, names and
// shas exactly. A line that matches no pattern is shown unchanged (never guessed at).

/** "3 untracked files", "1 commit", "2 remote-tracking branchs" (the server appends a bare "s"). */
const QTY =
  '(\\d+ (?:(?:tracked|untracked|staged|conflicted|changed) )?(?:files?|commits?|remote-tracking branch(?:es|s)?))';

const QTY_NOUN: Array<[RegExp, string]> = [
  [/^(\d+) tracked files?$/, 'file đang theo dõi'],
  [/^(\d+) untracked files?$/, 'file chưa theo dõi'],
  [/^(\d+) staged files?$/, 'file đã stage'],
  [/^(\d+) conflicted files?$/, 'file xung đột'],
  [/^(\d+) changed files?$/, 'file thay đổi'],
  [/^(\d+) files?$/, 'file'],
  [/^(\d+) commits?$/, 'commit'],
  [/^(\d+) remote-tracking branch(?:es|s)?$/, 'nhánh theo dõi remote'],
];

/** "3 untracked files" -> "3 file chưa theo dõi" (Vietnamese has no plural, so 1 and 3 read alike). */
export function translateQuantity(text: string): string {
  for (const [pattern, noun] of QTY_NOUN) {
    const match = pattern.exec(text);
    if (match) return `${match[1]} ${noun}`;
  }
  return text;
}

type Rule = [RegExp, (...groups: string[]) => string];

const q = translateQuantity;

const NOUN_VI: Record<string, string> = {
  operation: 'thao tác',
  merge: 'merge',
  rebase: 'rebase',
  'cherry-pick': 'cherry-pick',
  revert: 'revert',
  bisect: 'bisect',
};
const noun = (value: string) => NOUN_VI[value] ?? value;

const RULES: Rule[] = [
  // Specific sentences first: some generic patterns below would otherwise swallow them.
  [/^Create branch (.+) from (stash@\{\d+\})\.$/, (name, sel) => `Tạo nhánh ${name} từ ${sel}.`],
  [
    /^Branch (.+) created from (stash@\{\d+\})\.$/,
    (name, sel) => `Đã tạo nhánh ${name} từ ${sel}.`,
  ],

  [/^Revert of (\w+)\.$/, (sha) => `Đã revert ${sha}.`],

  [/^Push tag (.+) to (.+)\.$/, (name, remote) => `Push tag ${name} lên ${remote}.`],
  [/^Pushed tag (.+) to (.+)\.$/, (name, remote) => `Đã push tag ${name} lên ${remote}.`],

  // --- Index, commit, branch, checkout ---------------------------------------------------------
  [new RegExp(`^Stage ${QTY}\\.$`), (n) => `Đưa ${q(n as string)} vào stage.`],
  [new RegExp(`^Staged ${QTY}\\.$`), (n) => `Đã stage ${q(n as string)}.`],
  [new RegExp(`^Unstage ${QTY}\\.$`), (n) => `Bỏ stage ${q(n as string)}.`],
  [new RegExp(`^Unstaged ${QTY}\\.$`), (n) => `Đã bỏ stage ${q(n as string)}.`],
  [
    /^The files keep their current content on disk\.$/,
    () => 'Nội dung file trên đĩa được giữ nguyên.',
  ],
  [/^Create an empty commit\.$/, () => 'Tạo một commit rỗng.'],
  [new RegExp(`^Commit ${QTY}\\.$`), (n) => `Commit ${q(n as string)}.`],
  [/^Created a commit\.$/, () => 'Đã tạo commit.'],
  [
    /^Create branch (.+?)( and switch to it)?\.$/,
    (name, sw) => `Tạo nhánh ${name}${sw ? ' và chuyển sang nhánh đó' : ''}.`,
  ],
  [/^Created branch (.+)\.$/, (name) => `Đã tạo nhánh ${name}.`],
  [
    /^Switch to (.+) and discard uncommitted changes in (.+)\.$/,
    (ref, n) => `Chuyển sang ${ref} và bỏ thay đổi chưa commit ở ${q(n as string)}.`,
  ],
  [/^Switch to (.+)\.$/, (ref) => `Chuyển sang ${ref}.`],
  [
    /^Switched to (.+), discarding changes\.$/,
    (ref) => `Đã chuyển sang ${ref} và bỏ thay đổi chưa commit.`,
  ],
  [/^Switched to (.+)\.$/, (ref) => `Đã chuyển sang ${ref}.`],
  [
    new RegExp(`^Uncommitted changes to ${QTY} will be permanently lost\\.$`),
    (n) => `Thay đổi chưa commit ở ${q(n as string)} sẽ mất vĩnh viễn.`,
  ],
  [/^Untracked files are kept\.$/, () => 'File chưa theo dõi được giữ nguyên.'],

  // --- Fetch, pull, push -----------------------------------------------------------------------
  [/^Fetch from (.+)\.$/, (what) => `Fetch từ ${what}.`],
  [/^Fetched from (.+)\.$/, (what) => `Đã fetch từ ${what}.`],
  [
    /^Only remote-tracking refs change; your branches and files are untouched\.$/,
    () => 'Chỉ các nhánh theo dõi remote thay đổi; nhánh và file của bạn không bị đụng tới.',
  ],
  [/^Fast-forward from (.+)\.$/, (target) => `Fast-forward từ ${target}.`],
  [/^Merge (.+) into the current branch\.$/, (target) => `Merge ${target} vào nhánh hiện tại.`],
  [/^Rebase the current branch onto (.+)\.$/, (target) => `Rebase nhánh hiện tại lên ${target}.`],
  [/^Pulled from (.+)\.$/, (target) => `Đã pull từ ${target}.`],
  [
    /^Fast-forward only: git refuses if it would need a merge or overwrite changes\.$/,
    () => 'Chỉ fast-forward: git từ chối nếu cần merge hoặc sẽ ghi đè thay đổi.',
  ],
  [
    /^May create a merge commit; conflicts leave the merge in progress \(see status to resolve it\)\.$/,
    () =>
      'Có thể tạo commit merge; nếu xung đột, merge được giữ dở dang để bạn giải quyết (xem trạng thái).',
  ],
  [
    /^Local commits that are not on the remote are replayed on top of it and get new ids\.$/,
    () => 'Các commit cục bộ chưa có trên remote được áp dụng lại lên trên nó và có mã (sha) mới.',
  ],
  [
    /^Conflicts leave the rebase in progress \(see status to resolve it\)\.$/,
    () => 'Nếu xung đột, rebase được giữ dở dang để bạn giải quyết (xem trạng thái).',
  ],
  [
    /^Push (.+?) to (.+?)( with tags)?\.$/,
    (b, r, t) => `Push ${b} lên ${r}${t ? ' kèm tag' : ''}.`,
  ],
  [/^Pushed (.+) to (.+)\.$/, (b, r) => `Đã push ${b} lên ${r}.`],
  [
    /^Not forced: the remote rejects the push if it would drop commits\.$/,
    () => 'Không dùng force: remote sẽ từ chối push nếu nó làm mất commit.',
  ],

  // --- Delete branch, discard, reset, clean ----------------------------------------------------
  [/^Delete merged branch (.+)\.$/, (b) => `Xóa nhánh đã merge ${b}.`],
  [
    /^git refuses if the branch has unmerged commits; use the force variant then\.$/,
    () => 'Git từ chối nếu nhánh còn commit chưa merge; khi đó hãy dùng xóa nhánh (force).',
  ],
  [/^Deleted branch (.+)\.$/, (b) => `Đã xóa nhánh ${b}.`],
  [
    new RegExp(`^Force-delete branch (.+) \\(${QTY} only exist there\\)\\.$`),
    (b, n) => `Xóa nhánh ${b} (force); ${q(n as string)} chỉ tồn tại trên nhánh này.`,
  ],
  [
    /^Every commit of this branch is also reachable from another branch, tag or remote\.$/,
    () => 'Mọi commit của nhánh này đều còn truy cập được từ nhánh, tag hoặc remote khác.',
  ],
  [
    new RegExp(`^${QTY} will become unreachable \\(recoverable only through the reflog\\):$`),
    (n) => `${q(n as string)} sẽ không còn nhánh nào trỏ tới (chỉ cứu lại được qua reflog):`,
  ],
  [
    new RegExp(`^Discard unstaged changes in ${QTY}\\.$`),
    (n) => `Bỏ thay đổi chưa stage ở ${q(n as string)}.`,
  ],
  [
    new RegExp(`^Unstaged edits to ${QTY} will be permanently lost\\.$`),
    (n) => `Chỉnh sửa chưa stage ở ${q(n as string)} sẽ mất vĩnh viễn.`,
  ],
  [
    /^Staged changes and untracked files are kept\.$/,
    () => 'Thay đổi đã stage và file chưa theo dõi được giữ nguyên.',
  ],
  [new RegExp(`^Discarded changes in ${QTY}\\.$`), (n) => `Đã bỏ thay đổi ở ${q(n as string)}.`],
  [
    new RegExp(
      `^${QTY} will no longer be on the current branch \\(recoverable only through the reflog\\):$`,
    ),
    (n) => `${q(n as string)} sẽ không còn nằm trên nhánh hiện tại (chỉ cứu lại được qua reflog):`,
  ],
  [
    /^No uncommitted changes or commits would be lost\.$/,
    () => 'Không mất thay đổi chưa commit hay commit nào.',
  ],
  [
    /^Untracked files are kept unless the target commit contains them\.$/,
    () => 'File chưa theo dõi được giữ nguyên, trừ khi commit đích có chứa chúng.',
  ],
  [
    /^Hard-reset the current branch to (.+) \((\w+)\)\.$/,
    (ref, sha) => `Reset cứng (--hard) nhánh hiện tại về ${ref} (${sha}).`,
  ],
  [/^Reset to (\w+)\.$/, (sha) => `Đã reset về ${sha}.`],
  [new RegExp(`^Delete ${QTY} from disk\\.$`), (n) => `Xóa ${q(n as string)} khỏi đĩa.`],
  [
    new RegExp(`^${QTY} will be permanently deleted; they are in no commit\\.$`),
    (n) => `${q(n as string)} sẽ bị xóa vĩnh viễn; chúng không nằm trong commit nào.`,
  ],
  [
    /^Ignored files and nested repositories are kept\.$/,
    () => 'File bị .gitignore và repository lồng bên trong được giữ nguyên.',
  ],
  [new RegExp(`^Deleted ${QTY}\\.$`), (n) => `Đã xóa ${q(n as string)}.`],

  // --- Force push ------------------------------------------------------------------------------
  [
    /^(.+)\/(.+) will be overwritten with your local (.+)\.$/,
    (remote, branch) => `${remote}/${branch} sẽ bị ghi đè bằng nhánh ${branch} cục bộ của bạn.`,
  ],
  [
    /^The push is refused if the remote changed since your last fetch \(--force-with-lease\)\.$/,
    () =>
      'Push bị từ chối nếu remote đã thay đổi kể từ lần fetch gần nhất của bạn (--force-with-lease).',
  ],
  [
    new RegExp(`^${QTY} on (.+) that you do not have locally will be lost for everyone:$`),
    (n, ref) => `${q(n as string)} trên ${ref} mà bạn không có ở máy sẽ mất với mọi người:`,
  ],
  [
    /^No remote-tracking branch for (.+): fetch first to see what is there\.$/,
    (ref) => `Chưa có nhánh theo dõi remote cho ${ref}: hãy fetch trước để biết trên remote có gì.`,
  ],
  [/^Force-push (.+) to (.+)\.$/, (b, r) => `Force push ${b} lên ${r}.`],
  [/^Force-pushed (.+) to (.+)\.$/, (b, r) => `Đã force push ${b} lên ${r}.`],

  // --- Amend, rebase ---------------------------------------------------------------------------
  [
    /^Commit (\w*) "(.*)" will be replaced by a new commit with a different id\.$/,
    (sha, subject) =>
      `Commit ${sha} "${subject}" sẽ được thay bằng một commit mới có mã (sha) khác.`,
  ],
  [
    new RegExp(`^${QTY} will be folded into it\\.$`),
    (n) => `${q(n as string)} sẽ được gộp vào commit đó.`,
  ],
  [
    /^No staged changes: only the message \/ commit metadata changes\.$/,
    () => 'Không có thay đổi đã stage: chỉ message / thông tin commit thay đổi.',
  ],
  [
    /^This commit is already on (.+): publishing the amended commit will need a force push\.$/,
    (refs) => `Commit này đã có trên ${refs}: để đẩy commit đã sửa lên sẽ cần force push.`,
  ],
  [/^Amend the last commit\.$/, () => 'Sửa commit cuối (amend).'],
  [/^Amended the last commit\.$/, () => 'Đã sửa commit cuối.'],
  [/^Rebase (.+) onto (.+)\.$/, (b, onto) => `Rebase ${b} lên ${onto}.`],
  [
    /^No commits to replay: the branch is simply moved\.$/,
    () => 'Không có commit nào cần áp dụng lại: nhánh chỉ được di chuyển.',
  ],
  [
    new RegExp(`^${QTY} will be rewritten and get new ids:$`),
    (n) => `${q(n as string)} sẽ được viết lại và có mã (sha) mới:`,
  ],
  [
    /^If a conflict occurs the rebase stops: resolve it and continue, skip the commit, or abort\.$/,
    () => 'Nếu xung đột, rebase dừng lại: giải quyết rồi tiếp tục, bỏ qua commit đó, hoặc hủy.',
  ],
  [
    /^If a conflict occurs the rebase is aborted and the repository is left as it was\.$/,
    () => 'Nếu xung đột, rebase tự hủy và repository được giữ nguyên như cũ.',
  ],
  [/^Rebase onto (.+) stopped\.$/, (onto) => `Rebase lên ${onto} đã dừng.`],
  [
    /^The rebase stopped \(conflicts\?\) and was aborted; the repository is unchanged\.$/,
    () => 'Rebase đã dừng (có thể do xung đột) và bị hủy; repository không thay đổi.',
  ],
  [/^Rebased onto (.+)\.$/, (onto) => `Đã rebase lên ${onto}.`],

  // --- Remotes, branches, tags -----------------------------------------------------------------
  [/^Add remote (.+?) \((.*)\)\.$/, (name, url) => `Thêm remote ${name} (${url}).`],
  [
    /^Nothing is downloaded; run fetch to see its branches\.$/,
    () => 'Chưa tải gì về; hãy fetch để thấy các nhánh của nó.',
  ],
  [/^Added remote (.+)\.$/, (name) => `Đã thêm remote ${name}.`],
  [/^Rename remote (.+) to (.+)\.$/, (a, b) => `Đổi tên remote ${a} thành ${b}.`],
  [
    /^Remote-tracking branches and upstream settings are renamed with it\.$/,
    () => 'Các nhánh theo dõi remote và cấu hình upstream được đổi tên theo.',
  ],
  [/^Renamed remote (.+) to (.+)\.$/, (a, b) => `Đã đổi tên remote ${a} thành ${b}.`],
  [
    /^Set the (push|fetch) URL of (.+) to (.*)\.$/,
    (kind, name, url) => `Đặt URL ${kind === 'push' ? 'push' : 'fetch'} của ${name} thành ${url}.`,
  ],
  [/^Updated the URL of (.+)\.$/, (name) => `Đã cập nhật URL của ${name}.`],
  [/^Remove remote (.+)\.$/, (name) => `Gỡ remote ${name}.`],
  [/^The URL (.*) is forgotten\.$/, (url) => `URL ${url} sẽ bị quên.`],
  [
    new RegExp(`^${QTY} will be deleted locally; the remote itself is untouched\\.$`),
    (n) => `${q(n as string)} sẽ bị xóa ở máy bạn; bản thân remote không bị đụng tới.`,
  ],
  [/^Removed remote (.+)\.$/, (name) => `Đã gỡ remote ${name}.`],
  [/^Rename branch (.+) to (.+)\.$/, (a, b) => `Đổi tên nhánh ${a} thành ${b}.`],
  [
    /^The remote branch is not renamed; push the new name to publish it\.$/,
    () => 'Nhánh trên remote không được đổi tên; hãy push tên mới để công bố.',
  ],
  [/^Renamed branch (.+) to (.+)\.$/, (a, b) => `Đã đổi tên nhánh ${a} thành ${b}.`],
  [/^Unset the upstream of (.+)\.$/, (b) => `Bỏ upstream của ${b}.`],
  [/^Track (.+) from (.+)\.$/, (tracking, b) => `Cho ${b} theo dõi ${tracking}.`],
  [/^(.+) now tracks (.+)\.$/, (b, tracking) => `${b} giờ theo dõi ${tracking}.`],
  [
    /^Create (annotated|lightweight) tag (.+)\.$/,
    (kind, name) =>
      `Tạo tag ${kind === 'annotated' ? 'có chú thích' : 'nhẹ (lightweight)'} ${name}.`,
  ],
  [/^The tag is local until pushed\.$/, () => 'Tag chỉ nằm ở máy bạn cho tới khi được push.'],
  [/^Created tag (.+)\.$/, (name) => `Đã tạo tag ${name}.`],
  [/^Delete local tag (.+)\.$/, (name) => `Xóa tag cục bộ ${name}.`],
  [
    /^Only the local tag is deleted; a tag already pushed stays on the remote\.$/,
    () => 'Chỉ xóa tag cục bộ; tag đã push vẫn còn trên remote.',
  ],
  [/^Deleted tag (.+)\.$/, (name) => `Đã xóa tag ${name}.`],
  [
    /^Not forced: the remote rejects the push if it already has a different tag\.$/,
    () => 'Không dùng force: remote từ chối push nếu đã có tag khác cùng tên.',
  ],
  // --- Merge, cherry-pick, revert --------------------------------------------------------------
  [/^Already up to date: nothing to merge\.$/, () => 'Đã cập nhật: không có gì để merge.'],
  [
    new RegExp(`^${QTY} from (.+) will be merged:$`),
    (n, ref) => `${q(n as string)} từ ${ref} sẽ được merge:`,
  ],
  [
    /^Squash: the changes are staged but not committed; commit them yourself\.$/,
    () => 'Squash: thay đổi được stage nhưng chưa commit; bạn tự commit.',
  ],
  [
    /^The branch fast-forwards: no merge commit is created\.$/,
    () => 'Nhánh được fast-forward: không tạo commit merge.',
  ],
  [
    /^A merge commit is created\. If files conflict the merge stays in progress for you to resolve\.$/,
    () => 'Một commit merge được tạo. Nếu file xung đột, merge được giữ dở dang để bạn giải quyết.',
  ],
  [/^Merge (.+) into (.+)\.$/, (ref, b) => `Merge ${ref} vào ${b}.`],
  [/^Merge of (.+)\.$/, (ref) => `Đã merge ${ref}.`],
  [
    new RegExp(`^Cherry-pick ${QTY}( without committing)?\\.$`),
    (n, nc) => `Cherry-pick ${q(n as string)}${nc ? ' (chưa commit)' : ''}.`,
  ],
  [
    /^The changes are applied to the working tree and index; nothing is committed\.$/,
    () => 'Thay đổi được áp dụng vào cây làm việc và index; chưa commit gì.',
  ],
  [
    /^Each commit is applied in this order and committed with a new id\.$/,
    () => 'Từng commit được áp dụng theo thứ tự này và commit với mã (sha) mới.',
  ],
  [
    /^If a commit conflicts the cherry-pick stays in progress: resolve, then continue, skip or abort\.$/,
    () =>
      'Nếu một commit xung đột, cherry-pick được giữ dở dang: giải quyết rồi tiếp tục, bỏ qua hoặc hủy.',
  ],
  [new RegExp(`^Cherry-pick of ${QTY}\\.$`), (n) => `Đã cherry-pick ${q(n as string)}.`],
  [/^Revert (.+)\.$/, (line) => `Revert ${line}.`],
  [
    /^The reverse changes are applied to the working tree and index; nothing is committed\.$/,
    () => 'Thay đổi đảo ngược được áp dụng vào cây làm việc và index; chưa commit gì.',
  ],
  [
    /^A new commit that undoes this commit is created; history is not rewritten\.$/,
    () => 'Một commit mới đảo ngược commit này được tạo; lịch sử không bị viết lại.',
  ],
  // --- Continue, skip, abort -------------------------------------------------------------------
  [/^Continue the (.+) in progress\.$/, (what) => `Tiếp tục ${noun(what as string)} đang dở.`],
  [
    /^The merge commit is created from the resolved files\.$/,
    () => 'Commit merge được tạo từ các file đã giải quyết.',
  ],
  [
    /^The current step is committed and the remaining steps run\.$/,
    () => 'Bước hiện tại được commit và các bước còn lại được chạy.',
  ],
  [
    /^Skip the current commit of the (.+) in progress\.$/,
    (what) => `Bỏ qua commit hiện tại của ${noun(what as string)} đang dở.`,
  ],
  [
    /^The changes of the commit that stopped are discarded; the remaining steps run\.$/,
    () => 'Thay đổi của commit đang dừng bị bỏ; các bước còn lại được chạy.',
  ],
  [/^Abort the (.+) in progress\.$/, (what) => `Hủy ${noun(what as string)} đang dở.`],
  [
    /^The repository goes back to the state before the operation started; conflict resolutions made so far are discarded\.$/,
    () =>
      'Repository quay về trạng thái trước khi thao tác bắt đầu; phần xung đột đã giải quyết cho tới giờ bị bỏ.',
  ],

  // --- Stash -----------------------------------------------------------------------------------
  [
    new RegExp(`^Stash ${QTY}(?:: (.+))?\\.$`),
    (n, msg) => `Cất ${q(n as string)} vào stash${msg ? `: ${msg}` : ''}.`,
  ],
  [
    /^The changes are saved in a new stash entry and removed from the working tree\.$/,
    () => 'Thay đổi được lưu vào một stash mới và gỡ khỏi cây làm việc.',
  ],
  [/^Staged changes stay in the index\.$/, () => 'Thay đổi đã stage vẫn nằm trong index.'],
  [/^The index is reset as well\.$/, () => 'Index cũng được reset.'],
  [/^Stashed local changes\.$/, () => 'Đã cất thay đổi cục bộ vào stash.'],
  [
    /^(Apply|Pop) (stash@\{\d+\}) \((.*)\)\.$/,
    (mode, sel, msg) => `${mode === 'Apply' ? 'Apply' : 'Pop'} ${sel} (${msg}).`,
  ],
  [/^The stash entry is kept\.$/, () => 'Stash được giữ lại.'],
  [
    /^The stash entry is dropped after it applied cleanly; on conflicts it is kept\.$/,
    () => 'Stash bị xóa sau khi áp dụng sạch; nếu xung đột thì được giữ lại.',
  ],
  [
    /^(Apply|Pop) of (stash@\{\d+\})\.$/,
    (mode, sel) => `Đã ${mode === 'Apply' ? 'apply' : 'pop'} ${sel}.`,
  ],
  [/^Drop (stash@\{\d+\}) \((.*)\)\.$/, (sel, msg) => `Xóa ${sel} (${msg}).`],
  [
    new RegExp(
      `^The stash entry (stash@\\{\\d+\\}) "(.*)" holds ${QTY} \\(\\+(\\d+) -(\\d+)\\)(?: and ${QTY})?; they will be deleted\\.$`,
    ),
    (sel, msg, files, add, del, untracked) =>
      `Stash ${sel} "${msg}" chứa ${q(files as string)} (+${add} -${del})${untracked ? ` và ${q(untracked)}` : ''}; chúng sẽ bị xóa.`,
  ],
  [
    /^Entries after it are renumbered\. The commit (\w+) stays in git's object store until it is pruned\.$/,
    (sha) =>
      `Các stash phía sau được đánh số lại. Commit ${sha} vẫn còn trong kho đối tượng của git cho tới khi bị dọn.`,
  ],
  [
    /^The new branch starts at the commit the stash was made on, the stash is applied and then dropped\.$/,
    () => 'Nhánh mới bắt đầu tại commit mà stash được tạo trên đó, stash được áp dụng rồi xóa.',
  ],
  // --- Reset (soft / mixed) --------------------------------------------------------------------
  [/^No commit leaves the branch\.$/, () => 'Không có commit nào rời khỏi nhánh.'],
  [
    /^The changes of those commits stay staged\.$/,
    () => 'Thay đổi của các commit đó được giữ ở trạng thái đã stage.',
  ],
  [
    /^The changes of those commits stay in the working tree, unstaged; the index is reset\.$/,
    () => 'Thay đổi của các commit đó được giữ trong cây làm việc, chưa stage; index được reset.',
  ],
  [
    /^Reset \((soft|mixed)\) the current branch to (.+) \((\w+)\)\.$/,
    (mode, ref, sha) =>
      `Reset ${mode === 'soft' ? 'mềm (--soft)' : '(--mixed)'} nhánh hiện tại về ${ref} (${sha}).`,
  ],
  [
    /^Reset \((soft|mixed)\) to (\w+)\.$/,
    (mode, sha) => `Đã reset ${mode === 'soft' ? 'mềm (--soft)' : '(--mixed)'} về ${sha}.`,
  ],

  // --- Interactive rebase ----------------------------------------------------------------------
  [
    /^Interactive rebase of (\d+) commit\(s\): (\d+) drop, (\d+) squash\/fixup, (\d+) reword, (\d+) edit\. Onto (.+)\.$/,
    (total, drop, squash, reword, edit, onto) =>
      `Rebase tương tác ${total} commit lên ${onto}: ${drop} bỏ (drop), ${squash} gộp (squash/fixup), ${reword} đổi message (reword), ${edit} dừng để sửa (edit).`,
  ],
  [
    /^(\d+) commit\(s\) will be dropped and disappear from the branch \(recoverable only through the reflog\):$/,
    (n) => `${n} commit sẽ bị bỏ và biến mất khỏi nhánh (chỉ cứu lại được qua reflog):`,
  ],
  [
    /^(\d+) commit\(s\) will be combined into (.+):$/,
    (n, target) => `${n} commit sẽ được gộp vào ${target}:`,
  ],
  [
    /^(\s+- )(squash|fixup) (.*?)( \(its message is discarded\))?$/,
    (prefix, action, label, discarded) =>
      `${prefix}${action} ${label}${discarded ? ' (bỏ message của commit này)' : ''}`,
  ],
  [/^Reword (.+) -> "(.*)"$/, (label, message) => `Đổi message của ${label} thành "${message}"`],
  [
    /^The rebase will stop after (.+) so you can edit it\.$/,
    (label) => `Rebase sẽ dừng sau ${label} để bạn sửa.`,
  ],
  [/^The order of the commits changes\.$/, () => 'Thứ tự các commit thay đổi.'],
  [
    /^(\d+) commit\(s\) are replayed and get new ids; the branch moves to the rewritten head\.$/,
    (n) =>
      `${n} commit được áp dụng lại và có mã (sha) mới; nhánh chuyển sang đầu mới đã viết lại.`,
  ],
  [
    /^If a commit conflicts the rebase stops: resolve and continue, skip the commit, or abort\.$/,
    () =>
      'Nếu một commit xung đột, rebase dừng lại: giải quyết rồi tiếp tục, bỏ qua commit đó, hoặc hủy.',
  ],
  [
    /^If a commit conflicts the rebase is aborted and the repository is left as it was\.$/,
    () => 'Nếu một commit xung đột, rebase tự hủy và repository được giữ nguyên như cũ.',
  ],
  [
    /^The rebase stopped \(conflict or failure\) and was aborted; the repository is unchanged\.$/,
    () => 'Rebase đã dừng (xung đột hoặc lỗi) và bị hủy; repository không thay đổi.',
  ],

  // --- Results of continue / skip / abort / drop / interactive rebase --------------------------
  [/^Continue\.$/, () => 'Đã tiếp tục.'],
  [/^Skip\.$/, () => 'Đã bỏ qua commit đang dừng.'],
  [/^Aborted\.$/, () => 'Đã hủy thao tác đang dở; repository quay về trạng thái trước đó.'],
  [/^Dropped (stash@\{\d+\})\.$/, (sel) => `Đã xóa ${sel}.`],
  [/^Interactive rebase\.$/, () => 'Đã rebase tương tác.'],

  // --- Resolve a conflicted file ---------------------------------------------------------------
  [/^Resolve (.+) \((ours|theirs|manual)\)\.$/, (file, how) => `Giải quyết ${file} (${how}).`],
  [
    /^The file is replaced by the given content and staged as resolved\.$/,
    () => 'File được thay bằng nội dung đã cho và được stage là đã giải quyết.',
  ],
  [
    /^The given content is saved in the working tree; the file stays conflicted until marked resolved\.$/,
    () =>
      'Nội dung đã cho được lưu vào cây làm việc; file vẫn ở trạng thái xung đột cho tới khi được đánh dấu đã giải quyết.',
  ],
  [
    /^The file takes (our|their) version and is staged as resolved\.$/,
    (side) =>
      `File lấy phiên bản ${side === 'our' ? 'ours' : 'theirs'} và được stage là đã giải quyết.`,
  ],
  [
    /^(Our|Their) side deleted the file: the deletion is accepted\.$/,
    (side) => `Phía ${side === 'Our' ? 'ours' : 'theirs'} đã xóa file: chấp nhận việc xóa.`,
  ],
  [
    new RegExp(`^(Resolved|Saved) (.+); ${QTY} left\\.$`),
    (verb, file, n) =>
      `${verb === 'Resolved' ? 'Đã giải quyết' : 'Đã lưu'} ${file}; còn ${q(n as string)}.`,
  ],
  [new RegExp(`^${QTY} left\\.$`), (n) => `Còn ${q(n as string)}.`],
];

/** One server sentence in Vietnamese, or the sentence unchanged when it is not a known pattern. */
export function translateGitText(text: string): string {
  for (const [pattern, render] of RULES) {
    const match = pattern.exec(text);
    if (match) return render(...match.slice(1).map((group) => group ?? ''));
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

const SIDE_LABELS: Record<string, string> = {
  'Current version': 'phiên bản hiện tại',
  'Incoming version': 'phiên bản đến',
  'Current branch': 'nhánh hiện tại',
  'Branch being merged': 'nhánh đang được merge',
  'Branch being rebased onto': 'nhánh đang rebase lên',
  'Commit being replayed': 'commit đang được áp lại',
  'Cherry-picked commit': 'commit được cherry-pick',
  'Reverted change': 'thay đổi được revert',
};

/** Vietnamese name of a conflict side ("ours"/"theirs") as labelled by the server. */
export function translateSideLabel(label: string): string {
  return SIDE_LABELS[label] ?? label;
}
