# Hợp đồng Workspaces & Workflows (US6)

Kiểu dữ liệu: `packages/contracts/src/workspaces.ts`, `workflows.ts`. Mọi đường dẫn có tiền tố `/api/v1`. Response thành công bọc `{ data }`; lỗi theo `ApiErrorResponse` (`{error:{code,message,details?,requestId}}`). Mã miền chi tiết nằm ở **`error.details.errorCode`** (`WorkspaceErrorCode` / `WorkflowErrorCode`), cùng quy ước với `docs/16-environments-git-contract.md`: UI quyết định hành vi theo `details.errorCode`, hiển thị `message`.

## Nguyên tắc chung

- **Không nhận đường dẫn tự do từ client.** Workspace chỉ tham chiếu `projectId`/`actionId` đã đăng ký; workflow chỉ tham chiếu `actionId` hoặc script cục bộ có `workingDirectory` tương đối project (ra ngoài project → node `failed`, không chạy). Không có "remote target" ở bất kỳ đâu: định nghĩa workflow chứa `url/host/ssh/server/target/...` bị từ chối lúc lưu và lúc validate.
- **Start/stop/run không block**: trả **202** ngay với snapshot đầu tiên; tiến trình đến qua realtime (hoặc poll `GET .../runs/:runId`).
- **Giá trị env override của member không bao giờ được trả lại**: response chỉ có `envOverrideKeys: string[]` (tên khóa). Giá trị chỉ ghi, được ghép vào môi trường khi member chạy.
- Run của workspace nằm **trong bộ nhớ** (50 run gần nhất, mất khi backend khởi động lại). Trạng thái thực của từng member (`/status`) suy ra từ execution thật trong DB nên luôn đúng sau restart. Run của workflow được lưu DB và còn sau khi xóa workflow (`workflowName` + snapshot `definition`).

## Workspaces

| Method | Path                                                        | Body / query                                                                                                                                    | → `data`                                                                                                 |
| ------ | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| GET    | `/workspaces`                                               | —                                                                                                                                               | `WorkspaceDto[]` (theo tên)                                                                              |
| POST   | `/workspaces`                                               | `CreateWorkspaceSchema` `{name, description?, sharedEnvProfileId?}`                                                                             | 201 `WorkspaceDto`                                                                                       |
| GET    | `/workspaces/:id`                                           | —                                                                                                                                               | `WorkspaceDetailDto` `{workspace, members: WorkspaceMemberDto[], dependencies}`                          |
| PATCH  | `/workspaces/:id`                                           | `UpdateWorkspaceSchema` (≥ 1 trường)                                                                                                            | `WorkspaceDto`                                                                                           |
| DELETE | `/workspaces/:id`                                           | —                                                                                                                                               | 204. Chỉ xóa bản ghi workspace; **không** xóa project/action/execution, không dừng tiến trình đang chạy  |
| PUT    | `/workspaces/:id/graph`                                     | `ReplaceWorkspaceGraphSchema` `{members[{id?,projectId,actionId?,role?,readiness?,envOverrides?}], dependencies[{memberId,dependsOnMemberId}]}` | `WorkspaceDetailDto`. Thay **toàn bộ** members + dependencies, atomic; sai → không đổi gì                |
| GET    | `/workspaces/:id/graph`                                     | —                                                                                                                                               | `WorkspaceGraphDto` `{members, dependencies, layers, startOrder, stopOrder}`                             |
| POST   | `/workspaces/:id/members`                                   | `AddWorkspaceMemberSchema` `{projectId, actionId?, role?, readiness?, envOverrides?}`                                                           | 201 `WorkspaceMemberDto`                                                                                 |
| PATCH  | `/workspaces/:id/members/:memberId`                         | `UpdateWorkspaceMemberSchema` (≥ 1 trường)                                                                                                      | `WorkspaceMemberDto`                                                                                     |
| DELETE | `/workspaces/:id/members/:memberId`                         | —                                                                                                                                               | 204 (kéo theo các cạnh liên quan)                                                                        |
| POST   | `/workspaces/:id/dependencies`                              | `WorkspaceDependencySchema` `{memberId, dependsOnMemberId}`                                                                                     | 201 `WorkspaceDependencyDto` (chu trình / tự tham chiếu → 422)                                           |
| DELETE | `/workspaces/:id/dependencies/:memberId/:dependsOnMemberId` | —                                                                                                                                               | 204                                                                                                      |
| GET    | `/workspaces/:id/readiness`                                 | —                                                                                                                                               | `WorkspaceReadinessDto` (member thiếu action → `issues[{memberId,projectId,code}]`); không chạy gì       |
| GET    | `/workspaces/:id/status`                                    | —                                                                                                                                               | `WorkspaceStatusDto` `{members[{memberId,projectId,actionId,state,executionId,lastState}], activeRunId}` |
| POST   | `/workspaces/:id/start`                                     | `StartWorkspaceRequestSchema` `{readiness?, settleMs?, readyTimeoutMs?, skipUnconfigured?}` (body tùy chọn)                                     | **202** `WorkspaceRunDto` (`operation:'start'`, mọi member `pending`); KHÔNG đợi service sẵn sàng        |
| POST   | `/workspaces/:id/stop`                                      | —                                                                                                                                               | **202** `WorkspaceRunDto` (`operation:'stop'`); dừng member phụ thuộc trước, dependency sau              |
| GET    | `/workspaces/:id/runs`                                      | `?operation=start\|stop`                                                                                                                        | `WorkspaceRunDto[]` (mới nhất trước)                                                                     |
| GET    | `/workspaces/:id/runs/:runId`                               | —                                                                                                                                               | `WorkspaceRunDto`                                                                                        |

