# 21 — Git nâng cao: đồ thị, merge/rebase/cherry-pick/stash, xung đột (Phase 9, T078)

Mở rộng `docs/16` và `docs/20`, **không phá API cũ**. Mọi route dưới đây có **hai tiền tố cùng handler**: `/api/v1/repos/:id/git/…` (đích `{repoId}`, ưu tiên cho UI mới) và `/api/v1/projects/:id/git/…` (đích `{projectId}`). Dưới đây viết `P` cho một trong hai. Phản hồi `{data}`; lỗi `{error:{code,message,details,requestId}}`, mã miền ở `error.details.errorCode`. Token xác nhận dùng chung giữa hai đường (gắn với thư mục).

Kiểu dữ liệu: `packages/contracts/src/git.ts` (operation, lỗi, request) và `packages/contracts/src/git-advanced.ts` (đồ thị, chi tiết commit, so sánh, reflog, stash, xung đột, `GitRepoState`).

## Nguyên tắc

- Git luôn **không tương tác**: `GIT_TERMINAL_PROMPT=0`, `GIT_EDITOR=true`; `rebase -i` dùng `GIT_SEQUENCE_EDITOR` do portal cấp (lệnh tĩnh, đường dẫn truyền qua biến môi trường — không nội suy shell). Không bao giờ có cửa sổ soạn thảo.
- **Không bao giờ để repo kẹt mà UI không biết**: `GET P/state` (và `repoState` trong kết quả/lỗi) cho biết repo đang `idle | merging | rebasing | cherry-picking | reverting | bisecting` và `canContinue/canSkip/canAbort`. Khi một thao tác dừng vì xung đột, portal **không tự abort** (trừ `rebase` gọi qua `operations/*` không kèm `onConflict`, giữ hành vi cũ): trả **409 `CONFLICTS`** kèm `repoState` + danh sách xung đột, repo ở lại trạng thái dở để người dùng giải quyết bằng `resolve` rồi `continue` (hoặc `skip`/`abort`).
- Khi repo đang dở dang, mọi thao tác ghi làm thay đổi lịch sử/cây (`commit`, `merge`, `cherry-pick`, `revert`, `rebase*`, `stash*`, `reset`, `checkout`, `branch` có `checkout`, `discardChanges`, `cleanUntracked`, `pull`) bị chặn: **409 `OPERATION_IN_PROGRESS`** kèm `repoState`. Vẫn cho phép: `continue`, `skip`, `abort`, `resolve`, `stage`, `unstage`, các lệnh đọc, `fetch`, `push`, remote/tag/branch-rename/upstream/delete-branch.
- Thao tác hủy diệt/viết lại lịch sử đi theo cơ chế `describe` → `execute` + `confirmation.token` (một lần, ~60 s, gắn với trạng thái repo). Thiếu/sai/hết hạn/đã dùng/stale → **412 `CONFIRMATION_REQUIRED`**, repo nguyên vẹn, `details.description` có hậu quả + token mới.
- Cây làm việc có thay đổi tracked → thao tác cần cây sạch (`merge`, `cherry-pick`, `revert`, `rebase`, `rebase -i`, `stash branch`) trả 409 `DIRTY_WORKING_TREE` (`details.files`).
- Tham chiếu (`ref`, `sha`, `onto`) chỉ là revision thường (không bắt đầu `-`, không khoảng trắng); đường dẫn file kiểm như `docs/16` (403 `PATH_NOT_ALLOWED`).

## Phân loại thao tác (bảng `GIT_OPERATIONS`, kiểm tra lúc biên dịch)

