# 20 — Repos & Git độc lập với Project (Phase 9, T075–T077 backend)

Git không còn là tính năng của Project. Một **repo** là thư mục (thường là working tree Git, nhưng không bắt buộc) được đăng ký vào portal; project chỉ _có thể_ trùng thư mục với một repo. Không có khóa ngoại giữa hai bên: xóa project không xóa repo và ngược lại; hủy đăng ký repo **không bao giờ xóa file**.

- Tiền tố `/api/v1`; response thành công `{ "data": … }`; lỗi `{ "error": { code, message, details?, requestId } }`; mã miền ở `error.details.errorCode`.
- API cũ `/projects/:projectId/git/*` (xem `docs/16-environments-git-contract.md`) **giữ nguyên**, kể cả `fetch|pull|push` không cần remote. Điểm khác duy nhất: lỗi xác thực / không kết nối vẫn báo `OPERATION_FAILED` (409) ở API cũ, còn API repo báo `AUTH_FAILED`/`REMOTE_UNREACHABLE` (502).
- Project tìm repo của mình bằng `GET /projects/:projectId/repo` (tự đăng ký lần đầu) rồi dùng `/repos/:id/git/*`. Token xác nhận thao tác hủy diệt dùng chung giữa hai đường (gắn với thư mục).
- Kiểu dữ liệu ở `packages/contracts/src/repos.ts` (`RepoDto`, `CloneJobDto`, schema request) và `packages/contracts/src/git.ts` (`Git*Schema`, `GitTag`).

## Quy tắc chung của repo-scoped Git

- **Không đoán**: `fetch` bắt buộc `remote`; `pull` và `push` bắt buộc `remote` **và** `branch`. Thiếu → **422** `VALIDATION_FAILED` `{errorCode:'REMOTE_REQUIRED'|'BRANCH_REQUIRED'}`. Không có `fetch --all`, không có `pull` trần. (Sai kiểu dữ liệu vẫn là 400 `VALIDATION_FAILED {issues}`.)
- Remote phải tồn tại (404 `REMOTE_NOT_FOUND`); với `pull` và `fetch` có `branch`, nhánh phải tồn tại **trên remote** (hỏi remote bằng `ls-remote`, 404 `BRANCH_NOT_FOUND`); `push` cần nhánh local tồn tại (404 `REF_NOT_FOUND`). Nhánh remote chưa có thì push được (tạo mới).
- Xác thực: dùng cấu hình sẵn của máy (ssh-agent, credential helper). Portal **không** hỏi/lưu mật khẩu hay token. Git chạy không tương tác: `GIT_TERMINAL_PROMPT=0`, `GIT_ASKPASS` rỗng, ssh thêm `-o BatchMode=yes -o ConnectTimeout=20` vào `GIT_SSH_COMMAND` hiện có của user (không ghi đè cấu hình ssh). Có timeout (fetch/pull/push mặc định 120 s; clone 15 phút). Không bao giờ treo chờ nhập.
- Credential trong URL luôn bị che (`https://***@host/…`); URL **chứa credential bị từ chối** (`INVALID_URL`).
- Thao tác an toàn chạy ngay; thao tác hủy diệt/viết lại lịch sử đi theo cơ chế token (`describe` → `execute` kèm `confirmation.token`; thiếu/sai/hết hạn → 412 `CONFIRMATION_REQUIRED`).
- Thư mục chưa phải repo Git → mọi `/repos/:id/git/*` trả 409 `NOT_A_REPOSITORY` (hãy gọi `init`).

## Registry

