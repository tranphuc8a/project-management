import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GitOperationDescription } from '@dwp/contracts';
import {
  translateDescription,
  translateGitText,
  translateQuantity,
  translateSideLabel,
} from '../../src/screens/repositories/git-consequences';
import { setLanguagePreference } from '../../src/i18n';

// Every row is a sentence the server really emits (packages/modules/src/git/*), with the Vietnamese
// the UI must show. Numbers, names and shas must come through exactly.
const TABLE: Array<[string, string]> = [
  // planners.ts
  ['Stage 3 files.', 'Đưa 3 file vào stage.'],
  ['Stage 1 file.', 'Đưa 1 file vào stage.'],
  ['Staged 2 files.', 'Đã stage 2 file.'],
  ['Unstage 1 file.', 'Bỏ stage 1 file.'],
  ['Unstaged 4 files.', 'Đã bỏ stage 4 file.'],
  ['The files keep their current content on disk.', 'Nội dung file trên đĩa được giữ nguyên.'],
  ['Create an empty commit.', 'Tạo một commit rỗng.'],
  ['Commit 2 staged files.', 'Commit 2 file đã stage.'],
  ['Commit 1 staged file.', 'Commit 1 file đã stage.'],
  ['Created a commit.', 'Đã tạo commit.'],
  ['Create branch fix/x and switch to it.', 'Tạo nhánh fix/x và chuyển sang nhánh đó.'],
  ['Create branch fix/x.', 'Tạo nhánh fix/x.'],
  ['Created branch fix/x.', 'Đã tạo nhánh fix/x.'],
  ['Switch to main.', 'Chuyển sang main.'],
  ['Switched to main.', 'Đã chuyển sang main.'],
  [
    'Switch to main and discard uncommitted changes in 2 files.',
    'Chuyển sang main và bỏ thay đổi chưa commit ở 2 file.',
  ],
  [
    'Uncommitted changes to 1 tracked file will be permanently lost.',
    'Thay đổi chưa commit ở 1 file đang theo dõi sẽ mất vĩnh viễn.',
  ],
  [
    'Uncommitted changes to 3 tracked files will be permanently lost.',
    'Thay đổi chưa commit ở 3 file đang theo dõi sẽ mất vĩnh viễn.',
  ],
  ['Untracked files are kept.', 'File chưa theo dõi được giữ nguyên.'],
  ['Switched to main, discarding changes.', 'Đã chuyển sang main và bỏ thay đổi chưa commit.'],
  ['Fetch from origin.', 'Fetch từ origin.'],
  ['Fetched from origin.', 'Đã fetch từ origin.'],
  [
    'Only remote-tracking refs change; your branches and files are untouched.',
    'Chỉ các nhánh theo dõi remote thay đổi; nhánh và file của bạn không bị đụng tới.',
  ],
  ['Fast-forward from origin/main.', 'Fast-forward từ origin/main.'],
  ['Merge origin/main into the current branch.', 'Merge origin/main vào nhánh hiện tại.'],
  ['Rebase the current branch onto origin/main.', 'Rebase nhánh hiện tại lên origin/main.'],
  ['Pulled from origin/main.', 'Đã pull từ origin/main.'],
  [
    'Fast-forward only: git refuses if it would need a merge or overwrite changes.',
    'Chỉ fast-forward: git từ chối nếu cần merge hoặc sẽ ghi đè thay đổi.',
  ],
  [
    'May create a merge commit; conflicts leave the merge in progress (see status to resolve it).',
    'Có thể tạo commit merge; nếu xung đột, merge được giữ dở dang để bạn giải quyết (xem trạng thái).',
  ],
  [
    'Local commits that are not on the remote are replayed on top of it and get new ids.',
    'Các commit cục bộ chưa có trên remote được áp dụng lại lên trên nó và có mã (sha) mới.',
  ],
  [
    'Conflicts leave the rebase in progress (see status to resolve it).',
    'Nếu xung đột, rebase được giữ dở dang để bạn giải quyết (xem trạng thái).',
  ],
  ['Push main to origin.', 'Push main lên origin.'],
  ['Push main to origin with tags.', 'Push main lên origin kèm tag.'],
  ['Pushed main to origin.', 'Đã push main lên origin.'],
  [
    'Not forced: the remote rejects the push if it would drop commits.',
    'Không dùng force: remote sẽ từ chối push nếu nó làm mất commit.',
  ],
  ['Delete merged branch old.', 'Xóa nhánh đã merge old.'],
  [
    'git refuses if the branch has unmerged commits; use the force variant then.',
    'Git từ chối nếu nhánh còn commit chưa merge; khi đó hãy dùng xóa nhánh (force).',
  ],
  ['Deleted branch old.', 'Đã xóa nhánh old.'],
  [
    'Force-delete branch old (1 commit only exist there).',
    'Xóa nhánh old (force); 1 commit chỉ tồn tại trên nhánh này.',
  ],
  [
    'Force-delete branch old (5 commits only exist there).',
    'Xóa nhánh old (force); 5 commit chỉ tồn tại trên nhánh này.',
  ],
  [
    'Every commit of this branch is also reachable from another branch, tag or remote.',
    'Mọi commit của nhánh này đều còn truy cập được từ nhánh, tag hoặc remote khác.',
  ],
  [
    '2 commits will become unreachable (recoverable only through the reflog):',
    '2 commit sẽ không còn nhánh nào trỏ tới (chỉ cứu lại được qua reflog):',
  ],
  ['Discard unstaged changes in 1 file.', 'Bỏ thay đổi chưa stage ở 1 file.'],
  [
    'Unstaged edits to 2 files will be permanently lost.',
    'Chỉnh sửa chưa stage ở 2 file sẽ mất vĩnh viễn.',
  ],
  [
    'Staged changes and untracked files are kept.',
    'Thay đổi đã stage và file chưa theo dõi được giữ nguyên.',
  ],
  ['Discarded changes in 2 files.', 'Đã bỏ thay đổi ở 2 file.'],
  [
    '3 commits will no longer be on the current branch (recoverable only through the reflog):',
    '3 commit sẽ không còn nằm trên nhánh hiện tại (chỉ cứu lại được qua reflog):',
  ],
  [
    '1 commit will no longer be on the current branch (recoverable only through the reflog):',
    '1 commit sẽ không còn nằm trên nhánh hiện tại (chỉ cứu lại được qua reflog):',
  ],
  [
    'No uncommitted changes or commits would be lost.',
    'Không mất thay đổi chưa commit hay commit nào.',
  ],
  [
    'Untracked files are kept unless the target commit contains them.',
    'File chưa theo dõi được giữ nguyên, trừ khi commit đích có chứa chúng.',
  ],
  [
    'Hard-reset the current branch to HEAD~2 (a1b2c3d).',
    'Reset cứng (--hard) nhánh hiện tại về HEAD~2 (a1b2c3d).',
  ],
  ['Reset to a1b2c3d.', 'Đã reset về a1b2c3d.'],
  ['Delete 1 untracked file from disk.', 'Xóa 1 file chưa theo dõi khỏi đĩa.'],
  [
    '3 untracked files will be permanently deleted; they are in no commit.',
    '3 file chưa theo dõi sẽ bị xóa vĩnh viễn; chúng không nằm trong commit nào.',
  ],
  [
    'Ignored files and nested repositories are kept.',
    'File bị .gitignore và repository lồng bên trong được giữ nguyên.',
  ],
  ['Deleted 1 untracked file.', 'Đã xóa 1 file chưa theo dõi.'],
  [
    'origin/main will be overwritten with your local main.',
    'origin/main sẽ bị ghi đè bằng nhánh main cục bộ của bạn.',
  ],
  [
    'The push is refused if the remote changed since your last fetch (--force-with-lease).',
    'Push bị từ chối nếu remote đã thay đổi kể từ lần fetch gần nhất của bạn (--force-with-lease).',
  ],
  [
    '2 commits on origin/main that you do not have locally will be lost for everyone:',
    '2 commit trên origin/main mà bạn không có ở máy sẽ mất với mọi người:',
  ],
  [
    'No remote-tracking branch for origin/main: fetch first to see what is there.',
    'Chưa có nhánh theo dõi remote cho origin/main: hãy fetch trước để biết trên remote có gì.',
  ],
  ['Force-push main to origin.', 'Force push main lên origin.'],
  ['Force-pushed main to origin.', 'Đã force push main lên origin.'],
  [
    'Commit a1b2c3d "fix: bug" will be replaced by a new commit with a different id.',
    'Commit a1b2c3d "fix: bug" sẽ được thay bằng một commit mới có mã (sha) khác.',
  ],
  ['2 staged files will be folded into it.', '2 file đã stage sẽ được gộp vào commit đó.'],
  [
    'No staged changes: only the message / commit metadata changes.',
    'Không có thay đổi đã stage: chỉ message / thông tin commit thay đổi.',
  ],
  [
    'This commit is already on origin/main, origin/dev: publishing the amended commit will need a force push.',
    'Commit này đã có trên origin/main, origin/dev: để đẩy commit đã sửa lên sẽ cần force push.',
  ],
  ['Amend the last commit.', 'Sửa commit cuối (amend).'],
  ['Amended the last commit.', 'Đã sửa commit cuối.'],
  ['Rebase topic onto main.', 'Rebase topic lên main.'],
  [
    'No commits to replay: the branch is simply moved.',
    'Không có commit nào cần áp dụng lại: nhánh chỉ được di chuyển.',
  ],
  ['4 commits will be rewritten and get new ids:', '4 commit sẽ được viết lại và có mã (sha) mới:'],
  [
    'If a conflict occurs the rebase stops: resolve it and continue, skip the commit, or abort.',
    'Nếu xung đột, rebase dừng lại: giải quyết rồi tiếp tục, bỏ qua commit đó, hoặc hủy.',
  ],
  [
    'If a conflict occurs the rebase is aborted and the repository is left as it was.',
    'Nếu xung đột, rebase tự hủy và repository được giữ nguyên như cũ.',
  ],
  ['Rebase onto main stopped.', 'Rebase lên main đã dừng.'],
  [
    'The rebase stopped (conflicts?) and was aborted; the repository is unchanged.',
    'Rebase đã dừng (có thể do xung đột) và bị hủy; repository không thay đổi.',
  ],
  ['Rebased onto main.', 'Đã rebase lên main.'],
  ['Add remote up (https://***@host/x.git).', 'Thêm remote up (https://***@host/x.git).'],
  [
    'Nothing is downloaded; run fetch to see its branches.',
    'Chưa tải gì về; hãy fetch để thấy các nhánh của nó.',
  ],
  ['Added remote up.', 'Đã thêm remote up.'],
  ['Rename remote up to fork.', 'Đổi tên remote up thành fork.'],
  [
    'Remote-tracking branches and upstream settings are renamed with it.',
    'Các nhánh theo dõi remote và cấu hình upstream được đổi tên theo.',
  ],
  ['Renamed remote up to fork.', 'Đã đổi tên remote up thành fork.'],
  ['Set the push URL of up to ssh://h/x.', 'Đặt URL push của up thành ssh://h/x.'],
  ['Set the fetch URL of up to ssh://h/x.', 'Đặt URL fetch của up thành ssh://h/x.'],
  ['Updated the URL of up.', 'Đã cập nhật URL của up.'],
  ['Remove remote up.', 'Gỡ remote up.'],
  ['The URL https://h/x.git is forgotten.', 'URL https://h/x.git sẽ bị quên.'],
  [
    '2 remote-tracking branchs will be deleted locally; the remote itself is untouched.',
    '2 nhánh theo dõi remote sẽ bị xóa ở máy bạn; bản thân remote không bị đụng tới.',
  ],
  [
    '1 remote-tracking branch will be deleted locally; the remote itself is untouched.',
    '1 nhánh theo dõi remote sẽ bị xóa ở máy bạn; bản thân remote không bị đụng tới.',
  ],
  ['Removed remote up.', 'Đã gỡ remote up.'],
  ['Rename branch a to b.', 'Đổi tên nhánh a thành b.'],
  [
    'The remote branch is not renamed; push the new name to publish it.',
    'Nhánh trên remote không được đổi tên; hãy push tên mới để công bố.',
  ],
  ['Renamed branch a to b.', 'Đã đổi tên nhánh a thành b.'],
  ['Unset the upstream of a.', 'Bỏ upstream của a.'],
  ['Track origin/a from a.', 'Cho a theo dõi origin/a.'],
  ['a now tracks origin/a.', 'a giờ theo dõi origin/a.'],
  ['Create annotated tag v1.', 'Tạo tag có chú thích v1.'],
  ['Create lightweight tag v1.', 'Tạo tag nhẹ (lightweight) v1.'],
  ['The tag is local until pushed.', 'Tag chỉ nằm ở máy bạn cho tới khi được push.'],
  ['Created tag v1.', 'Đã tạo tag v1.'],
  ['Delete local tag v1.', 'Xóa tag cục bộ v1.'],
  [
    'Only the local tag is deleted; a tag already pushed stays on the remote.',
    'Chỉ xóa tag cục bộ; tag đã push vẫn còn trên remote.',
  ],
  ['Deleted tag v1.', 'Đã xóa tag v1.'],
  ['Push tag v1 to origin.', 'Push tag v1 lên origin.'],
  [
    'Not forced: the remote rejects the push if it already has a different tag.',
    'Không dùng force: remote từ chối push nếu đã có tag khác cùng tên.',
  ],
  ['Pushed tag v1 to origin.', 'Đã push tag v1 lên origin.'],
  // advanced-planners.ts
  ['Already up to date: nothing to merge.', 'Đã cập nhật: không có gì để merge.'],
  ['2 commits from feature will be merged:', '2 commit từ feature sẽ được merge:'],
  [
    'Squash: the changes are staged but not committed; commit them yourself.',
    'Squash: thay đổi được stage nhưng chưa commit; bạn tự commit.',
  ],
  [
    'The branch fast-forwards: no merge commit is created.',
    'Nhánh được fast-forward: không tạo commit merge.',
  ],
  [
    'A merge commit is created. If files conflict the merge stays in progress for you to resolve.',
    'Một commit merge được tạo. Nếu file xung đột, merge được giữ dở dang để bạn giải quyết.',
  ],
  ['Merge feature into main.', 'Merge feature vào main.'],
  ['Merge of feature.', 'Đã merge feature.'],
  ['Cherry-pick 3 commits.', 'Cherry-pick 3 commit.'],
  ['Cherry-pick 1 commit without committing.', 'Cherry-pick 1 commit (chưa commit).'],
  [
    'The changes are applied to the working tree and index; nothing is committed.',
    'Thay đổi được áp dụng vào cây làm việc và index; chưa commit gì.',
  ],
  [
    'Each commit is applied in this order and committed with a new id.',
    'Từng commit được áp dụng theo thứ tự này và commit với mã (sha) mới.',
  ],
  [
    'If a commit conflicts the cherry-pick stays in progress: resolve, then continue, skip or abort.',
    'Nếu một commit xung đột, cherry-pick được giữ dở dang: giải quyết rồi tiếp tục, bỏ qua hoặc hủy.',
  ],
  ['Cherry-pick of 3 commits.', 'Đã cherry-pick 3 commit.'],
  ['Revert a1b2c3d fix: bug', 'Revert a1b2c3d fix: bug'.replace('Revert', 'Revert')],
  [
    'The reverse changes are applied to the working tree and index; nothing is committed.',
    'Thay đổi đảo ngược được áp dụng vào cây làm việc và index; chưa commit gì.',
  ],
  [
    'A new commit that undoes this commit is created; history is not rewritten.',
    'Một commit mới đảo ngược commit này được tạo; lịch sử không bị viết lại.',
  ],
  ['Revert of a1b2c3d.', 'Đã revert a1b2c3d.'],
  ['Continue the merge in progress.', 'Tiếp tục merge đang dở.'],
  ['Continue the cherry-pick in progress.', 'Tiếp tục cherry-pick đang dở.'],
  [
    'The merge commit is created from the resolved files.',
    'Commit merge được tạo từ các file đã giải quyết.',
  ],
  [
    'The current step is committed and the remaining steps run.',
    'Bước hiện tại được commit và các bước còn lại được chạy.',
  ],
  [
    'Skip the current commit of the rebase in progress.',
    'Bỏ qua commit hiện tại của rebase đang dở.',
  ],
  [
    'The changes of the commit that stopped are discarded; the remaining steps run.',
    'Thay đổi của commit đang dừng bị bỏ; các bước còn lại được chạy.',
  ],
  ['Abort the rebase in progress.', 'Hủy rebase đang dở.'],
  [
    'The repository goes back to the state before the operation started; conflict resolutions made so far are discarded.',
    'Repository quay về trạng thái trước khi thao tác bắt đầu; phần xung đột đã giải quyết cho tới giờ bị bỏ.',
  ],
  ['Stash 2 files: wip login.', 'Cất 2 file vào stash: wip login.'],
  ['Stash 1 file.', 'Cất 1 file vào stash.'],
  [
    'The changes are saved in a new stash entry and removed from the working tree.',
    'Thay đổi được lưu vào một stash mới và gỡ khỏi cây làm việc.',
  ],
  ['Staged changes stay in the index.', 'Thay đổi đã stage vẫn nằm trong index.'],
  ['The index is reset as well.', 'Index cũng được reset.'],
  ['Stashed local changes.', 'Đã cất thay đổi cục bộ vào stash.'],
  ['Apply stash@{0} (WIP on main).', 'Apply stash@{0} (WIP on main).'],
  ['Pop stash@{2} (WIP on main).', 'Pop stash@{2} (WIP on main).'],
  ['The stash entry is kept.', 'Stash được giữ lại.'],
  [
    'The stash entry is dropped after it applied cleanly; on conflicts it is kept.',
    'Stash bị xóa sau khi áp dụng sạch; nếu xung đột thì được giữ lại.',
  ],
  ['Apply of stash@{0}.', 'Đã apply stash@{0}.'],
  ['Pop of stash@{0}.', 'Đã pop stash@{0}.'],
  ['Drop stash@{1} (WIP on main).', 'Xóa stash@{1} (WIP on main).'],
  [
    'The stash entry stash@{1} "WIP on main" holds 2 changed files (+10 -3); they will be deleted.',
    'Stash stash@{1} "WIP on main" chứa 2 file thay đổi (+10 -3); chúng sẽ bị xóa.',
  ],
  [
    'The stash entry stash@{0} "x" holds 1 changed file (+1 -0) and 2 untracked files; they will be deleted.',
    'Stash stash@{0} "x" chứa 1 file thay đổi (+1 -0) và 2 file chưa theo dõi; chúng sẽ bị xóa.',
  ],
  [
    "Entries after it are renumbered. The commit a1b2c3d stays in git's object store until it is pruned.",
    'Các stash phía sau được đánh số lại. Commit a1b2c3d vẫn còn trong kho đối tượng của git cho tới khi bị dọn.',
  ],
  ['Create branch work from stash@{0}.', 'Tạo nhánh work từ stash@{0}.'],
  [
    'The new branch starts at the commit the stash was made on, the stash is applied and then dropped.',
    'Nhánh mới bắt đầu tại commit mà stash được tạo trên đó, stash được áp dụng rồi xóa.',
  ],
  ['Branch work created from stash@{0}.', 'Đã tạo nhánh work từ stash@{0}.'],
  ['No commit leaves the branch.', 'Không có commit nào rời khỏi nhánh.'],
  [
    'The changes of those commits stay staged.',
    'Thay đổi của các commit đó được giữ ở trạng thái đã stage.',
  ],
  [
    'The changes of those commits stay in the working tree, unstaged; the index is reset.',
    'Thay đổi của các commit đó được giữ trong cây làm việc, chưa stage; index được reset.',
  ],
  [
    'Reset (soft) the current branch to HEAD~1 (a1b2c3d).',
    'Reset mềm (--soft) nhánh hiện tại về HEAD~1 (a1b2c3d).',
  ],
  [
    'Reset (mixed) the current branch to HEAD~1 (a1b2c3d).',
    'Reset (--mixed) nhánh hiện tại về HEAD~1 (a1b2c3d).',
  ],
  ['Reset (soft) to a1b2c3d.', 'Đã reset mềm (--soft) về a1b2c3d.'],
  ['Reset (mixed) to a1b2c3d.', 'Đã reset (--mixed) về a1b2c3d.'],
  // rebase-todo.ts (describeTodo) and rebase -i planner
  [
    'Interactive rebase of 4 commit(s): 1 drop, 2 squash/fixup, 1 reword, 0 edit. Onto main.',
    'Rebase tương tác 4 commit lên main: 1 bỏ (drop), 2 gộp (squash/fixup), 1 đổi message (reword), 0 dừng để sửa (edit).',
  ],
  [
    '1 commit(s) will be dropped and disappear from the branch (recoverable only through the reflog):',
    '1 commit sẽ bị bỏ và biến mất khỏi nhánh (chỉ cứu lại được qua reflog):',
  ],
  ['  - c3c0003 C: add tests', '  - c3c0003 C: add tests'],
  [
    '2 commit(s) will be combined into a1a0001 A: feature:',
    '2 commit sẽ được gộp vào a1a0001 A: feature:',
  ],
  ['  - squash b2b0002 B: fix', '  - squash b2b0002 B: fix'],
  [
    '  - fixup d4d0004 D: tidy (its message is discarded)',
    '  - fixup d4d0004 D: tidy (bỏ message của commit này)',
  ],
  ['Reword b2b0002 B: fix -> "B: tiny fix"', 'Đổi message của b2b0002 B: fix thành "B: tiny fix"'],
  [
    'The rebase will stop after b2b0002 B: fix so you can edit it.',
    'Rebase sẽ dừng sau b2b0002 B: fix để bạn sửa.',
  ],
  ['The order of the commits changes.', 'Thứ tự các commit thay đổi.'],
  [
    '3 commit(s) are replayed and get new ids; the branch moves to the rewritten head.',
    '3 commit được áp dụng lại và có mã (sha) mới; nhánh chuyển sang đầu mới đã viết lại.',
  ],
  [
    'If a commit conflicts the rebase stops: resolve and continue, skip the commit, or abort.',
    'Nếu một commit xung đột, rebase dừng lại: giải quyết rồi tiếp tục, bỏ qua commit đó, hoặc hủy.',
  ],
  [
    'If a commit conflicts the rebase is aborted and the repository is left as it was.',
    'Nếu một commit xung đột, rebase tự hủy và repository được giữ nguyên như cũ.',
  ],
  [
    'The rebase stopped (conflict or failure) and was aborted; the repository is unchanged.',
    'Rebase đã dừng (xung đột hoặc lỗi) và bị hủy; repository không thay đổi.',
  ],
  // results of stepwise operations
  ['Continue.', 'Đã tiếp tục.'],
  ['Skip.', 'Đã bỏ qua commit đang dừng.'],
  ['Aborted.', 'Đã hủy thao tác đang dở; repository quay về trạng thái trước đó.'],
  ['Dropped stash@{0}.', 'Đã xóa stash@{0}.'],
  ['Interactive rebase.', 'Đã rebase tương tác.'],
  // resolve
  ['Resolve src/a.ts (ours).', 'Giải quyết src/a.ts (ours).'],
  [
    'The file is replaced by the given content and staged as resolved.',
    'File được thay bằng nội dung đã cho và được stage là đã giải quyết.',
  ],
  [
    'The given content is saved in the working tree; the file stays conflicted until marked resolved.',
    'Nội dung đã cho được lưu vào cây làm việc; file vẫn ở trạng thái xung đột cho tới khi được đánh dấu đã giải quyết.',
  ],
  [
    'The file takes our version and is staged as resolved.',
    'File lấy phiên bản ours và được stage là đã giải quyết.',
  ],
  [
    'The file takes their version and is staged as resolved.',
    'File lấy phiên bản theirs và được stage là đã giải quyết.',
  ],
  [
    'Our side deleted the file: the deletion is accepted.',
    'Phía ours đã xóa file: chấp nhận việc xóa.',
  ],
  [
    'Their side deleted the file: the deletion is accepted.',
    'Phía theirs đã xóa file: chấp nhận việc xóa.',
  ],
  ['Resolved src/a.ts; 2 conflicted files left.', 'Đã giải quyết src/a.ts; còn 2 file xung đột.'],
  ['Saved src/a.ts; 1 conflicted file left.', 'Đã lưu src/a.ts; còn 1 file xung đột.'],
  ['0 conflicted files left.', 'Còn 0 file xung đột.'],
];