| Hủy diệt / viết lại lịch sử (cần token)                                                                              | An toàn (chạy ngay)                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| cũ: `checkoutForce`, `discardChanges`, `resetHard`, `cleanUntracked`, `forcePush`, `deleteBranchForce`, `amend`, `rebase`, `pullRebase`, `remoteRemove` | cũ: `stage`, `unstage`, `commit`, `createBranch`, `checkout`, `fetch`, `pull`, `push`, `deleteBranch`, remote/tag…                                             |
| mới: **`rebaseInteractive`**, **`resetSoft`**, **`resetMixed`**, **`stashDrop`**                                       | mới: **`merge`**, **`cherryPick`**, **`revert`**, **`operationContinue`**, **`operationSkip`**, **`operationAbort`**, **`stashPush`**, **`stashApply`**, **`stashPop`**, **`stashBranch`**, **`resolveConflict`** |

`continue/skip/abort` là phần tiếp nối của một thao tác đã được xác nhận (hoặc an toàn) nên không cần token; `abort` đưa repo về trạng thái trước thao tác (mất phần giải quyết xung đột đang làm dở — đó chính là ý nghĩa của abort). `stashPop`/`stashApply` khi xung đột giữ nguyên stash.

## Đọc

| Method | Path                                                | → `data`                                                                                                                         |
| ------ | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `P/state`                                           | `GitRepoState`                                                                                                                   |
| GET    | `P/graph?limit&offset&cursor&branches&all&since&stats` | `GitGraph` — commit theo `--topo-order` kèm dữ liệu vẽ đồ thị                                                                    |
| GET    | `P/commits/:sha?path`                               | `GitCommitDetail` (metadata, file đổi, stat, `patch` ≤ 256 KB, `truncated`; commit merge so với parent đầu; `path` chỉ lọc `patch`) |
| GET    | `P/compare?base&head&path&threeDot`                 | `GitCompare` (diff `base → head`, `ahead/behind`, `mergeBase`, danh sách commit chỉ có ở `head` ≤ 200)                            |
| GET    | `P/reflog?limit(1–500, 100)&ref`                    | `GitReflog` `{ref, entries:[{index, selector, sha, shortSha, action, message, at}], hasMore}`; `ref` mặc định `HEAD`             |
| GET    | `P/stash`                                           | `GitStashEntry[]` `{index, selector, sha, message, branch, createdAt}`                                                           |
| GET    | `P/stash/:index?path`                               | `GitStashDetail` `{entry, files, stats, patch, truncated, untracked[]}`; 404 `STASH_NOT_FOUND`                                   |
| GET    | `P/conflicts`                                       | `GitConflicts` `{repoState, count, files:[GitConflictFile]}` (3 phía + nội dung có marker; `files` tối đa 200, `count` là tổng thật)                                        |
| GET    | `P/blame?path&rev`                                  | `GitBlame` `{path, rev, lines:[{line, sha, shortSha, author, authoredAt, summary, content}], truncated}` (≤ 5000 dòng)           |

### Đồ thị (`GET P/graph`)

- `limit` 1–500 (mặc định 200, trần cứng), `offset` 0–200000. Mặc định chỉ đi từ `HEAD`; `all=true` = mọi nhánh local + remote + tag + HEAD (không tính `refs/stash`); `branches=a,b` (hoặc lặp tham số) = chỉ các nhánh đó (tên local hoặc `origin/x`; không có → 404 `REF_NOT_FOUND`); `since` = `--since` (ISO date hoặc "2 weeks ago"). Repo chưa có commit → `commits:[]`.
- `stats=true` (mặc định tắt) thêm vào mỗi commit `stats: {files, additions, deletions}` — so với **cha đầu** (commit merge cũng vậy), `null` khi git không in số liệu (commit rỗng). Một lượt `git log --no-walk=unsorted -m --first-parent --shortstat` cho cả trang; nếu lượt này lỗi thì `stats` bị bỏ qua chứ không làm hỏng đồ thị. UI dùng nó cho chip "3 file +120 −8" trên hàng commit (Phase 10 / LR-5b).
- Thứ tự **topo** ổn định (con luôn đứng trước cha). Phân trang: dùng `nextCursor` của trang trước (`cursor` đã gói `offset` + trạng thái làn nên làn liền mạch giữa các trang); chỉ dùng `offset` thì làn bắt đầu lại từ trang đó. Refs đổi giữa hai lần gọi → `stale:true` (client nên tải lại từ đầu).
- Mỗi commit: `sha, shortSha, parents[], authorName, authorEmail, authoredAt, committedAt, subject, refs:[{name, fullName, kind:'head'|'branch'|'remote'|'tag', current}]` (HEAD đứng riêng `{kind:'head'}`; nhánh hiện tại có `current:true`) và dữ liệu vẽ:
  - `lane` (cột của nút, từ 0), `parentLanes[]` (với mỗi parent: cột mà đường nối đi tiếp xuống), `passLanes[]` (các cột có đường đi xuyên qua dòng này), `mergeLanes[]` (các cột đường từ trên đổ vào nút này rồi kết thúc). `laneCount` (cả trang) = số cột tối đa.