| Method | Path                 | Body / query                                           | → `data` / mã                                                                                                                                                                         |
| ------ | -------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/repos`             | `?query&isGit=true\|false&tag&limit(1–200, 50)&offset` | **Top-level** `{data: RepoDto[], nextCursor: string\|null, total}` (như `/projects`, thêm `total`). Sắp xếp theo tên. `query` khớp name/path/description (không phân biệt hoa/thường) |
| POST   | `/repos`             | `{path, name?, description?, tags?}`                   | 201 `RepoDto`. Thư mục phải tồn tại; **không cần là repo Git** (`isGit:false`)                                                                                                        |
| POST   | `/repos/init`        | `{path, name?, description?, tags?, initialBranch?}`   | 201 `RepoDto` (`isGit:true`): đăng ký (nếu chưa) rồi `git init`                                                                                                                       |
| GET    | `/repos/:id`         | —                                                      | `RepoDto`                                                                                                                                                                             |
| PATCH  | `/repos/:id`         | `{name?, description?, tags?}` (≥1 trường)             | `RepoDto`                                                                                                                                                                             |
| DELETE | `/repos/:id`         | —                                                      | **204**; chỉ xóa bản ghi, **không** xóa file; không có xác nhận                                                                                                                       |
| POST   | `/repos/:id/refresh` | —                                                      | `RepoDto`: kiểm lại `isGit` (và `exists`), cập nhật `lastCheckedAt`                                                                                                                   |
| POST   | `/repos/:id/init`    | `{initialBranch?}`                                     | `RepoDto`; thư mục đã là repo → 409 `ALREADY_A_REPOSITORY` (không ghi đè); tên nhánh sai → 400                                                                                        |
| GET    | `/projects/:id/repo` | —                                                      | `RepoDto` của thư mục project (đăng ký nếu chưa có; `projects:[{id,name}]` cho biết liên kết)                                                                                         |

`RepoDto`: `{id, name, path (realpath tuyệt đối, duy nhất), isGit, tags[], description, createdAt, updatedAt (ms), lastCheckedAt|null, exists (tính lúc đọc), projects:[{id,name}] (project có cùng đường dẫn)}`. `isGit` là kết quả kiểm tra tại lúc đăng ký/refresh/init/clone, không tự cập nhật.

Đường dẫn bị từ chối (403 `PATH_NOT_ALLOWED`, `errorCode:'REPO_PATH_NOT_ALLOWED'`): thư mục gốc `/`, chính thư mục home, thư mục hệ thống (`/etc`, `/usr`, `/proc`, `/sys`, `/dev`, `/boot`, `/bin`, `/sbin`, `/lib*`, `/run`, `/var/lib|log|run|spool|cache`, …), kho credential (`~/.ssh`, `~/.gnupg`, `~/.aws`, `~/.kube`, `~/.docker`, `~/.config/gcloud`) và thư mục dữ liệu/log của portal (kể cả con). Đã đăng ký → 409 `REPO_PATH_CONFLICT`. Không tồn tại / không phải thư mục → 422 `REPO_PATH_INVALID`. Repo không có → 404 `REPO_NOT_FOUND`.

## Clone (job nền, chọn **202 + job**)

Clone có thể rất lâu nên **luôn** trả **202** kèm `CloneJobDto` (`state:'running'`); client poll `GET /repos/clone/:jobId` (~1 s). Không có chế độ 201 đồng bộ. Job nằm trong bộ nhớ (giữ 20 job đã xong gần nhất; backend restart thì mất — repo đã clone xong vẫn nằm trong registry).

| Method | Path                         | Body                                                                                         | → `data` / mã                                                                                                                                             |
| ------ | ---------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/repos/clone`               | `{url, parentDir, directoryName?, branch?, depth?, name?, tags?, asProject?:{name?, tags?}}` | **202** `CloneJobDto`; lỗi kiểm tra đầu vào trả ngay (bảng dưới), không tạo job                                                                           |
| GET    | `/repos/clone`               | —                                                                                            | `CloneJobDto[]` (mới nhất trước)                                                                                                                          |
| GET    | `/repos/clone/:jobId`        | —                                                                                            | `CloneJobDto`; 404 `CLONE_JOB_NOT_FOUND`                                                                                                                  |
| POST   | `/repos/clone/:jobId/cancel` | —                                                                                            | `CloneJobDto` sau khi dừng (kill cả cây tiến trình, xóa thư mục đã tạo dở): `state:'cancelled'`, `error.code:'CANCELLED'`. Job đã xong → trả nguyên trạng |

`CloneJobDto`: `{id, state:'running'|'succeeded'|'failed'|'cancelled', url (đã che credential), targetPath, branch|null, depth|null, progress:{phase|null, percent|null, message|null} (phase = nhãn của git như "Receiving objects"; percent 0–100 trong phase), startedAt, finishedAt|null, error:{code,message,stderr?}|null, repo: RepoDto|null, project:{id,name}|null, projectError|null}`.