Ghi chú hành vi:

- Thứ tự start theo `layers` (dependency trước); mỗi member chỉ chờ dependency của nó (chuỗi độc lập không chặn nhau). Dependency "sẵn sàng" khi execution `running` và giữ nguyên `settleMs` (mặc định 300 ms), hoặc đã `succeeded`; member `readiness:'succeeded'` (bước một lần) cần kết thúc thành công.
- Dependency thất bại → dependents (bắc cầu) `blocked` với `blockedBy[]` + `reason`, không bao giờ được start; member độc lập vẫn start; không rollback phần đã chạy. `status` của run: `completed` / `partial` / `failed` / `cancelled`.
- Action của member đang chạy sẵn được "nhận" (không start hai lần).
- `stop` khi đang có run `start` ở trạng thái `in_progress`: run start bị hủy trước (member chưa start → `skipped`), rồi stop. `stop` khi đang có run `stop` khác → 409.
- Route cố định (`/graph`, `/readiness`, `/status`, `/start`, `/stop`, `/runs`, `/members`, `/dependencies`) luôn nằm sau `/:id`; không có id nào bị đọc nhầm thành đoạn cố định.

### Ánh xạ lỗi Workspaces

| Tình huống                                                                              | HTTP | `error.code`        | `details`                                                                                                                |
| --------------------------------------------------------------------------------------- | ---- | ------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Body/query/params sai schema                                                            | 400  | `VALIDATION_FAILED` | `{issues}` (chuẩn của `parseRequest`)                                                                                    |
| Workspace không tồn tại                                                                 | 404  | `NOT_FOUND`         | `{errorCode:'WORKSPACE_NOT_FOUND'}`                                                                                      |
| Member không tồn tại (hoặc thuộc workspace khác)                                        | 404  | `NOT_FOUND`         | `{errorCode:'WORKSPACE_MEMBER_NOT_FOUND'}`                                                                               |
| Run không tồn tại (hoặc thuộc workspace khác; run mất sau restart)                      | 404  | `NOT_FOUND`         | `{errorCode:'WORKSPACE_RUN_NOT_FOUND'}`                                                                                  |
| Trùng tên workspace                                                                     | 409  | `CONFLICT`          | `{errorCode:'WORKSPACE_NAME_CONFLICT'}`                                                                                  |
| Cùng project + action đã là member                                                      | 409  | `CONFLICT`          | `{errorCode:'WORKSPACE_MEMBER_CONFLICT'}`                                                                                |
| Member trỏ project không tồn tại / action không thuộc project                           | 422  | `VALIDATION_FAILED` | `{errorCode:'WORKSPACE_REFERENCE_INVALID', projectId, actionId}`                                                         |
| Đồ thị sai: chu trình                                                                   | 422  | `VALIDATION_FAILED` | `{errorCode:'WORKSPACE_GRAPH_INVALID', reason:'cycle', cycle:[memberId…]}` (id đầu lặp lại ở cuối — chuỗi vòng)          |
| Đồ thị sai: tự phụ thuộc                                                                | 422  | `VALIDATION_FAILED` | `{errorCode:'WORKSPACE_GRAPH_INVALID', reason:'self_dependency', memberId}`                                              |
| Đồ thị sai: cạnh trỏ member ngoài workspace (member lạ)                                 | 422  | `VALIDATION_FAILED` | `{errorCode:'WORKSPACE_GRAPH_INVALID', reason:'unknown_member', memberId}`                                               |
| Đồ thị sai: member / cạnh khai báo hai lần                                              | 422  | `VALIDATION_FAILED` | `{errorCode:'WORKSPACE_GRAPH_INVALID', reason:'duplicate_member'\|'duplicate_dependency', memberId, dependsOnMemberId?}` |
| Đang có run start/stop (start khi đang chạy, stop lặp, xóa khi đang chạy)               | 409  | `CONFLICT`          | `{errorCode:'WORKSPACE_BUSY', runId, operation:'start'\|'stop'}`                                                         |
| Có member chưa chạy được (chưa chọn action / action đã xóa) và không `skipUnconfigured` | 409  | `CONFLICT`          | `{errorCode:'WORKSPACE_NOT_READY', issues:[{memberId,projectId,code:'no_action'\|'action_not_found'}]}`; chưa start gì   |
| Backend đang tắt                                                                        | 503  | `INTERNAL_ERROR`    | `{errorCode:'SHUTTING_DOWN'}`                                                                                            |