- `GitGraph = {commits, hasMore, nextCursor, limit, offset, laneCount, head:string|null, branch:string|null, stale}`.

### Trạng thái repo (`GitRepoState`)

`{state:'idle'|'merging'|'rebasing'|'cherry-picking'|'reverting'|'bisecting', conflicted, canContinue, canSkip, canAbort, interactive, step, total, head, branch, onto, oursLabel, theirsLabel}`. `conflicted` = còn đường dẫn chưa giải quyết; `canContinue` = đang dở và không còn xung đột; `canSkip` đúng với rebase/cherry-pick/revert; `step/total` (rebase, cherry-pick nhiều commit); `head` = commit đang áp dụng / nhánh đang merge; `oursLabel/theirsLabel` mô tả hai phía (khi rebase "ours" là nhánh đích, "theirs" là commit đang áp dụng — ngược trực giác, UI nên hiện nhãn này).

### Xung đột (`GitConflictFile`)

`{path, code ('UU'|'AA'|'DD'|'AU'|'UA'|'DU'|'UD'), kind:'both-modified'|'both-added'|'both-deleted'|'added-by-us'|'added-by-them'|'deleted-by-us'|'deleted-by-them', base, ours, theirs, merged}`; mỗi phía `{exists, sha, mode, binary, truncated, content}`; `merged` = file trong working tree (`content` có marker `<<<<<<<`, `hasMarkers`). Nội dung cắt ở 256 KB/phía, file nhị phân `content:null`.

## Ghi

Kết quả là `GitOperationResult` `{operation, summary, output, commit?, repoState?}` (`repoState` có ở merge/cherry-pick/revert/rebase*/continue/skip/abort/resolve). Mọi lệnh dưới tạo 200 trừ khi ghi khác.