- Thành công: `repo` đã đăng ký (`isGit:true`); nếu có `asProject` thì `project` được tạo (dùng tên `asProject.name ?? name ?? tên thư mục`); nếu tạo project lỗi, clone vẫn `succeeded` và `projectError` có lý do (file giữ nguyên).
- Thất bại: `error.code` ∈ `AUTH_FAILED` · `REMOTE_UNREACHABLE` · `TIMEOUT` · `OPERATION_FAILED`; thư mục đích do clone tạo bị xóa (thư mục rỗng có sẵn được giữ).
- `url` được chấp nhận: `https://host/…` · `ssh://[user@]host[:port]/…` · scp-like `user@host:path` · `file:///…` · đường dẫn tuyệt đối cục bộ. **Cấm** (422 `INVALID_URL`): bắt đầu bằng `-`; transport helper `ext::`/`fd::`/`x::`; scheme khác (`http`, `git`, `ftp`…); credential/mật khẩu trong URL; user/host bắt đầu bằng `-` hay chứa `%`; khoảng trắng/ký tự điều khiển (trừ đường dẫn cục bộ); đường dẫn tương đối. Git chạy với `protocol.ext.allow=never` và `GIT_ALLOW_PROTOCOL=file:https:ssh`, không clone submodule.
- Đích = `parentDir/directoryName` (mặc định lấy từ URL; `directoryName` là một tên thư mục đơn, không `/`, `..`, bắt đầu `-`). `parentDir` phải tồn tại, không thuộc danh sách cấm (home được phép làm cha). Đích đã tồn tại và không rỗng / là file / đã đăng ký → 409 `TARGET_EXISTS`. Thư mục rỗng có sẵn được dùng.
- Nhân bản **record cấu hình project** là việc của API project (không thuộc đây).

## Git của một repo — `/repos/:id/git/*`

Đọc

| Method | Path                      | Body / query               | → `data`                                                                           |
| ------ | ------------------------- | -------------------------- | ---------------------------------------------------------------------------------- |
| GET    | `/repos/:id/git/status`   | —                          | `GitStatus`                                                                        |
| GET    | `/repos/:id/git/history`  | `?limit(1–200, 50)&offset` | `GitHistory`                                                                       |
| GET    | `/repos/:id/git/diff`     | `?path&staged&untracked`   | `GitDiff` (`untracked=true`: diff dạng file mới, xem `docs/21`)                    |
| GET    | `/repos/:id/git/branches` | —                          | `GitBranchList`                                                                    |
| GET    | `/repos/:id/git/remotes`  | —                          | `GitRemote[]` (URL che credential)                                                 |
| GET    | `/repos/:id/git/tags`     | —                          | `GitTag[]` `{name, annotated, sha, targetSha, subject, taggedAt}` (mới nhất trước) |

Ghi (kết quả `GitOperationResult` `{operation, summary, output, commit?}`; "201" khi tạo mới)