describe('translateGitText: every real server sentence', () => {
  it.each(TABLE)('%s', (english, vietnamese) => {
    expect(translateGitText(english)).toBe(vietnamese);
  });

  it('leaves no known sentence in English', () => {
    for (const [english, vietnamese] of TABLE) {
      if (/^(Revert a1b2| {2}-|Apply stash|Pop stash)/.test(english)) continue;
      expect(translateGitText(english), english).not.toBe(english);
      expect(vietnamese).not.toMatch(/\b(will|the|is|are)\b/);
    }
  });
});

describe('unknown text and quantities', () => {
  it('keeps a sentence it does not know exactly as it is', () => {
    expect(translateGitText('Something the server never said.')).toBe(
      'Something the server never said.',
    );
    expect(translateGitText('')).toBe('');
    expect(translateGitText('  a1b2c3d fix: login bug')).toBe('  a1b2c3d fix: login bug');
  });

  it('handles singular and plural quantities without leaking English', () => {
    expect(translateQuantity('1 untracked file')).toBe('1 file chưa theo dõi');
    expect(translateQuantity('12 untracked files')).toBe('12 file chưa theo dõi');
    expect(translateQuantity('1 commit')).toBe('1 commit');
    expect(translateQuantity('7 commits')).toBe('7 commit');
    expect(translateQuantity('unknown')).toBe('unknown');
  });
});