| Method | Path                         | Body                                                                                    | Ghi chú                                                                                                                                                         |
| ------ | ---------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `P/commit`                   | `{message, amend?, allowEmpty?, signoff?, confirmation?}`                               | mở rộng; `amend` hủy diệt như cũ; còn xung đột chưa giải quyết → 409 `CONFLICTS`                                                                                |
| POST   | `P/merge`                    | `{ref, strategy?:'default'\|'ff-only'\|'no-ff', message?, squash?}`                     | xung đột → 409 `CONFLICTS`, `repoState=merging`. `ff-only` không ff được → 409 `OPERATION_FAILED`. `squash` để thay đổi trong index, **không** commit            |
| POST   | `P/cherry-pick`              | `{shas[1–50], noCommit?, mainline?}`                                                    | theo thứ tự cho; commit merge cần `mainline` (1-based). Xung đột → 409 `CONFLICTS`, `cherry-picking`                                                            |
| POST   | `P/revert`                   | `{sha, noCommit?, mainline?}`                                                           | như trên, `reverting`                                                                                                                                           |
| POST   | `P/rebase`                   | `{onto, onConflict?:'stop'\|'abort', confirmation?}`                                    | **hủy diệt**. Trên route này `onConflict` mặc định `stop` (xung đột → 409 `CONFLICTS`, `rebasing`); qua `operations/*` mặc định `abort` (hành vi cũ)             |
| POST   | `P/rebase/interactive`       | `{onto, todo:[{action,sha,message?}], onConflict?, confirmation?}`                      | **hủy diệt**, xem dưới                                                                                                                                          |
| POST   | `P/continue` · `/skip` · `/abort` | —                                                                                  | tự nhận loại thao tác dở; `idle` → 409 `NOTHING_TO_CONTINUE`; `continue` còn xung đột → 409 `CONFLICTS`; `skip` với merge → 400                                |
| POST   | `P/stash`                    | `{message?, includeUntracked?, keepIndex?}`                                             | không có gì để cất → 409 `NOTHING_TO_STASH`                                                                                                                     |
| POST   | `P/stash/apply` · `/pop`     | `{index}`                                                                               | `index` ≥ 0; không có → 404 `STASH_NOT_FOUND`; xung đột → 409 `CONFLICTS` (stash được giữ lại)                                                                  |
| POST   | `P/stash/drop`               | `{index, confirmation?}`                                                                | **hủy diệt**: describe liệt kê nội dung stash                                                                                                                   |
| POST   | `P/stash/branch`             | `{index, name}`                                                                         | 201; tạo nhánh từ commit gốc của stash, áp dụng và xóa stash; cần cây sạch                                                                                      |
| POST   | `P/reset`                    | `{ref, mode:'soft'\|'mixed'\|'hard', confirmation?}`                                    | cả ba mode **hủy diệt** (commit rời nhánh; hard còn mất thay đổi chưa commit) → op `resetSoft`/`resetMixed`/`resetHard`                                          |
| POST   | `P/resolve`                  | `{path, resolution:'ours'\|'theirs'\|'manual', content?, markResolved?:true}`           | `manual` bắt buộc `content` (UTF-8 ≤ 2 MB) và kiểm marker; sau đó `git add`. Trả `repoState`                                                                    |
| POST   | `P/operations/describe\|execute` | `GitOperationRequest`                                                              | thêm các `operation` mới: `merge`, `cherryPick`, `revert`, `operationContinue\|Skip\|Abort`, `stashPush\|Apply\|Pop\|Drop\|Branch`, `resetSoft\|Mixed`, `rebaseInteractive`, `resolveConflict`; `rebase` thêm `onConflict?`; `commit` thêm `allowEmpty?, signoff?` |

`resolve` với `markResolved:false` chỉ lưu nội dung (không `git add`, không kiểm marker). Marker còn lại khi `markResolved` → **422 `CONFLICT_MARKERS_REMAIN`** (`details.lines` = số dòng marker), file **không** bị ghi. Đường dẫn không nằm trong danh sách xung đột → 404 `CONFLICT_NOT_FOUND`. `ours`/`theirs` với phía bị xóa = chấp nhận xóa (`git rm`).

### Rebase tương tác (`rebaseInteractive`)

Body `{onto, todo:[{action:'pick'|'reword'|'edit'|'squash'|'fixup'|'drop', sha, message?}], onConflict?}`.

- `todo` liệt kê **đúng một lần mỗi commit** trong khoảng `onto..HEAD` theo thứ tự thực thi (cũ nhất trước; sắp xếp lại = reorder; `drop` = bỏ). Thiếu/trùng/sha ngoài khoảng/khoảng chứa commit merge/mục đầu là `squash|fixup`/`reword` thiếu `message`/`message` trên action khác (trừ `squash`)/todo rỗng → **422 `REBASE_TODO_INVALID`** (`details.problems[]`). Cây tracked bẩn → 409 `DIRTY_WORKING_TREE`. Đang dở → 409 `OPERATION_IN_PROGRESS`.
- `sha` chấp nhận dạng rút gọn; portal quy về sha đầy đủ rồi so với khoảng.
- `describe` liệt kê chính xác: commit bị drop (biến mất), nhóm squash/fixup (commit nào gộp vào commit nào, thông điệp kết quả), commit reword (subject cũ → mới), commit dừng lại (`edit`), thứ tự mới nếu đổi, và mọi commit đều được cấp id mới.
- Cách chạy: portal ghi todo vào `<gitdir>/dwp-rebase/` rồi chạy `git rebase -i --no-autosquash <onto>` với `GIT_SEQUENCE_EDITOR='sh -c '\''cat "$DWP_REBASE_TODO" > "$1"'\'' sh'` và `GIT_EDITOR=true`. `reword`/`squash` có `message` được thực hiện bằng dòng `exec git commit --amend -F <file>` do portal sinh (đường dẫn trong thư mục tạm, quote an toàn; message **không** đi qua shell). Thư mục tạm bị xóa khi repo về `idle` (xong/abort).
- `edit` dừng sau commit đó: kết quả thành công với `repoState.state='rebasing'`; sửa/commit/amend rồi gọi `continue`.
- `onConflict` mặc định `stop`. Dừng vì xung đột → 409 `CONFLICTS`; tiếp tục bằng `resolve` → `continue` (hoặc `skip`/`abort`). Hoàn tất → `repoState.state='idle'`.