| Method | Path                                  | Body                                                           | Ghi chú                                                                                                                                                                                                       |
| ------ | ------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/repos/:id/git/stage` · `/unstage`   | `{paths[]}`                                                    | như API cũ                                                                                                                                                                                                    |
| POST   | `/repos/:id/git/commit`               | `{message, amend?, confirmation?}`                             | như API cũ                                                                                                                                                                                                    |
| POST   | `/repos/:id/git/checkout`             | `{ref, force?, confirmation?}`                                 | như API cũ                                                                                                                                                                                                    |
| POST   | `/repos/:id/git/branch`               | `{name, from?, checkout?}`                                     | 201                                                                                                                                                                                                           |
| POST   | `/repos/:id/git/branches/rename`      | `{from, to}`                                                   | nhánh local; `to` trùng → 409 `ALREADY_EXISTS`                                                                                                                                                                |
| POST   | `/repos/:id/git/branches/upstream`    | `{branch, remote, remoteBranch}` hoặc `{branch}` (bỏ upstream) | cần tracking ref `remote/remoteBranch` (fetch trước) → không có: 404 `BRANCH_NOT_FOUND`; chỉ có một trong hai `remote`/`remoteBranch` → 400                                                                   |
| POST   | `/repos/:id/git/branches/delete`      | `{branch, force?, confirmation?}`                              | `force:true` = xóa nhánh chưa merge, cần token                                                                                                                                                                |
| POST   | `/repos/:id/git/remotes`              | `{name, url, pushUrl?}`                                        | 201; trùng tên → 409 `ALREADY_EXISTS`; URL nguy hiểm → 422 `INVALID_URL`                                                                                                                                      |
| POST   | `/repos/:id/git/remotes/:name/rename` | `{newName}`                                                    | tracking branches đi theo                                                                                                                                                                                     |
| POST   | `/repos/:id/git/remotes/:name/url`    | `{url, push?:false}`                                           | `push:true` đổi push URL                                                                                                                                                                                      |
| POST   | `/repos/:id/git/remotes/:name/remove` | `{confirmation?}`                                              | **hủy diệt**: xóa URL + mọi tracking branch của remote; 412 + token lần đầu                                                                                                                                   |
| POST   | `/repos/:id/git/fetch`                | `{remote, branch?, tags?:false, prune?:false}`                 | `branch` → chỉ nhánh đó (cập nhật `refs/remotes/<remote>/<branch>`)                                                                                                                                           |
| POST   | `/repos/:id/git/pull`                 | `{remote, branch, mode?:'ff-only'\|'merge'\|'rebase'}`         | mặc định `ff-only`; `merge` có thể tạo merge commit/xung đột (repo ở trạng thái merge — xem status); `rebase` **hủy diệt** (cần `confirmation`, `operation:'pullRebase'`)                                     |
| POST   | `/repos/:id/git/push`                 | `{remote, branch, setUpstream?:false, tags?:false}`            | không force; non-fast-forward → 409 `OPERATION_FAILED`. Force push chỉ qua `operations/*` (`forcePush`, cần token, cũng bắt buộc remote+branch)                                                               |
| POST   | `/repos/:id/git/tags`                 | `{name, ref?, message?}`                                       | 201; có `message` → annotated, không → lightweight; trùng → 409 `ALREADY_EXISTS`                                                                                                                              |
| POST   | `/repos/:id/git/tags/delete`          | `{name}`                                                       | xóa tag **local**; không có → 404 `TAG_NOT_FOUND`                                                                                                                                                             |
| POST   | `/repos/:id/git/tags/push`            | `{remote, name}`                                               | push một tag, không force                                                                                                                                                                                     |
| POST   | `/repos/:id/git/operations/describe`  | `GitOperationRequest`                                          | → `GitOperationDescription` (đường chính cho thao tác hủy diệt)                                                                                                                                               |
| POST   | `/repos/:id/git/operations/execute`   | `GitOperationRequest` + `confirmation?`                        | → `GitOperationResult`. Cũng chạy mọi thao tác ở trên (`remoteAdd`, `remoteRename`, `remoteSetUrl`, `remoteRemove`, `renameBranch`, `setUpstream`, `tagCreate`, `tagDelete`, `tagPush`, `pull` với `mode`, …) |

`GitOperationRequest` mới: `{operation:'remoteAdd', name, url, pushUrl?}` · `remoteRename {name,newName}` · `remoteSetUrl {name,url,push?}` · `remoteRemove {name}` · `renameBranch {branch,newName}` · `setUpstream {branch, remote?, remoteBranch?}` · `tagCreate {name, ref?, message?}` · `tagDelete {name}` · `tagPush {remote,name}`; `fetch` thêm `branch?, tags?`; `pull` thêm `branch?, mode?`; `push` thêm `tags?`. Trên route `/repos/:id/…` các thao tác mạng vẫn **bắt buộc** remote (và branch) — kể cả qua `operations/*`. Trên `/projects/:id/git/operations/*` các trường đó vẫn tùy chọn (tương thích cũ).

Phân loại: **hủy diệt (cần token)** = `checkoutForce`, `discardChanges`, `resetHard`, `cleanUntracked`, `forcePush`, `deleteBranchForce`, `amend`, `rebase` (cũ) + **`remoteRemove`, `pullRebase`** (mới). Còn lại an toàn.

## Ánh xạ lỗi (bổ sung cho `docs/16`)

| Tình huống                                                                                                 | HTTP | `error.code`        | `details.errorCode`                          |
| ---------------------------------------------------------------------------------------------------------- | ---- | ------------------- | -------------------------------------------- |
| Xác thực remote thất bại (ssh publickey/host key, credential helper, 401/403, "terminal prompts disabled") | 502  | `INTERNAL_ERROR`    | `AUTH_FAILED` (+ `stderr` đã che credential) |
| Không kết nối/không phân giải được host/remote không tồn tại/TLS lỗi                                       | 502  | `INTERNAL_ERROR`    | `REMOTE_UNREACHABLE` (+ `stderr`)            |
| Quá thời gian (kể cả host treo)                                                                            | 504  | `INTERNAL_ERROR`    | `TIMEOUT`                                    |
| URL không hợp lệ/nguy hiểm                                                                                 | 422  | `VALIDATION_FAILED` | `INVALID_URL`                                |
| Thiếu remote / thiếu branch (route repo)                                                                   | 422  | `VALIDATION_FAILED` | `REMOTE_REQUIRED` / `BRANCH_REQUIRED`        |
| Đích clone đã tồn tại và không rỗng / đã đăng ký                                                           | 409  | `CONFLICT`          | `TARGET_EXISTS`                              |
| Thư mục đã là repo Git (init)                                                                              | 409  | `CONFLICT`          | `ALREADY_A_REPOSITORY`                       |
| Remote/branch/tag đã tồn tại                                                                               | 409  | `CONFLICT`          | `ALREADY_EXISTS`                             |
| Nhánh không có trên remote / không có tracking ref                                                         | 404  | `NOT_FOUND`         | `BRANCH_NOT_FOUND`                           |
| Tag không có                                                                                               | 404  | `NOT_FOUND`         | `TAG_NOT_FOUND`                              |
| Job clone bị hủy                                                                                           | 409  | `CONFLICT`          | `CANCELLED` (trong `job.error.code`)         |
| Repo không có / job clone không có                                                                         | 404  | `NOT_FOUND`         | `REPO_NOT_FOUND` / `CLONE_JOB_NOT_FOUND`     |
| Thư mục đã đăng ký                                                                                         | 409  | `CONFLICT`          | `REPO_PATH_CONFLICT`                         |
| Đường dẫn bị cấm                                                                                           | 403  | `PATH_NOT_ALLOWED`  | `REPO_PATH_NOT_ALLOWED`                      |
| Đường dẫn không tồn tại / không phải thư mục                                                               | 422  | `VALIDATION_FAILED` | `REPO_PATH_INVALID`                          |

Các lỗi còn lại (`CONFIRMATION_REQUIRED` 412, `DIRTY_WORKING_TREE` 409, `PATH_NOT_ALLOWED`, `NOTHING_TO_COMMIT`, `REF_NOT_FOUND`, `REMOTE_NOT_FOUND`, `OPERATION_FAILED`, `NOT_A_REPOSITORY`, `GIT_UNAVAILABLE`) giữ nguyên như `docs/16`.

## Gợi ý cho UI

- Màn hình danh sách repo: `GET /repos` (phân trang `nextCursor`/`total`), badge `isGit`, `exists:false` → hiện cảnh báo + nút Refresh/Unregister. Đăng ký: chọn thư mục → `POST /repos`; nếu `isGit:false` đề nghị `POST /repos/:id/init`.
- Clone: form `url`, `parentDir`, `directoryName?`, `branch?`, `depth?`, checkbox "đăng ký thành project". Sau 202 poll job ~1 s, vẽ `progress.phase/percent`, nút Hủy; `AUTH_FAILED` → gợi ý "cấu hình ssh key / credential helper trên máy này" (portal không nhập mật khẩu).
- Fetch/Pull/Push: bắt người dùng chọn remote (và branch) trong dropdown lấy từ `remotes` + `branches`; không có mặc định ngầm.
- Thao tác hủy diệt: luồng `describe` → hộp thoại hậu quả → `execute` kèm token, như màn hình Git hiện có.

## Ghi chú kỹ thuật

- Bảng `git_repos` (migration `0011-git-repos.sql`), `ReposRepository` (`@dwp/storage`), `ReposService` (`@dwp/modules`: `list/get/register/update/unregister/refresh/ensureForProject/init/initAtPath/startClone/getCloneJob/listCloneJobs/cancelClone/close`), `GitService` nhận `GitTarget = projectId | {projectId} | {repoId}` (target `{repoId}` là strict). Khóa tuần tự và token xác nhận gắn với **thư mục**, nên project và repo cùng thư mục dùng chung.
- Host: `GitRunner` (init/clone ngoài repo, có `AbortSignal`, đọc tiến độ stderr), `parseGitRemoteUrl`, `classifyGitFailure`, môi trường không tương tác (`gitEnvironment`).
- Realtime cho tiến độ clone **chưa** nối vào WebSocket (`createProjectsRuntime` có hook `publishClone`); hiện chỉ poll REST.
- Test: `apps/server/test/repos/routes.test.ts`, `packages/modules/test/{repos,git/remotes.test.ts}`, `packages/host/test/git/urls.test.ts`, `packages/storage/test/repos`.