describe('translateDescription', () => {
  it('translates summary and consequences, not file names or the token', () => {
    const description: GitOperationDescription = {
      operation: 'resetHard',
      destructive: true,
      summary: 'Hard-reset the current branch to main (a1b2c3d).',
      affectedFiles: ['src/Uncommitted changes.ts'],
      consequences: [
        '2 commits will no longer be on the current branch (recoverable only through the reflog):',
        '  a1b2c3d first',
        'Untracked files are kept unless the target commit contains them.',
        'A line the portal does not know.',
      ],
      confirmationToken: 'tok-1',
      expiresAt: null,
    };
    const translated = translateDescription(description);
    expect(translated.summary).toBe('Reset cứng (--hard) nhánh hiện tại về main (a1b2c3d).');
    expect(translated.consequences).toEqual([
      '2 commit sẽ không còn nằm trên nhánh hiện tại (chỉ cứu lại được qua reflog):',
      '  a1b2c3d first',
      'File chưa theo dõi được giữ nguyên, trừ khi commit đích có chứa chúng.',
      'A line the portal does not know.',
    ]);
    expect(translated.affectedFiles).toEqual(description.affectedFiles);
    expect(translated.confirmationToken).toBe('tok-1');
  });
});

describe('translateSideLabel', () => {
  it('translates the labels the server gives to the sides of a conflict', () => {
    expect(translateSideLabel('Current branch')).toBe('nhánh hiện tại');
    expect(translateSideLabel('Branch being merged')).toBe('nhánh đang được merge');
    expect(translateSideLabel('Commit being replayed')).toBe('commit đang được áp lại');
    expect(translateSideLabel('Something else')).toBe('Something else');
  });
});

describe('English: the dictionary reproduces the server sentence', () => {
  beforeEach(() => setLanguagePreference('en'));
  afterEach(() => setLanguagePreference('vi'));

  // The server writes "remote-tracking branchs"; English gets the real plural.
  it.each(TABLE.map(([english]) => english))('%s', (english) => {
    expect(translateGitText(english)).toBe(english.replace('branchs', 'branches'));
  });

  it('pluralises quantities properly', () => {
    expect(translateQuantity('1 untracked file')).toBe('1 untracked file');
    expect(translateQuantity('3 untracked files')).toBe('3 untracked files');
    expect(translateQuantity('1 remote-tracking branch')).toBe('1 remote-tracking branch');
    expect(translateQuantity('2 remote-tracking branchs')).toBe('2 remote-tracking branches');
  });

  it('names conflict sides in lower case, mid-sentence', () => {
    expect(translateSideLabel('Branch being merged')).toBe('branch being merged');
    expect(translateSideLabel('Something else')).toBe('Something else');
  });
});