## Mã lỗi mới (`details.errorCode`)

| Tình huống                                                                          | HTTP | `error.code`        | `errorCode`              | `details` thêm                                       |
| ----------------------------------------------------------------------------------- | ---- | ------------------- | ------------------------ | ---------------------------------------------------- |
| Thao tác dừng vì xung đột / `continue` còn xung đột (repo ở lại trạng thái dở)      | 409  | `CONFLICT`          | `CONFLICTS`              | `repoState`, `conflicts:[{path,code,kind}]`           |
| Repo đang dở dang, thao tác ghi bị chặn                                             | 409  | `CONFLICT`          | `OPERATION_IN_PROGRESS`  | `repoState`                                          |
| `continue/skip/abort` khi `idle` (hoặc `bisecting` với continue)                    | 409  | `CONFLICT`          | `NOTHING_TO_CONTINUE`    | `repoState`                                          |
| Todo rebase -i sai                                                                  | 422  | `VALIDATION_FAILED` | `REBASE_TODO_INVALID`    | `problems[]`                                         |
| Không có gì để cất                                                                  | 409  | `CONFLICT`          | `NOTHING_TO_STASH`       |                                                      |
| Stash `index` không có                                                              | 404  | `NOT_FOUND`         | `STASH_NOT_FOUND`        |                                                      |
| `resolve` file không nằm trong danh sách xung đột                                   | 404  | `NOT_FOUND`         | `CONFLICT_NOT_FOUND`     |                                                      |
| `resolve manual` còn marker khi `markResolved`                                      | 422  | `VALIDATION_FAILED` | `CONFLICT_MARKERS_REMAIN`| `lines`                                              |

Mọi lỗi của thao tác ghi, khi repo đang không `idle`, đều kèm `details.repoState` (kể cả `OPERATION_FAILED`, ví dụ cherry-pick commit rỗng → dừng ở `cherry-picking`, dùng `skip`). Các lỗi còn lại như `docs/16` và `docs/20`.

## Gợi ý cho UI

- Sau **mọi** thao tác ghi gọi `GET P/state`; nếu `state !== 'idle'` hiện banner "đang merge/rebase… (bước x/y)" với nút Continue (khi `canContinue`), Skip (`canSkip`), Abort (`canAbort`) và màn giải quyết xung đột (`GET P/conflicts`: 3 cột base/ours/theirs + ô sửa tay; "Đánh dấu đã giải quyết" = `resolve manual`).
- Đồ thị: vẽ SVG từ `lane/parentLanes/passLanes/mergeLanes`, tải trang kế bằng `nextCursor`; click commit → `GET P/commits/:sha`.
- Rebase -i: lấy `GET P/graph?limit=N` để lập todo (cũ nhất trước = đảo thứ tự), người dùng đổi action/thứ tự → `operations/describe` (`rebaseInteractive`) hiển thị hậu quả → `execute` kèm token.
- Reflog là lưới an toàn: sau reset/amend/rebase, `GET P/reflog` cho sha cũ → `reset`/`branch from` để khôi phục.

## Diff của file untracked (FB-F, feedback vòng 3)