Message lỗi chỉ nêu id/tên; không bao giờ chứa giá trị env override.

## Workflows

Workflow là DAG các node **cục bộ**: `action` (action đã lưu của project, chạy qua execution thật — có lịch sử/log) hoặc `script` (`executable` + `args`, không shell, `workingDirectory` trong project, môi trường allowlist). `${nodes.<id>.output|exitCode|status}` được thay thế **từng đối số / từng giá trị env** (không bao giờ qua shell). Điều kiện: `success` (mặc định) / `failure` / `always` / `{expression}` (so sánh literal, không đánh giá như code).

| Method | Path                                         | Body / query                                                                       | → `data`                                                                                                                                                                  |
| ------ | -------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/workflows`                                 | `WorkflowListQuerySchema` `?templates=true\|false&projectId`                       | `WorkflowDto[]`                                                                                                                                                           |
| POST   | `/workflows`                                 | `CreateWorkflowSchema` `{name, description?, projectId?, isTemplate?, definition}` | 201 `WorkflowDto`. `definition` được validate bằng validator lõi (cùng luật với `/workflows/validate`)                                                                    |
| POST   | `/workflows/validate`                        | `{definition}`                                                                     | `{valid, issues:[{path,message}]}` — luôn **200** khi body đúng hình dạng; không lưu gì; dùng để kiểm tra khi soạn                                                        |
| GET    | `/workflows/:id`                             | —                                                                                  | `WorkflowDto`                                                                                                                                                             |
| PATCH  | `/workflows/:id`                             | `UpdateWorkflowSchema` (≥ 1 trường; `definition` validate lại)                     | `WorkflowDto`                                                                                                                                                             |
| DELETE | `/workflows/:id`                             | —                                                                                  | 204. Run (đang chạy hoặc đã xong) **được giữ**                                                                                                                            |
| POST   | `/workflows/:id/run`                         | body rỗng / `{}`                                                                   | **202** `WorkflowRunDto` (`state:'queued'`); progress qua realtime                                                                                                        |
| GET    | `/workflow-runs`                             | `WorkflowRunListQuerySchema` `?workflowId&state&limit(1–200,50)&offset`            | `{data: WorkflowRunDto[], nextCursor}` (mới nhất trước)                                                                                                                   |
| GET    | `/workflow-runs/:runId`                      | —                                                                                  | `WorkflowRunDetailDto` = `WorkflowRunDto` + `definition` (snapshot đã chạy) + `nodes: WorkflowNodeRunDto[]`                                                               |
| POST   | `/workflow-runs/:runId/cancel`               | —                                                                                  | 200 `WorkflowRunDetailDto` sau khi mọi thứ đã dừng (cả cây tiến trình; node chưa chạy → `skipped` "run cancelled"). Run đã kết thúc: 200, không đổi gì (idempotent)       |
| GET    | `/workflow-runs/:runId/nodes/:nodeId/output` | —                                                                                  | `WorkflowNodeOutputDto` `{runId,nodeId,executionId,state,exitCode,output}` (stdout đoạn cuối ≤ 64 KiB; log đầy đủ của action node: `GET /executions/:executionId/output`) |

### Ánh xạ lỗi Workflows

| Tình huống                                                                                                                                     | HTTP | `error.code`        | `details`                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ------------------- | --------------------------------------------------------------------------------------------------- |
| Body/query/params sai hình dạng                                                                                                                | 400  | `VALIDATION_FAILED` | `{issues}` (chuẩn của `parseRequest`)                                                               |
| Workflow không tồn tại                                                                                                                         | 404  | `NOT_FOUND`         | `{errorCode:'WORKFLOW_NOT_FOUND'}`                                                                  |
| Run không tồn tại                                                                                                                              | 404  | `NOT_FOUND`         | `{errorCode:'WORKFLOW_RUN_NOT_FOUND'}`                                                              |
| Node không có trong run                                                                                                                        | 404  | `NOT_FOUND`         | `{errorCode:'WORKFLOW_NODE_NOT_FOUND'}`                                                             |
| Trùng tên workflow                                                                                                                             | 409  | `CONFLICT`          | `{errorCode:'WORKFLOW_NAME_CONFLICT'}`                                                              |
| Định nghĩa sai: chu trình, tham chiếu node lạ, node thiếu action/script, **target từ xa**, env nạp code (`LD_PRELOAD`…), project không tồn tại | 422  | `VALIDATION_FAILED` | `{errorCode:'WORKFLOW_INVALID', issues:[{path,message}]}` (`path` kiểu `nodes[1].host`, `edges[0]`) |

`POST /workflows/validate` không dùng 422: nó trả `{valid:false, issues}` với 200 để UI hiển thị từng lỗi tại chỗ.

## Realtime (`/ws`, envelope `{v,seq,ts,topic,type,data}`)

`seq` tăng riêng theo topic; `resume {topic, afterSeq}` hoạt động như các topic khác. Topic hợp lệ mới: `workspaces`, `workflows`, `workspace:<id>`, `workflow-run:<runId>` (`workflow:<id>` cũ vẫn được chấp nhận).

| Topic               | `type`                | `data`                                                                                                                                                                                       |
| ------------------- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workspace:<id>`    | `workspace.run`       | `{run: WorkspaceRunDto}` — **snapshot đầy đủ** của run (mọi member) tại mỗi thay đổi (tạo run, mỗi member đổi trạng thái, kết thúc). Client thay thế run theo `run.id`, không cần ghép delta |
| `workspaces`        | `workspaces.changed`  | `WorkspacesChangedEventData` `{id, change:'created'\|'updated'\|'deleted'\|'graph'\|'run', runId?, operation?, status?}` — client refetch danh sách / detail / status                        |
| `workflow-run:<id>` | `workflow.run.state`  | `WorkflowRunStateEventData` `{run: WorkflowRunDto}` (queued → running → kết thúc)                                                                                                            |
| `workflow-run:<id>` | `workflow.node.state` | `WorkflowNodeStateEventData` `{runId, node: WorkflowNodeRunDto}` (mỗi lần node đổi trạng thái/attempt)                                                                                       |
| `workflows`         | `workflows.changed`   | `WorkflowsChangedEventData` `{id, runId?, state?}` — `id` là workflowId; có `runId`/`state` khi do run đổi; thiếu khi do CRUD                                                                |

Sau `server.hello` với `bootId` mới (backend restart), client refetch `GET /workspaces/:id/status` (run workspace đã mất; status vẫn đúng).

## Bảo mật

- Không có giá trị env override nào trong response/event/message lỗi của workspace; chỉ tên khóa.
- `definition` của workflow (kể cả `env` của node) được lưu và trả nguyên văn: không đặt secret vào đó — dùng profile môi trường (`docs/16`) cho action. Output node là dữ liệu do tiến trình in ra, portal không biên tập lại.
- Script chạy trực tiếp (không shell), môi trường chỉ gồm allowlist + `env` khai báo; `LD_PRELOAD`, `NODE_OPTIONS`… bị từ chối. Cancel dừng cả cây tiến trình.
- Mọi route yêu cầu phiên cục bộ như các route khác; không có đường dẫn nào do client cung cấp (ngoài `workingDirectory` tương đối đã bị kẹp trong project).