`git diff` bỏ qua file chưa theo dõi nên tab Thay đổi từng để pane diff trống. Giờ `GET P/diff?path=<file>&untracked=true` (cả `/repos/:id/git/diff` và `/projects/:id/git/diff`; `untracked` mặc định `false`, tương thích ngược) trả cùng DTO `GitDiff` nhưng `patch` là diff **file mới**:

- `diff --git a/<p> b/<p>` + `new file mode 100644|100755|120000` + `--- /dev/null` + `+++ b/<p>` + `@@ -0,0 +1,N @@` + toàn bộ dòng `+…` (giữ nguyên `\r` của CRLF; không có newline cuối → `\ No newline at end of file`). `files = [{path, kind:'added', additions:N, deletions:0, binary:false}]`, `untracked:true`, `size` = số byte của cả file (field optional mới, thêm vào `GitDiffSchema`).
- File rỗng: header `new file mode`, không có hunk (`additions:0`). Nhị phân (có byte NUL trong 8000 byte đầu, như Git): `Binary files /dev/null and b/<p> differ`, `binary:true`, `additions/deletions:null`, không có nội dung. Symlink: hiện đúng chuỗi đích (mode `120000`), **không bao giờ đi theo link**.
- Quá `maxBytes` (mặc định 256 KiB, như diff thường): đọc tối đa `maxBytes`, cắt sau dòng nguyên cuối, `truncated:true`, `size` cho biết kích thước thật; `N` chỉ đếm phần đã hiện.
- **Bảo mật:** đường dẫn qua `resolveRepoPaths` (403 `PATH_NOT_ALLOWED` cho `..`, tuyệt đối, `.git`, symlink thoát repo); host kiểm lại (không `..`/`.git`, thư mục cha `realpath` phải nằm trong repo, `lstat` chỉ nhận file thường/symlink, mở `O_NOFOLLOW`, chỉ đọc ≤ `maxBytes`). Server chỉ đọc khi `git ls-files --others --exclude-standard` (pathspec literal) liệt kê **đúng file đó**: file bị `.gitignore`, file đã tracked, glob/thư mục → rơi về diff thường (thường rỗng), không rò nội dung. Không ghi gì: không `git add -N`, không đổi index/status (có test).
- Web: `getGitDiff(owner, path, staged, untracked)` (khóa cache có thêm `'untracked'`), `DiffPanel` gọi với `untracked` khi file ở nhóm "Chưa theo dõi", nhãn "File mới (chưa theo dõi)", thông báo rỗng/nhị phân/quá lớn qua i18n `repo.diff.untracked.*`; chế độ 2 cột có cột trái trống. File đã stage dùng `diff --cached` như cũ.
- Test: `packages/host/test/git/untracked.test.ts`, `packages/modules/test/git/safety.test.ts`, `apps/server/test/git/routes.test.ts`, `apps/web/test/repositories/{git,diff}-model.test.ts`, e2e `environments-git.spec.ts` (mock) và `repos-git-real.spec.ts` (repo git thật).

## Ghi chú kỹ thuật

- Host: `packages/host/src/git/{graph,repo-state}.ts` (đọc), `GitRunOptions.env` (biến môi trường theo lệnh). Modules: `packages/modules/src/git/{plan,advanced-planners,rebase-todo}.ts` (`plan.ts` chặn thao tác ghi khi repo đang dở rồi điều phối sang planner cơ bản / nâng cao), bảng `GIT_OPERATIONS`, `GitService` (`graph/commitDetail/compare/reflog/stashList/stashShow/conflicts/repoState/blame` + merge/cherryPick/revert/continue/skip/abort/stash*/reset/resolveConflict/rebaseInteractive). Server: `apps/server/src/routes/git-advanced.ts`, ánh xạ lỗi trong `http/git-errors.ts`.
- Test: `packages/modules/test/git/{advanced-read,advanced-ops,rebase-interactive}.test.ts`, `apps/server/test/git/advanced-routes.test.ts` (repo tạm + remote bare thật).
