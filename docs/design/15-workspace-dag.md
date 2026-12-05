# 15 — Workspace DAG: đồ thị phụ thuộc có canvas, trạng thái realtime, retry và thao tác trên node (WP FB-D, feedback vòng 3, mục Workspace)

Trạng thái: **đề xuất, chờ duyệt** (2026-12-05). Nhánh `feat/portal-feedback-r3`. Chưa có code sản phẩm.
Phạm vi: `/workspaces/:id` (chi tiết Workspace), contract/storage/module/server của Workspaces (`docs/17`). **Không** đổi engine Workflow (`packages/core/src/workflows`), **không** đụng nhánh `feat/portal-us1-us7`.

Feedback gốc: mở rộng "Đồ thị phụ thuộc" để (1) phụ thuộc qua đồ thị DAG giữa các project; (2) vẽ và cấu hình DAG qua canvas; (3) mỗi element hiển thị status realtime; (4) cơ chế retry khi lỗi; (5) xem detail mỗi element và thực hiện custom action lên element; (6) tự đề xuất thêm tính năng liên quan.

---

## 0. Tóm tắt (đọc mục này trước)

| Chủ đề                          | Quyết định đề xuất                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ranh giới Workspace vs Workflow | **Giữ hai tính năng, mỗi cái một việc.** Workspace = _topology bền vững của các project/service_ (bật/tắt cả cụm theo thứ tự, trạng thái sống, sống qua restart). Workflow = _pipeline hữu hạn_ (script, truyền output, biểu thức điều kiện). DAG mới nằm ở **Workspace** (mở rộng cái đang có, không tạo bản thứ ba). Điểm chung được dùng chung một lần: từ vựng điều kiện cạnh + chính sách retry (contract), canvas (component), thuật toán đồ thị. Workflow có thể được **nhúng làm một node** của Workspace ở bước sau (FB-D8) thay vì Workspace tự thêm script/biểu thức. Chi tiết mục 1.3. |
| Mô hình                         | Node = **member** hiện có (project + action) cộng thuộc tính: `label`, `timeoutMs`, `retry{maxAttempts,backoff,retryOn}`, `onError(fail\|continue)`, `enabled`, `position`. Cạnh = `depends-on` + **điều kiện** `on_ready` (mặc định = hành vi hiện tại) / `on_success` / `on_complete` / `on_failure`. Cài đặt workspace: `maxConcurrency`, `failurePolicy`. Mục 2.                                                                                                                                                                                                                               |
| Dữ liệu cũ                      | Migration **chỉ thêm** (cột có mặc định + bảng mới), **không viết lại hàng nào**; mặc định tái hiện đúng hành vi cũ; test "tương đương hành vi cũ" bắt buộc; rollback bằng script `down` thủ công + bản sao DB trước migration. Mục 2.7.                                                                                                                                                                                                                                                                                                                                                           |
| Thực thi                        | Scheduler thuần trong `@dwp/core` (tầng topo, giới hạn song song theo _pha khởi động_, retry/backoff, timeout, fail-fast, continue-on-error, run theo phạm vi node), thay `driveStart` poll 20 ms/member hiện tại bằng điều khiển theo sự kiện. **Run được lưu DB** (hiện chỉ nằm trong bộ nhớ, mất khi restart) để xem detail, "retry từ node lỗi", so sánh, timeline. Mục 2.5–2.6.                                                                                                                                                                                                               |
| Realtime                        | Giữ WS `/ws` hiện có (không thêm SSE). Thêm sự kiện **delta theo node** `workspace.node.state` + `workspace.run.state` + `workspace.member.live`; giữ `workspace.run` (snapshot, gộp ≤4 Hz) để tương thích và để sửa lệch. Mục 3.                                                                                                                                                                                                                                                                                                                                                                  |
| Canvas                          | **Khuyến nghị `@xyflow/react` (React Flow, MIT) nạp lazy ở một chunk riêng + layout tự viết (phân tầng theo `layers` có sẵn)**; dagre chỉ là phương án dự phòng, **không dùng elkjs**. Đây là **dependency mới nên PHẢI hỏi người dùng** (câu Q2). Có phương án B không thêm dependency (SVG tự vẽ, chỉ xem + sửa qua danh sách). Mục 4.                                                                                                                                                                                                                                                           |
| UX                              | Màn `workbench`: Palette · Canvas · Panel chi tiết, hai chế độ **Sửa** / **Chạy**, tab thay thế dạng **Danh sách** là đường truy cập chính cho a11y, bàn phím theo _topology_ (không chỉ kéo tọa độ). Mục 5.                                                                                                                                                                                                                                                                                                                                                                                       |
| Việc làm ngay                   | P0 (đủ feedback): FB-D0…D6 ≈ **27 ngày công**. P1 nên làm ngay vì rẻ nhờ nền đã có: dry-run/plan, import/export JSON, timeline + critical path, thông báo node lỗi, auto-layout, undo/redo, readiness theo cổng TCP (FB-D7/D8). Để sau: lịch chạy, template/nhóm, node workflow, giám sát tự restart. Mục 6–7.                                                                                                                                                                                                                                                                                     |
| Cần người dùng quyết            | 12 câu ở mục 9; **Q2 (thêm `@xyflow/react`) và Q1 (ranh giới) chặn FB-D3** trở đi; FB-D0–D2 không bị chặn.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

---

## 1. Hiện trạng và khoảng cách

### 1.1 "Đồ thị phụ thuộc" của Workspace hôm nay (đọc từ code)

| Khía cạnh          | Hiện tại                                                                                                                                                                                                                                                                                                                                                                                                | Nguồn                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Mô hình            | `workspace_members(project_id, action_id?, role, readiness running\|succeeded, env_override_json, sort_order)` + `workspace_dependencies(member_id → depends_on_member_id)`. Một cạnh **không có thuộc tính**. Ràng buộc `UNIQUE(workspace_id, action_id)`; tối đa 200 member / 2000 cạnh.                                                                                                              | `migrations/0006-workspaces.sql`, `contracts/workspaces.ts`               |
| Kiểm tra           | `validateWorkspaceGraph`: member trùng, cạnh ra ngoài workspace, tự phụ thuộc, cạnh trùng, **chu trình** (DFS, trả `cycle[]`). `topologicalLayers/startOrder/stopOrder/blockedBy/dependenciesOf/dependentsOf`. Cả server (422 `WORKSPACE_GRAPH_INVALID`) lẫn `PUT /graph` atomic.                                                                                                                       | `core/workspaces/dependency-graph.ts`                                     |
| Thực thi           | `WorkspacesService.start`: mỗi member `await` kết quả dependency của nó (chuỗi độc lập không chặn nhau); "sẵn sàng" = execution `running` giữ `settleMs` (300 ms) hoặc `succeeded` (`readiness:'succeeded'`); dependency lỗi → dependents `blocked` (bắc cầu), member độc lập vẫn chạy, **không rollback**. `stop`: thứ tự ngược, dependents trước. Action đang chạy được "nhận" (không start hai lần). | `modules/workspaces/service.ts`                                           |
| Run                | **Chỉ trong bộ nhớ** (50 run, mất khi restart); `/status` suy ra từ execution thật nên đúng sau restart. Một run active/workspace (409 `WORKSPACE_BUSY`).                                                                                                                                                                                                                                               | `service.ts`, `docs/17`                                                   |
| Realtime           | Topic `workspace:<id>` gửi **snapshot đầy đủ** của run ở mỗi lần đổi trạng thái; `workspaces.changed` cho refetch.                                                                                                                                                                                                                                                                                      | `docs/17`, `useWorkspaceLive.ts`                                          |
| UI                 | `WorkspaceGraphPanel` = **văn bản theo tầng** ("Tầng 0: a, b → Tầng 1: c"), không phải đồ họa; sửa phụ thuộc bằng `Select` đa chọn trong `WorkspaceMembersPanel` (khóa khi run active); `WorkspaceRunPanel` bảng trạng thái member; poll REST khi WS rớt.                                                                                                                                               | `screens/workspaces/*`                                                    |
| Retry/timeout      | **Không có** ở mức member. Chỉ có `readyTimeoutMs` toàn run (120 s), `settleMs`. Action có `timeoutMs` và `maxAttempts` riêng (retry **trong cùng execution** qua scheduler của executions).                                                                                                                                                                                                            | `contracts/projects.ts` (`ProjectActionDto`), `executions/service.ts:479` |
| Tác vụ trên member | Không có tác vụ riêng từng member (chỉ start/stop cả workspace).                                                                                                                                                                                                                                                                                                                                        | —                                                                         |

### 1.2 Workflow hôm nay (để không làm trùng)

Workflow **đã là một DAG** đầy đủ: node `action|script`, cạnh `{from,to}`, điều kiện `success|failure|always|{expression}`, `retry{maxAttempts,delayMs}`, `timeoutMs`, `allowFailure`, `parallelGroup`, truyền `${nodes.<id>.output|exitCode|status}`, `WorkflowEngine` thuần (concurrency mặc định 4, hủy cả cây), run **lưu DB** (`workflow_runs`, `workflow_node_runs`, snapshot `definition`), WS `workflow.node.state` theo node. UI hiện là **form danh sách** (`WorkflowEditorScreen`, `WorkflowNodeEditor`) và chi tiết run dạng bảng (`WorkflowRunScreen`); **chưa có canvas** (docs/design/10 chỉ nhắc "Workflows canvas" như một màn workbench tương lai). Node Workflow là bước **kết thúc** (succeeded/failed), không có khái niệm "đang chạy mà đã sẵn sàng".

### 1.3 Ranh giới Workspace vs Workflow (nguyên tắc chống trùng)

|                          | **Workspace** (mở rộng ở WP này)                                                                                       | **Workflow** (không đổi ở WP này)       |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| Là gì                    | Cấu hình _bền vững_ của một cụm project: ai phụ thuộc ai, bật/tắt cả cụm                                               | Quy trình _hữu hạn_ có đầu có cuối      |
| Node                     | **project + action đã lưu** (member); có thể là _service_ (ở lại `running`) hoặc _bước một lần_ (`succeeded`)          | action đã lưu **hoặc script cục bộ**    |
| Vòng đời node            | `pending → … → running (ready) → … → stopped`; sống tiếp sau khi run kết thúc; trạng thái _sống_ suy từ execution thật | luôn kết thúc; trạng thái chỉ thuộc run |
| Thao tác chính           | Start all / Stop all (ngược), chạy một phần, retry, mở log/terminal                                                    | Run, hủy, xem output từng node          |
| Dữ liệu giữa node        | **Không** truyền output, **không** biểu thức, **không** script                                                         | Có (`${nodes.x.output}`, `expression`)  |
| Stop                     | Có (đảo ngược cạnh)                                                                                                    | Không có khái niệm stop theo thứ tự     |
| Nguồn sự thật trạng thái | executions (`/status`) + run                                                                                           | run                                     |

Quy tắc áp dụng: **cái gì cần script/biểu thức/output → Workflow**; **cái gì cần "cụm này đang sống không, bật/tắt đúng thứ tự" → Workspace**. Hai bên dùng chung (không viết hai lần): (a) từ vựng điều kiện cạnh và schema retry/backoff ở `contracts` (`dag-common`), Workflow có thể áp dụng sau mà không đổi dữ liệu cũ; (b) component canvas generic (`design-system/dag-canvas`) để editor Workflow dùng lại ở bước sau; (c) thuật toán đồ thị thuần. Lớp **scheduler mới ở `@dwp/core/workspaces`** phục vụ Workspace; **không** viết lại `WorkflowEngine` (FR-018 đã kiểm chứng, đổi nó là rủi ro không có trong feedback). Cầu nối ở FB-D8: node loại `workflow` (một Workflow chạy như bước một lần, trạng thái ánh xạ từ `WorkflowRunDto`).

### 1.4 Khoảng cách so với feedback

| Feedback                     | Hiện có                                       | Thiếu                                                                                                                 |
| ---------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| DAG giữa các project         | Cạnh trần giữa member trong **một** workspace | Điều kiện cạnh; chính sách khi lỗi; song song có giới hạn; (nếu muốn) phụ thuộc giữa workspace — Q9                   |
| Vẽ/cấu hình qua canvas       | Văn bản theo tầng + Select                    | Toàn bộ canvas, palette, nối cạnh, auto-layout, vị trí lưu bền, kiểm vòng tức thời                                    |
| Status realtime từng element | Run snapshot + poll `/status`                 | Delta theo node, trạng thái `queued/retrying`, đồng hồ, lần thử; hiển thị trên node                                   |
| Retry                        | Không                                         | Retry tự động (backoff), thủ công (node/nhánh/từ node lỗi), lịch sử lần thử                                           |
| Detail + custom action       | Không                                         | Panel chi tiết; Run/Rerun/Skip/Cancel/Retry/Mark success/Open output/Open terminal…; chạy action tùy chọn của project |
| Lịch sử                      | Run mất khi restart                           | Run lưu bền để xem lại/so sánh                                                                                        |

### 1.5 Phát hiện kỹ thuật cần xử lý trong WP này (không phải suy đoán)

1. `awaitReady` **poll mỗi 20 ms cho mỗi member đang chờ** (`DEFAULT_POLL_INTERVAL_MS = 20`): 200 member = ~10.000 `executions.get/s`. → điều khiển theo sự kiện (`handleExecutionEvent` đã có) + poll dự phòng 250 ms.
2. `emit(run)` copy **toàn bộ snapshot** (`snapshot(run)` map mọi member) ở mỗi lần đổi một member → O(N²) trong một run và WS gửi O(N) byte mỗi sự kiện. → delta theo node + snapshot gộp.
3. `status()` gọi `executions.list` **cho từng member** (≥2 truy vấn/member). → một truy vấn theo `actionIds` (thêm tùy chọn vào repository executions) hoặc chỉ mục trong bộ nhớ.
4. `stop` khi có run start: hủy rồi chờ `cancelling.done` (đúng, giữ nguyên hành vi).
5. Run chỉ trong RAM → mọi tính năng "xem lại" cần lưu bền (mục 2.6).

---

## 2. Mô hình dữ liệu và thực thi

### 2.1 Node (`workspace_members` mở rộng)

Giữ `id, projectId, actionId?, role, readiness, envOverrides(write-only), sortOrder`. Thêm (mọi trường tùy chọn, `null/undefined` = hành vi cũ):

| Trường              | Kiểu / giới hạn                          | Ý nghĩa                                                                                                                                                                                                                                                                                                                                                    |
| ------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `label`             | text 1–100, tùy chọn                     | Tên hiển thị thay `projectName · actionName`. Chỉ text; không HTML.                                                                                                                                                                                                                                                                                        |
| `timeoutMs`         | int 1–86.400.000, `null`                 | Thời gian tối đa **từ lúc node bắt đầu một lần thử đến khi sẵn sàng** (policy `running`) hoặc **đến khi kết thúc** (policy `succeeded`). Mặc định `null` = dùng `readyTimeoutMs` của run (120 s như cũ). Hết giờ ⇒ **hủy execution của lần thử** (để lần sau/cạnh không để lại tiến trình mồ côi), lần thử tính là `failed` với `reasonCode: ready_timeout | finish_timeout`. Khác `ProjectActionDto.timeoutMs` (giết tiến trình sau N ms bất kể readiness). |
| `retry`             | `{maxAttempts 1–10, backoff?, retryOn?}` | Xem 2.5.3. `null` = không thêm retry (chỉ còn retry nội bộ của action nếu có).                                                                                                                                                                                                                                                                             |
| `onError`           | `'fail' \| 'continue'` (mặc định `fail`) | `continue` = _continue-on-error_: lỗi vẫn ghi `state:'failed'` (sự thật) nhưng đánh dấu **`tolerated`**: các cạnh coi node là _đã thỏa_, run không bị tính lỗi (xem 2.2, 2.5.5).                                                                                                                                                                           |
| `enabled`           | bool (mặc định `true`)                   | `false` ⇒ node bị bỏ qua khi chạy (`skipped`, `reasonCode: disabled`), vẫn nằm trên đồ thị. Thay cho việc xóa tạm.                                                                                                                                                                                                                                         |
| `position`          | `{x,y}` số, `null`                       | Vị trí canvas. `null` = chưa đặt → auto-layout lúc mở và **chỉ lưu khi người dùng bấm Lưu** (không tự ghi khi chỉ xem).                                                                                                                                                                                                                                    |
| `readiness` (cũ)    | `running \| succeeded`                   | Giữ nguyên: _khi nào node được coi là sẵn sàng_ cho cạnh `on_ready`.                                                                                                                                                                                                                                                                                       |
| `envOverrides` (cũ) | write-only                               | Giữ; **không** đưa vào snapshot run, sự kiện, export JSON (chỉ tên khóa).                                                                                                                                                                                                                                                                                  |

Giới hạn: tối đa **200 node / 2000 cạnh** như cũ (đủ cho "≥200 node" của feedback; hiệu năng ở 5.9). Nhắc lại ràng buộc cũ: cùng `(workspace, action)` chỉ một node; node `actionId = null` được lặp (chỗ giữ chỗ), không chạy được (`no_action`).

### 2.2 Cạnh và điều kiện

Cạnh `memberId → dependsOnMemberId` (đọc: _member phụ thuộc vào dependsOn_) thêm `condition`:

| `condition`                                     | Thỏa khi nguồn…                                                                         | Nguồn thất bại/hủy thì đích                                | Dùng để                    |
| ----------------------------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------- | -------------------------- |
| **`on_ready`** _(mặc định, = hành vi hiện tại)_ | đạt `readiness` của nó (service `running` ổn định `settleMs`; bước một lần `succeeded`) | `blocked` (bắc cầu, `blockedBy[]`)                         | db → api                   |
| `on_success`                                    | **kết thúc** `succeeded` (exit 0), bất kể `readiness`                                   | `blocked`                                                  | migrate (một lần) → seed   |
| `on_complete`                                   | **kết thúc** ở bất kỳ trạng thái cuối nào (thành công, lỗi, timeout, hủy)               | không bao giờ chặn                                         | dọn dẹp, gửi báo cáo       |
| `on_failure`                                    | kết thúc `failed`/`timed_out`                                                           | nếu nguồn không lỗi ⇒ đích `skipped` (`condition_not_met`) | cảnh báo/rollback thủ công |

Quy tắc ghép nhiều cạnh vào một đích: **AND** (mọi cạnh vào phải thỏa). Nếu có cạnh _không thể thỏa nữa_ → đích `blocked` (cạnh `on_ready/on_success` mà nguồn lỗi) hoặc `skipped` (`condition_not_met`, cạnh `on_failure` mà nguồn không lỗi; hoặc nguồn `skipped` không phải do lỗi và điều kiện đòi lỗi). Nguồn `skipped` (không có action, `enabled:false`, bỏ qua thủ công) **coi là đã thỏa** với `on_ready/on_success/on_complete` — đúng hành vi hiện tại (`skipped` không chặn); với `on_failure` thì không thỏa. Nguồn `tolerated` (`onError:'continue'` đã lỗi) thỏa mọi điều kiện _trừ_ khi người dùng muốn phân biệt: `on_failure` cũng thỏa (nó thực sự đã lỗi). Có thể thêm `join: all|any` ở bước sau (không trong P0).

Cạnh **mạnh** (`on_ready`, `on_success`) quyết định **thứ tự stop** (dependents dừng trước). Cạnh **xử lý** (`on_complete`, `on_failure`) **không** tham gia thứ tự stop và không kéo node vào stop dây chuyền.

Cảnh báo (không chặn lưu, hiển thị ở "Vấn đề"): `edge_waits_for_exit` — cạnh `on_success/on_complete/on_failure` nối từ node **service** (`readiness:'running'`): cạnh sẽ chờ tiến trình _thoát_, thường không bao giờ xảy ra trong lúc dịch vụ sống (gợi ý đổi `readiness` hoặc điều kiện).

### 2.3 Cài đặt workspace

| Trường           | Giá trị                             | Mặc định / dữ liệu cũ                                                                                                                                                                                                                                                                             |
| ---------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `maxConcurrency` | 1–16 hoặc `null` (= không giới hạn) | Dữ liệu cũ `null` (hành vi hiện tại). Workspace **tạo mới** đề xuất `4` (Q4).                                                                                                                                                                                                                     |
| `failurePolicy`  | `continue` \| `fail_fast`           | `continue` = hiện tại (nhánh độc lập vẫn chạy). `fail_fast`: lỗi _không được dung thứ_ đầu tiên ⇒ mọi node `pending/queued/retrying` thành `skipped` (`fail_fast`), đang `starting` bị hủy; service đã ready **không bị rollback** (giữ nguyên nguyên tắc "không rollback âm thầm" của spec US6). |
| `graphRevision`  | int tăng 1 mỗi lần `PUT /graph`     | Dùng cho khóa lạc quan (`baseRevision`) khi nhiều tab/canvas cùng sửa (2.4).                                                                                                                                                                                                                      |

### 2.4 Kiểm tra đồ thị (cycle, hợp lệ)

Hàm thuần trong `@dwp/core/workspaces` (mở rộng `dependency-graph.ts`), dùng ở **ba nơi** với cùng bộ test vector:

1. **Server** (nguồn sự thật): mọi `PUT /graph`, `POST /dependencies`, `POST /graph/validate`. Lỗi `WORKSPACE_GRAPH_INVALID` giữ nguyên `reason` cũ (`cycle`, `self_dependency`, `unknown_member`, `duplicate_member`, `duplicate_dependency`) và thêm: `invalid_condition`, `too_many_members`, `too_many_dependencies`.
2. **`POST /workspaces/:id/graph/validate`** (không lưu, luôn 200): `{valid, issues[{code,memberId?,dependsOnMemberId?,cycle?}], warnings[{code,…}], layers}`. Canvas gọi debounce ~500 ms khi sửa để hiện lỗi ngữ nghĩa (thiếu action, cảnh báo 2.2…).
3. **Client tức thời** (`dag-model.ts`, không gọi mạng): `wouldCreateCycle(edges, from, to)` = tìm đường `from ⇝ to` bằng DFS/BFS O(V+E) **ngay khi người dùng kéo cạnh** (tô đỏ handle đích, tooltip "Tạo vòng: a → b → a", `aria-live`). Với 200 node/600 cạnh chỉ vài chục µs. Bản client là _bản sao có chủ đích_ (web chỉ phụ thuộc `@dwp/contracts`, không phụ thuộc `@dwp/core`); chống lệch bằng **bộ test vector JSON dùng chung** chạy trên cả hai cài đặt (`packages/core/test/workspaces/graph-vectors.json` ↔ vitest web).

Thứ tự và tầng: `topologicalLayers` (giữ), thêm `criticalPath(graph, weights)` và `plan()` (2.5.6). Khóa lạc quan: `PUT /graph` nhận `baseRevision`; lệch ⇒ **409 `WORKSPACE_GRAPH_STALE`** `{currentRevision}`; canvas báo "Đồ thị đã đổi ở nơi khác" (5.2). `PUT /graph` khi workspace có run active ⇒ **409 `WORKSPACE_BUSY`** (đã ép ở server từ FB-D1; test cũ chạy không sửa).

### 2.5 Thực thi

#### 2.5.1 Thứ tự topo và song song theo tầng/giới hạn

Scheduler **theo sự kiện** (không theo tầng cứng): một node _đủ điều kiện chạy_ ngay khi mọi cạnh vào của nó **thỏa** (không chờ cả tầng trước). Tầng (`layers`) dùng để hiển thị và để tie-break. Hàng đợi sẵn sàng sắp theo `(độ sâu tầng, sortOrder)`; có thể ưu tiên theo critical path ở P1.

**Giới hạn song song `maxConcurrency`** đếm số node đang ở **pha khởi động**: từ `starting` đến khi `ready|failed` (service) hoặc đến khi **kết thúc** (bước một lần). Service đã `running` _giải phóng slot_ — nếu không, `maxConcurrency=4` với 5 service sẽ treo vĩnh viễn. Node chờ slot ở trạng thái mới **`queued`** (tách khỏi `pending` = còn chờ phụ thuộc, để UI nói đúng lý do chờ).

#### 2.5.2 Máy trạng thái node (start run)

```
pending ──(cạnh vào thỏa)──▶ queued ──(có slot)──▶ starting ──▶ running ─┬─(ready)─▶ [running ổn định | succeeded]
   │                                                  │                   └─(lỗi/timeout)─▶ failed ─┬─(còn lượt)─▶ retrying ─(hết backoff)─▶ starting
   ├─(cạnh không thể thỏa)──▶ blocked | skipped       └─(hủy)──▶ stopped                           └─(hết lượt)──▶ failed (cuối)
```

Hợp đồng thêm hai giá trị vào `WorkspaceMemberStateSchema`: **`queued`**, **`retrying`**. Stop run dùng `pending → stopping → stopped|failed | skipped` như cũ. Client cũ gặp giá trị lạ phải rơi về nhãn trung tính (StateBadge xử lý `default`); web và server phát hành cùng nhau nên không cần cờ phiên bản.

#### 2.5.3 Retry và backoff

```ts
RetryPolicy = {
  maxAttempts: 1..10,                       // tổng số lần thử, kể cả lần đầu
  backoff?: { kind: 'fixed' | 'exponential',
              delayMs: 0..3_600_000,        // chờ trước lần thử #2
              factor?: 1..10 (mặc định 2),  // chỉ exponential
              maxDelayMs?: ..3_600_000,
              jitter?: 0..0.5 },            // ±tỉ lệ ngẫu nhiên
  retryOn?: ('failed' | 'timed_out')[]      // mặc định cả hai; 'cancelled' KHÔNG BAO GIỜ được retry
}
delay(n) = min(maxDelayMs, delayMs * factor^(n-2)) * (1 ± jitter)   // n ≥ 2
```

- Mỗi lần thử là **một execution mới** (log/lịch sử riêng) gắn `attempt`; lần trước phải ở trạng thái cuối (hủy nếu cần) trước khi chạy lần sau.
- Hủy node/run trong lúc `retrying` ⇒ dừng đồng hồ, node `stopped`/`skipped` (`start_cancelled`), không chạy lần nữa.
- **Tương tác với `ProjectActionDto.maxAttempts`**: action _đã_ tự retry **trong một execution**. Nếu cả hai > 1 thì tổng lần thử thực = `node.maxAttempts × action.maxAttempts`. UI hiển thị tích số và cảnh báo `retry_multiplies_action_attempts` (Q8: cùng tồn tại + cảnh báo, hay retry của node ghi đè).
- Service **sập sau khi đã ready** không được scheduler retry (đó là _giám sát/tự restart_, ngoài phạm vi, mục 6 P3); trạng thái sống vẫn đúng nhờ `workspace.member.live`.
- Hết lượt ⇒ `failed` cuối, `reasonCode: retries_exhausted{attempts}`.

#### 2.5.4 Timeout

Theo bảng 2.1. Thứ tự ưu tiên: `node.timeoutMs` > `StartWorkspaceRequest.readyTimeoutMs` > 120 s. Đồng hồ chạy lại mỗi lần thử.

#### 2.5.5 Lỗi, fail-fast, continue-on-error, run theo phạm vi

- Trạng thái cuối của run: `completed` (mọi node tốt/skipped/**tolerated**; thêm `warnings` = số lỗi được dung thứ), `partial`, `failed`, `cancelled` (như cũ; định nghĩa `bad = failed ∧ ¬tolerated + blocked`).
- **Run theo phạm vi** (`scope`): `start` nhận `{scope?: {memberIds[], withDependencies?, withDependents?}}`. Node ngoài phạm vi **không đụng tới** (giữ trạng thái sống); cạnh vào từ node ngoài phạm vi được đánh giá theo **trạng thái sống** của nguồn (service đang `running` ⇒ thỏa `on_ready`). Đây là nền cho "Run node này", "Run kèm dependencies", "Retry nhánh".
- **Run tiếp tục** (`resumeOf: runId`, dùng cho "retry từ node lỗi"): run mới khởi tạo trạng thái **mang theo** từ run trước: node `succeeded` giữ nguyên; node service `running` được **kiểm lại bằng execution sống** (còn chạy ⇒ nhận; không còn ⇒ `pending` để chạy lại); node `failed|blocked|skipped(do lỗi)|stopped` ⇒ `pending`. Chế độ `mode`: `failed` (chỉ node lỗi + để scheduler tự chạy hậu duệ bị chặn), `branch` (node chọn + mọi hậu duệ chưa thành công), `all` (run mới đầy đủ).
- **Thao tác thủ công trong run đang chạy** (2.5.7): Skip, Mark success, Cancel node, Retry now.

#### 2.5.6 Dry-run / plan (thuần, không chạy gì)

`plan(graph, settings, scope, history)` → `{steps[{memberId, layer, waveEstimate, estimatedMs?, skipReason?}], waves, skipped[], warnings[], criticalPath[]}`. `estimatedMs` = trung vị `durationMs` của ≤20 execution `succeeded` gần nhất của action (không có ⇒ `null`, không bịa số). Dùng chung với `criticalPath` của timeline (số thật từ run). Endpoint `POST /workspaces/:id/plan` (P1, FB-D7).

#### 2.5.7 Thao tác trên node (động từ ở máy chủ)

Ghi nhận đầy đủ ở 3.3. Ràng buộc an toàn: **chỉ thao tác trên action đã lưu** (không lệnh tự do, không remote — nguyên tắc `docs/17`); `mark_success` và `skip` ghi **sự kiện kiểm toán** (`events`) kèm lý do tùy chọn; không có thao tác nào trả giá trị env override.

### 2.6 Lưu run (migration có bảng mới)

Run chuyển từ RAM sang DB (mẫu `workflow_runs`): giữ **cache RAM cho run đang chạy** (nguồn sự thật khi chạy, ghi DB ở mỗi chuyển trạng thái được gộp ≤ 250 ms và khi kết thúc), đọc lịch sử từ DB.

```sql
CREATE TABLE workspace_runs (
  id TEXT PRIMARY KEY NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  operation TEXT NOT NULL CHECK (operation IN ('start','stop')),
  status TEXT NOT NULL CHECK (status IN ('in_progress','completed','partial','failed','cancelled')),
  scope_json TEXT CHECK (scope_json IS NULL OR json_valid(scope_json)),
  options_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(options_json)),      -- readiness/settle/timeout/concurrency/failurePolicy
  graph_json TEXT NOT NULL CHECK (json_valid(graph_json)),                       -- snapshot: node(policy)+cạnh(condition); KHÔNG có envOverrides
  graph_revision INTEGER NOT NULL DEFAULT 0,
  resume_of TEXT,                                                                 -- run trước (retry tiếp tục), không FK (lịch sử)
  trigger TEXT NOT NULL DEFAULT 'manual',
  error TEXT, started_at INTEGER NOT NULL, finished_at INTEGER
) STRICT;
CREATE TABLE workspace_run_nodes (
  run_id TEXT NOT NULL REFERENCES workspace_runs(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL,                                                        -- không FK: member có thể bị xóa sau đó
  state TEXT NOT NULL, attempt INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL DEFAULT 1,
  execution_id TEXT, blocked_by_json TEXT NOT NULL DEFAULT '[]',
  reason TEXT, reason_code TEXT, reason_params_json TEXT,
  tolerated INTEGER NOT NULL DEFAULT 0, overridden INTEGER NOT NULL DEFAULT 0,    -- overridden = mark_success/skip thủ công
  next_retry_at INTEGER, started_at INTEGER, ended_at INTEGER, updated_at INTEGER NOT NULL,
  PRIMARY KEY (run_id, member_id)
) STRICT;
CREATE TABLE workspace_run_attempts (
  run_id TEXT NOT NULL REFERENCES workspace_runs(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL, attempt INTEGER NOT NULL,
  execution_id TEXT, state TEXT NOT NULL, exit_code INTEGER, reason_code TEXT,
  started_at INTEGER, ended_at INTEGER,
  PRIMARY KEY (run_id, member_id, attempt)
) STRICT;
CREATE INDEX workspace_runs_ws ON workspace_runs(workspace_id, started_at DESC);
```

- **Không FK** tới `workspace_members`/`executions`/`actions` (như workflows: lịch sử phải sống khi member/execution bị xóa); xóa workspace **xóa luôn run** (đồng bộ `docs/17`: "chỉ xóa bản ghi workspace", execution thật vẫn còn).
- **Retention**: giữ ≤ 100 run/workspace và ≤ 90 ngày (tham số cấu hình, mặc định này; Q6), dọn khi một run kết thúc.
- **Khởi động lại backend**: `recoverOnStartup()` đóng run `in_progress` thành `failed` (`INTERRUPTED`, như `failInterruptedRuns` của workflows); node đang `starting/running/retrying` ghi `reasonCode: interrupted`. Trạng thái sống vẫn lấy từ `/status`.
- Hiệu năng ghi: 200 node × vài chuyển trạng thái = vài trăm UPDATE/run; gom giao dịch theo nhịp 250 ms.

### 2.7 Migration dữ liệu cũ (an toàn, có rollback)

Tên file `packages/storage/src/migrations/00NN-workspace-dag.sql` (**`NN` = số trống kế tiếp khi gộp**; hiện `0012`, FB-C5 cũng sẽ cần một số — đánh số khi merge, như R9 của doc 14).

**Chỉ thêm, không viết lại hàng nào** (expand-only):

```sql
ALTER TABLE workspace_dependencies ADD COLUMN condition TEXT NOT NULL DEFAULT 'on_ready'
  CHECK (condition IN ('on_ready','on_success','on_complete','on_failure'));
ALTER TABLE workspace_members ADD COLUMN label TEXT;
ALTER TABLE workspace_members ADD COLUMN timeout_ms INTEGER;
ALTER TABLE workspace_members ADD COLUMN retry_json TEXT CHECK (retry_json IS NULL OR json_valid(retry_json));
ALTER TABLE workspace_members ADD COLUMN on_error TEXT NOT NULL DEFAULT 'fail' CHECK (on_error IN ('fail','continue'));
ALTER TABLE workspace_members ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1));
ALTER TABLE workspace_members ADD COLUMN pos_x REAL;
ALTER TABLE workspace_members ADD COLUMN pos_y REAL;
ALTER TABLE workspaces ADD COLUMN max_concurrency INTEGER;                       -- NULL = không giới hạn (cũ)
ALTER TABLE workspaces ADD COLUMN failure_policy TEXT NOT NULL DEFAULT 'continue' CHECK (failure_policy IN ('continue','fail_fast'));
ALTER TABLE workspaces ADD COLUMN graph_revision INTEGER NOT NULL DEFAULT 0;
-- + 3 bảng run ở 2.6
```

Nhờ mặc định, **mọi workspace cũ chạy y hệt**: cạnh `on_ready`, không retry/timeout riêng, `onError=fail`, `enabled=1`, song song không giới hạn, `continue`.

An toàn:

1. **Cổng tương đương hành vi cũ (bắt buộc, FB-D2)**: chạy **nguyên văn** bộ test hiện có `packages/modules/test/workspaces/service.test.ts` + `workspaces-workflows(-real).spec` trên scheduler mới (mặc định) — phải xanh không sửa test. Thêm test golden: cùng đồ thị/kịch bản lỗi ⇒ cùng chuỗi trạng thái và cùng `blockedBy`.
2. **Test migration trên DB cũ**: tạo DB tới `0011` có dữ liệu workspace mẫu → áp migration → đọc lại bằng repository mới → so sánh (`packages/storage/test/migrations.test.ts` mở rộng).
3. **Bản sao trước migration**: **không làm** (người dùng chọn không ở Q11). Rollback thủ công (mục 4) và việc người dùng tự sao file DB là biện pháp an toàn.
4. **Rollback**: SQLite ≥3.35 có `DROP COLUMN`. `packages/storage/src/migrations/rollback/00NN-down.sql` (thư mục con **không** bị `loadMigrations` nạp vì chỉ đọc file ở gốc): `DROP TABLE` ba bảng run, `DROP COLUMN` các cột trên, `DELETE FROM schema_migrations WHERE name='00NN-workspace-dag.sql'`. Chạy tay + test tự động áp up→down→up trên DB tạm. Cảnh báo ghi trong doc: rollback **mất** cấu hình DAG mới (điều kiện cạnh, vị trí, retry…) và lịch sử run mới; hành vi cũ khôi phục nguyên vẹn.
5. **Binary cũ trên DB đã migrate** vẫn chạy (đọc `SELECT *` bỏ qua cột lạ, `INSERT` dùng mặc định); lưu ý binary cũ `replaceGraph` sẽ ghi lại cạnh với `on_ready` ⇒ mất điều kiện đã cấu hình (chấp nhận, đã ghi cảnh báo).
6. **Cờ tính năng** `DWP_WORKSPACE_DAG` (mặc định bật sau khi gate xanh): tắt ⇒ UI về bố cục cũ (danh sách + văn bản theo tầng); server vẫn chấp nhận trường mới (mặc định) nên bật/tắt không làm hỏng dữ liệu.

### 2.8 Backup / export

`packages/storage/src/repositories/backups.ts` khai báo **danh sách cột** từng bảng và `modules/backup/snapshot.ts` kiểm tra tham chiếu workspace: phải (a) thêm cột/bảng mới (cột mới _tùy chọn khi import_ ⇒ snapshot cũ nhập được, lấy mặc định), (b) **loại `workspace_runs*` khỏi snapshot cấu hình** (lịch sử không xuất, giống execution), (c) kiểm tra cơ chế phiên bản snapshot khi làm FB-D1 (export mới → binary cũ phải bị từ chối rõ ràng hoặc bỏ qua cột lạ — cần xác nhận bằng test, chưa khẳng định ở đây). Export/import **theo từng workspace** dạng JSON dễ đọc ở P1 (mục 6).

---

## 3. API, contract và realtime

Mọi thay đổi **cộng thêm, tương thích ngược**: trường mới tùy chọn; endpoint cũ giữ nguyên hình dạng (`GET /runs` vẫn trả mảng, mới nhất trước, mặc định 50). Kiểu mới ở `packages/contracts/src/workspace-dag.ts` (zod + type, re-export), cập nhật `workspaces.ts`; mã lỗi mới vào `WorkspaceErrorCodeSchema` + `WORKSPACE_ERROR_API_CODE`; cập nhật `docs/17` và bảng Workspaces ở `docs/04`.

### 3.1 Schema (rút gọn)

```ts
// dag-common (dùng chung, Workflow có thể áp dụng sau)
DagEdgeConditionSchema = z.enum(['on_ready','on_success','on_complete','on_failure'])
RetryPolicySchema      = z.strictObject({ maxAttempts: int 1..10, backoff?: BackoffSchema, retryOn?: z.array(z.enum(['failed','timed_out'])).min(1) })

// node + cạnh trong PUT /graph (thêm vào các trường hiện có)
members[]:      { id?, projectId, actionId?, role?, readiness?, envOverrides?,
                  label?: string|null, timeoutMs?: int|null, retry?: RetryPolicy|null,
                  onError?: 'fail'|'continue', enabled?: boolean, position?: {x,y}|null }
dependencies[]: { memberId, dependsOnMemberId, condition?: DagEdgeCondition /* mặc định on_ready */ }
settings?:      { maxConcurrency?: int 1..16|null, failurePolicy?: 'continue'|'fail_fast' }
baseRevision?:  int
```

Đã làm (D1): `WorkspaceDto` mang phẳng `maxConcurrency`, `failurePolicy`, `graphRevision` (không có `settings`/`revision` riêng trên detail); `WorkspaceMemberDto` thêm các trường node; `WorkspaceDependencyDto` thêm `condition`; `WorkspaceGraphDto` thêm `revision`, `criticalPath?`.

### 3.2 Endpoint

| Method     | Path                                                          | Mô tả                                                                                                                                                                            | Mới/đổi  |
| ---------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| PUT        | `/workspaces/:id/graph`                                       | Thêm trường node/cạnh/`settings`/`baseRevision`; trả `WorkspaceDetailDto` (+`revision`). 409 `WORKSPACE_GRAPH_STALE`, 409 `WORKSPACE_BUSY` khi có run active                     | đổi      |
| POST       | `/workspaces/:id/graph/validate`                              | `{members,dependencies,settings?}` → 200 `{valid,issues,warnings,layers}`; không lưu                                                                                             | mới      |
| PATCH      | `/workspaces/:id/members/:memberId`                           | nhận thêm trường node                                                                                                                                                            | đổi      |
| POST/PATCH | `/workspaces/:id/dependencies[/:memberId/:dependsOnMemberId]` | `condition`; PATCH đổi điều kiện                                                                                                                                                 | đổi/mới  |
| POST       | `/workspaces/:id/start`                                       | thêm `{scope?, maxConcurrency?, failurePolicy?}` (đè cài đặt cho run này) → 202                                                                                                  | đổi      |
| POST       | `/workspaces/:id/stop`                                        | thêm `{scope?}` → 202                                                                                                                                                            | đổi      |
| POST       | `/workspaces/:id/plan`                                        | dry-run (2.5.6) `{operation, scope?}` → 200 `WorkspacePlanDto`                                                                                                                   | mới (P1) |
| GET        | `/workspaces/:id/runs`                                        | thêm `?limit(≤200)&before=<startedAt>&status` (mặc định 50, vẫn mảng)                                                                                                            | đổi      |
| GET        | `/workspaces/:id/runs/:runId`                                 | từ DB nếu không còn trong RAM; thêm `scope, summary, graph (snapshot), resumeOf`                                                                                                 | đổi      |
| GET        | `/workspaces/:id/runs/:runId/nodes/:memberId`                 | chi tiết node: `attempts[]`, `execution` tóm tắt, `adHoc[]`                                                                                                                      | mới      |
| POST       | `/workspaces/:id/runs/:runId/cancel`                          | `{stopStarted?: boolean}` mặc định `false` (chỉ hủy phần chưa chạy; service đã chạy giữ) → 200 sau khi dừng; run đã xong: 200, không đổi (idempotent)                            | mới      |
| POST       | `/workspaces/:id/runs/:runId/retry`                           | `{mode:'failed'\|'branch'\|'all', memberIds?}` → 202 run mới (`resumeOf`)                                                                                                        | mới      |
| POST       | `/workspaces/:id/runs/:runId/nodes/:memberId/actions`         | `{action:'retry'\|'retry_now'\|'skip'\|'cancel'\|'mark_success', reason?}` → 200 `WorkspaceRunMemberDto`                                                                         | mới      |
| POST       | `/workspaces/:id/members/:memberId/run`                       | chạy một node ngoài run: `{withDependencies?, withDependents?, actionId?}`; `actionId` = **action khác của cùng project** chạy ad-hoc (không thuộc run, ghi vào `adHoc[]`) → 202 | mới      |
| POST       | `/workspaces/:id/members/:memberId/stop`                      | `{cascade?: boolean = true}` (dừng cả dependents trước) → 202                                                                                                                    | mới      |
| GET/POST   | `/workspaces/:id/export`, `/workspaces/import`                | JSON cấu hình đồ thị theo từng workspace (P1)                                                                                                                                    | mới (P1) |

Giới hạn tần suất cho nhóm `actions` dùng chung token bucket của route ghi hiện có. "Open terminal" **không cần endpoint mới**: web gọi `POST /terminals {projectId}` (đã có) rồi điều hướng `/terminals`.

### 3.3 Ma trận thao tác theo trạng thái (nguồn sự thật cho server và menu UI)

`✓` = cho phép, `·` = không; xác nhận: **C** = hộp thoại xác nhận (liệt kê node bị ảnh hưởng), **R** = hỏi lý do tùy chọn.

| Hành động                                              | idle/stopped*      | pending | queued | starting | running | retrying    | succeeded    | failed | blocked      | skipped |
| ------------------------------------------------------ | ------------------ | ------- | ------ | -------- | ------- | ----------- | ------------ | ------ | ------------ | ------- |
| Run (node này)                                         | ✓                  | ·       | ·      | ·        | ·       | ·           | ✓ (chạy lại) | ✓      | · (cần deps) | ✓       |
| Run + dependencies / + dependents                      | ✓                  | ·       | ·      | ·        | ·       | ·           | ✓            | ✓      | ✓            | ✓       |
| Stop (cascade dependents, **C**)                       | ·                  | ·       | ✓      | ✓        | ✓       | ✓ (hủy chờ) | ✓*           | ·      | ·            | ·       |
| Retry now (bỏ qua backoff)                             | ·                  | ·       | ·      | ·        | ·       | ✓           | ·            | ✓      | ·            | ·       |
| Retry branch                                           | ·                  | ·       | ·      | ·        | ·       | ·           | ·            | ✓      | ✓            | ✓       |
| Skip (**C** nếu có dependents)                         | ·                  | ✓       | ✓      | ·        | ·       | ✓           | ·            | ✓      | ✓            | ·       |
| Mark success (**C+R**)                                 | ·                  | ·       | ·      | ·        | ·       | ✓           | ·            | ✓      | ·            | ·       |
| Open output / execution                                | ✓ nếu có execution |         |        | ✓        | ✓       | ✓           | ✓            | ✓      |              |         |
| Open terminal (thư mục project), Open project, Copy id | luôn               |         |        |          |         |             |              |        |              |         |
| Run action khác ▸ (ad-hoc)                             | ✓                  |         |        |          | ✓       |             | ✓            | ✓      |              |         |
| Sửa/Disable/Xóa (chỉ **Sửa**, khi không có run active) | ✓                  |         |        |          |         |             |              |        |              |         |

`*` "Stop" ở `succeeded` áp dụng cho service còn `running` ngoài run. Thao tác không hợp lệ ở trạng thái hiện tại ⇒ 409 `WORKSPACE_NODE_ACTION_INVALID` `{state, allowed[]}`; menu UI **ẩn** (không chỉ mờ) mục không áp dụng, **disable kèm lý do** mục áp dụng nhưng tạm khóa (ví dụ "Đang có run khác").

### 3.4 Mã lỗi và mã lý do mới

- `WORKSPACE_GRAPH_STALE` (409, `{currentRevision}`), `WORKSPACE_NODE_ACTION_INVALID` (409). `WORKSPACE_GRAPH_INVALID.reason` thêm các giá trị ở 2.4.
- `reasonCode` mới (kèm `ws.reason.*` vi/en): `condition_not_met`, `fail_fast`, `disabled`, `manually_skipped`, `marked_success{by:'user'}`, `retries_exhausted{attempts}`, `retry_scheduled{attempt,delayMs}`, `interrupted`, `slot_wait`.

### 3.5 Realtime (WS `/ws`; không thêm SSE)

Lý do giữ WS: hub, `seq` theo topic, `resume {topic,afterSeq}`, `snapshotRequired`, ring 500 sự kiện/topic và client `useRealtimeTopic` **đã có**; hai kênh song song chỉ tăng bề mặt lỗi. Bổ sung (topic `workspace:<id>`):

| `type`                       | `data`                                                                              | Khi nào                                                            | Ghi chú                                                                                                |
| ---------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| `workspace.node.state`       | `{runId, node: WorkspaceRunMemberDto}`                                              | mỗi lần **một** node đổi trạng thái/lần thử/đếm ngược retry        | **Kênh chính** của canvas; ~200–400 B/sự kiện                                                          |
| `workspace.run.state`        | `{run: WorkspaceRunHeaderDto}` (không có members; có `status, summary, finishedAt`) | tạo run, đổi trạng thái run                                        |                                                                                                        |
| `workspace.member.live`      | `{members:[{memberId,state,executionId,lastState}]}`                                | execution của action thuộc workspace đổi trạng thái, **ngoài run** | server giữ chỉ mục `actionId → [workspaceId,memberId]` (làm mới theo `workspaces.changed`), gom 100 ms |
| `workspace.run` _(giữ)_      | `{run: WorkspaceRunDto}`                                                            | **gộp ≤ 4 Hz** + lúc kết thúc                                      | để sửa lệch, client cũ, resync                                                                         |
| `workspaces.changed` _(giữ)_ | thêm `revision` ở `change:'graph'`                                                  | đồ thị lưu                                                         | refetch graph                                                                                          |

Quy tắc client: áp dụng delta nếu `node.updatedAt ≥ updatedAt cục bộ` (idempotent, chịu thứ tự đảo); `snapshotRequired`/`server.hello` với `bootId` mới ⇒ refetch `GET /runs/:id` + `/status`; **mọi** sự kiện gom vào một store và render theo `requestAnimationFrame` (≤ 10 lần/s). Log tail của node đang chọn dùng topic `execution:<executionId>` có sẵn (đăng ký **chỉ khi panel mở**), không có sự kiện log mới ở workspace. Không có giá trị env override trong bất kỳ sự kiện nào.

---

## 4. Canvas editor — đánh giá thư viện

### 4.1 Nhu cầu thật sự

Phần **đắt** của một canvas tương tác là: pan/zoom (chuột, trackpad, cảm ứng/pinch), kéo node, **kéo nối cạnh có kiểm tra hợp lệ**, chọn nhiều/marquee, minimap, cuộn ảo hóa (chỉ dựng phần nhìn thấy), tọa độ ↔ màn hình, focus/ARIA. Phần **rẻ** là bố cục phân tầng: miền bài toán đã có `topologicalLayers`. Hai việc đó nên được giải quyết riêng.

### 4.2 Bảng so sánh

Số liệu tra ngày 2026-12-05 từ registry npm/bundlephobia (xem ghi chú); **mọi số kích thước phải được đo lại bằng `vite build` ở FB-D0** trước khi quyết định cuối.

| Tiêu chí                | `@xyflow/react` (React Flow)                                                                                                                                                                                                                                                                                                                                                                                                                                            | dagre (`@dagrejs/dagre`)                                                               | elkjs                                                                                                                               | Tự viết SVG/Canvas (editor đầy đủ)                        |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Vai trò                 | Canvas tương tác (node, cạnh, handle, pan/zoom, minimap, controls, chọn, kéo, nối)                                                                                                                                                                                                                                                                                                                                                                                      | **Chỉ layout** phân tầng                                                               | **Chỉ layout** (rất mạnh: port, định tuyến cạnh)                                                                                    | Mọi thứ                                                   |
| Phiên bản / license     | 13.0.3 · **MIT**                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 3.1.4 · **MIT** (phụ thuộc `@dagrejs/graphlib`)                                        | 0.12.2 · **EPL-2.0 OR GPL-3.0-or-later**                                                                                            | —                                                         |
| Kích thước              | unpacked 1,32 MB; bundlephobia ≈ **262 KB min / 88 KB gzip** (tính cả phụ thuộc, _chưa tree-shake_); thực tế thấp hơn, cần đo. Phụ thuộc: `zustand` (**đã có** `^5`), `classcat`, `@xyflow/system`, `react-compiler-runtime`. Kèm 1 file CSS (~vài KB). Peer: React ≥18 (dự án dùng 19).                                                                                                                                                                                | unpacked 1,43 MB (gồm nhiều bản dist); **gzip chưa đo** (đo ở D0; dự kiến vài chục KB) | unpacked **8,25 MB**; bản `elk.bundled.js` > 1 MB min (chưa đo); cần Web Worker                                                     | 0 KB dependency; ~1,5–2,5K dòng code + test               |
| So với repo             | `xterm` chunk hiện **82 KB gz**, nạp lazy cho Terminals — React Flow có cùng cỡ và cùng cách nạp lazy                                                                                                                                                                                                                                                                                                                                                                   | nhỏ                                                                                    | **EPL-2.0 là copyleft cấp-file**: dùng nguyên bản như thư viện thì được, nhưng cần rà `license-compliance`; phần GPL-3.0 không dùng | —                                                         |
| A11y (đã kiểm tài liệu) | Node `role="group"` mặc định, `ariaRole`/`domAttributes` (đặt `aria-*`, `tabIndex`), **Tab/Enter/Space/Esc** chọn node & cạnh, **phím mũi tên dời node** (Shift nhanh), `A11yDescriptions` có vùng `aria-live` thông báo dời node, `ariaLabelConfig` để **i18n** nhãn, `disableKeyboardA11y`. **Không có nối cạnh bằng bàn phím**, mỗi node là một tab stop (200 node = 200 lần Tab) ⇒ **phải tự thêm** roving tabindex, điều hướng theo topology, nối bằng phím (5.6). | không áp dụng                                                                          | không áp dụng                                                                                                                       | Tự làm tất cả — tự do tối đa, công sức tối đa             |
| Cảm ứng / mobile        | pan, pinch-zoom, kéo nối bằng cảm ứng (d3-zoom bên trong); tay cầm cần phóng to cho ngón tay                                                                                                                                                                                                                                                                                                                                                                            | —                                                                                      | —                                                                                                                                   | Phải tự làm pointer events + pinch                        |
| Hiệu năng ≥200 node     | `onlyRenderVisibleElements`, node memo; **thường ổn tới vài trăm node** nếu node nhẹ và không tạo lại object mỗi lần cập nhật; cần giữ trạng thái run **ngoài** mảng `nodes` (5.9)                                                                                                                                                                                                                                                                                      | layout O(V+E) cỡ ms–chục ms cho 200 node                                               | chậm hơn, nên chạy worker                                                                                                           | Tùy cách cài; ảo hóa phải tự làm                          |
| Theme / dark            | `colorMode`, CSS biến — khớp token của dự án                                                                                                                                                                                                                                                                                                                                                                                                                            | —                                                                                      | —                                                                                                                                   | Theo token trực tiếp                                      |
| Rủi ro                  | Phụ thuộc bên thứ ba; huy hiệu ghi công mặc định (có tùy chọn ẩn; cần đọc điều khoản hiện hành khi spike — Q3); API thay đổi theo major                                                                                                                                                                                                                                                                                                                                 | Dự án gốc kém hoạt động, fork `@dagrejs` còn bảo trì; không định tuyến cạnh            | License + kích thước                                                                                                                | **Thời gian + lỗi a11y/cảm ứng**; chi phí bảo trì dài hạn |

Các lựa chọn khác đã loại: **Cytoscape.js** (thiên phân tích đồ thị, node là canvas không phải DOM ⇒ a11y và node giàu nội dung yếu), **JointJS/Rete** (nặng, license/phạm vi quá rộng), `reaflow` (kéo ELK), nhóm `@antv/g6` (nặng, canvas). Precedent "tự vẽ SVG, không thêm thư viện" ở T079 (đồ thị commit) là **chỉ đọc**; editor có kéo-nối là lớp độ phức tạp khác.

### 4.3 Khuyến nghị

**Phương án A (khuyến nghị): `@xyflow/react` + layout phân tầng tự viết, nạp lazy.**

- Canvas = React Flow, bọc trong `DagCanvas` của DS (một chỗ duy nhất import thư viện; phần còn lại của app không biết nó). Chunk riêng cho tab "Đồ thị" (`React.lazy`), **không đổi bundle khởi động** (chỉ tải khi mở tab; cùng mô thức xterm).
- Layout: `layoutLayered(layers, edges, sizes)` thuần, ~150–250 dòng: cột = tầng (từ `GET /graph.layers` hoặc tính cục bộ), thứ tự trong tầng bằng **barycenter** 4–8 lượt để giảm giao cắt, nút ảo cho cạnh dài, căn tọa độ y; cạnh Bezier/smoothstep của React Flow. Auto-layout **bảo toàn vị trí người dùng đã đặt** (chỉ bố trí lại node không có `position`, hoặc toàn bộ khi bấm "Sắp xếp lại"). Spike D0 so sánh với dagre trên 50 và 200 node (số giao cắt, thời gian): **chỉ khi layout tự viết không đạt ngưỡng** mới thêm `@dagrejs/dagre` (Q2b).
- **Không dùng elkjs** (license EPL/GPL + 8 MB + worker, thừa cho đồ thị phụ thuộc phân tầng).

**Phương án B (nếu người dùng không duyệt dependency):** SVG tự vẽ **chế độ Chạy/Xem** (pan/zoom, status realtime, panel chi tiết, thao tác node, minimap đơn giản; tái dùng layout tự viết) + **chế độ Sửa bằng danh sách/form** (thêm/nối bằng hộp thoại, đã có nền `WorkspaceMembersPanel`), thêm kéo-nối SVG ở bước sau nếu cần. Chi phí ≈ +6–8 ngày so với A và trải nghiệm vẽ yếu hơn. **Không khuyến nghị tự viết toàn bộ editor** trừ khi dependency bị cấm tuyệt đối.

**Danh sách để hỏi người dùng (KHÔNG tự thêm — quy ước repo "không thêm dependency mới khi chưa hỏi"):**

| Gói                     | Dùng cho         | License             | Phụ thuộc gián tiếp mới                                                  | Bắt buộc?                                |
| ----------------------- | ---------------- | ------------------- | ------------------------------------------------------------------------ | ---------------------------------------- |
| `@xyflow/react` (`^13`) | Canvas tương tác | MIT                 | `@xyflow/system`, `classcat`, `react-compiler-runtime` (`zustand` đã có) | **Có** (phương án A)                     |
| `@dagrejs/dagre` (`^3`) | Layout dự phòng  | MIT                 | `@dagrejs/graphlib`                                                      | Không (chỉ nếu layout tự viết không đạt) |
| `elkjs`                 | —                | EPL-2.0 OR GPL-3.0+ | —                                                                        | **Không đề xuất**                        |

Gói chỉ thêm vào `apps/web/package.json` **sau khi** người dùng trả lời Q2; trước đó FB-D0 spike dùng thư mục tạm ngoài repo (hoặc nhánh bỏ đi) để đo.

### 4.4 Kiến trúc component (web)

```
design-system/dag-canvas/           ← generic, không biết Workspace (dùng lại cho Workflow sau)
  DagCanvas.tsx                       React Flow + theme token + minimap + controls + LOD + vùng aria-live
  layout-layered.ts (thuần)           bố cục tầng + test
  dag-model.ts (thuần)                wouldCreateCycle, nextFocus (điều hướng topology), cycle path
  dag-keyboard.ts (thuần)             bảng phím ↔ lệnh
  useDagViewport.ts                   zoom/pan/fit, lưu viewport (localStorage, không lên server)
screens/workspaces/graph/           ← riêng Workspace
  WorkspaceGraphTab.tsx               khung workbench: Palette | Canvas | DetailPanel, chế độ Sửa/Chạy
  graph-store.ts (zustand)            draft (nodes/edges/settings) + undo/redo + dirty + trạng thái run theo node (Map)
  NodeCard.tsx, EdgeLabel.tsx         node/cạnh (memo, chọn theo selector)
  Palette.tsx, NodeDetailPanel.tsx, NodeActionsMenu.tsx, RetryControls.tsx, IssuesPopover.tsx
  graph-adapters.ts (thuần)           DTO ↔ node/edge của canvas; `aria-label` node
```

Trạng thái run **không** nằm trong mảng `nodes` của React Flow (đổi mảng ⇒ render lại tất cả): `NodeCard` đọc `useGraphStore(s => s.runNodes.get(id))` bằng selector nên chỉ node đổi mới render.

---

## 5. UX

### 5.1 Khung và hai chế độ

Màn `/workspaces/:id` có `TabStrip` (`?tab=graph|list|runs|timeline`, mặc định `graph` khi có node): **Đồ thị** (workbench: `usePageKind('workbench')`, Focus/Fullscreen được, `Ctrl+Shift+F`), **Danh sách** (hiện `WorkspaceMembersPanel` + `WorkspaceGraphPanel` văn bản theo tầng + hiển thị điều kiện cạnh — **đường truy cập thay thế đầy đủ**, vẫn sửa được), **Lần chạy** (lịch sử lưu bền, `WorkspaceRunPanel` mở rộng), **Timeline** (P1). Các tab khác là trang `flow` như hiện tại.

|                        | **Chạy** (mặc định khi mở)                                                   | **Sửa**                                                                                                         |
| ---------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Mục đích               | Quan sát trạng thái, thao tác trên node, retry                               | Thêm/xóa node, nối cạnh, cấu hình                                                                               |
| Canvas                 | node không kéo được (trừ khi bật "Dời vị trí"), tay cầm ẩn; hiện status live | kéo node, tay cầm nối hiện, marquee, snap lưới 8 px                                                             |
| Palette                | ẩn                                                                           | hiện (trái)                                                                                                     |
| Panel phải             | chi tiết node (trạng thái, log, lần thử, hành động)                          | cấu hình node/cạnh (form)                                                                                       |
| Nút chính              | **Start / Stop** workspace, "Thử lại các node lỗi"                           | **Lưu / Hoàn tác thay đổi**, "Vấn đề (n)"                                                                       |
| Khi có run active      | bình thường                                                                  | **Bị khóa**: banner "Đang chạy — không sửa được đồ thị" + [Dừng] [Xem ở chế độ Chạy]; nút Sửa disable kèm lý do |
| Rời trang khi chưa lưu | —                                                                            | chặn `beforeunload` + hộp thoại (Lưu / Bỏ / Ở lại)                                                              |

Chế độ lưu ở URL (`?mode=edit`) và `dwp.layout.v1` theo workspace; luôn mở ở **Chạy**.

### 5.2 Wireframe — Chạy, desktop ≥1280 px (đã bỏ Bảng dưới để thấy toàn cảnh)

```
┌ PageBar: Dev stack ▾  ● 3/5 đang chạy · 1 lỗi   [Chạy│Sửa]  [▶ Start] [■ Stop] [⋯]        [⛶ Focus] ┐
├ TabStrip: [Đồ thị] [Danh sách] [Lần chạy] [Timeline]                                                  ┤
├─ Canvas ─────────────────────────────────────────────────────────────────────┬─ Chi tiết: api ────────┤
│ ┌ Run #14 · đang chạy · 00:42 ┐  [⊕][⊖][⤢ Vừa][⚏ Sắp xếp]  [Chú giải ⓘ]       │ ● Đang chạy   lần 2/3   │
│                                                                                │ [▶Run][■Stop][↻Retry][⋯]│
│   ┌───────────────┐    ┌───────────────┐    ┌───────────────┐                  │ ─ Tổng quan ─ Lần thử ─ │
│   │✓ db      :5432│───▶│⟳ migrate      │───▶│● api     :8080│──┐               │ Log ─ Cấu hình ─ Cạnh ─ │
│   │ postgres·run  │rdy │ một lần       │ok  │ run · lần 2/3 │  │rdy            │ bắt đầu 12:03:11 (00:31)│
│   └───────────────┘    └───────────────┘    └───────────────┘  │  ┌───────────────┐
│          │rdy                                   ┊on_failure    └─▶│○ web    chờ api│
│          ▼                                      ▼                 └───────────────┘
│   ┌───────────────┐                       ┌───────────────┐        ┌ Minimap ┐   │ Phụ thuộc: migrate (ok) │
│   │● cache   :6379│                       │✕ notify  skip │        │ ▪▪ ▪    │   │ Được dùng bởi: web      │
│   └───────────────┘                       └───────────────┘        └─────────┘   │ Log (tail 200) ▾ ⏸ Theo │
├────────────────────────────────────────────────────────────────────────────────┤ 12:03:41 listening …    │
│ Thanh run: ✓2 thành công · ●2 đang chạy · ✕1 lỗi · ○1 chờ     [Thử lại node lỗi (1)] [Hủy run]            │
└────────────────────────────────────────────────────────────────────────────────┴─────────────────────────┘
```

Chú giải trạng thái luôn dùng **icon + chữ + màu** (không chỉ màu): `○ chờ` `⧗ xếp hàng` `⟳ đang khởi động` `● đang chạy` `✓ thành công` `✕ lỗi` `↻ thử lại (đếm ngược)` `⊘ bị chặn` `↷ bỏ qua` `■ đã dừng`. Cạnh: `on_ready` nét liền + mũi tên (không nhãn); `on_success` nét liền + chip `✓`; `on_complete` nét đứt + chip `◌`; `on_failure` nét chấm + chip `✕` (màu `error` token); chip có chữ cho trình đọc.

### 5.3 Wireframe — Sửa

```
┌ PageBar: Dev stack   [Chạy│Sửa]   ⚠ Vấn đề (2)   ↶ ↷   [Hủy thay đổi] [Lưu ●]  (chưa lưu)  [⛶ Focus] ┐
├─ Palette ─────────┬─ Canvas (lưới 8px, vùng kéo thả) ─────────────────────────┬─ Cấu hình: api ───────┤
│ 🔍 Tìm project…   │                                                            │ Nhãn      [api       ] │
│ ─ Project ─       │     ┌─────────┐ rdy  ┌─────────┐   ← kéo từ chấm phải       │ Action    [run ▾]     │
│ ▸ postgres  (2)   │     │ db      │─────▶│ api     │      sang chấm trái node   │ Sẵn sàng  (●) chạy ( ) xong│
│ ▸ api       (3)   │     └─────────┘      └─────────┘      khác để nối            │ Timeout   [120] s      │
│ ▸ web       (1)   │                         ✕ vòng!  ← tô đỏ + tooltip + live    │ Retry     [3] lần      │
│   + run      ＋   │                                                            │  Giãn: mũ, 5s, ×2, ≤60s │
│   + build    ＋   │  Kéo vào canvas hoặc  [＋ Thêm] / phím Enter                 │  → thử: 0s,5s,10s       │
│ ─ Workflow (sau) ─│                                                            │ Khi lỗi   (●) dừng nhánh   │
│ (đã có ✓ badge)   │                                                            │           ( ) tiếp tục     │
│                   │                                                            │ [x] Bật   Env (3 khóa) ▸   │
└───────────────────┴────────────────────────────────────────────────────────────┴────────────────────────┘
```

- **Palette**: danh sách project (tìm theo tên/tag, dùng `listProjects` có sẵn) mở ra action của từng project; kéo-thả **hoặc** `＋`/Enter (đường không-kéo bắt buộc cho a11y/cảm ứng); project/action đã có trên đồ thị hiện huy hiệu `đã thêm`, action trùng `(workspace, action)` bị chặn kèm lý do (ràng buộc DB cũ). Thêm nhiều action cùng project được (migrate → run).
- **Nối cạnh**: kéo từ tay cầm _phải_ (dependency) sang _trái_ (dependent) hoặc chọn node → phím `C`. Ngay khi rê: kiểm vòng tức thời (2.4.3); không hợp lệ ⇒ con trỏ cấm + tooltip `Tạo vòng: a → b → a`, vẽ đường vòng màu lỗi, `aria-live="assertive"`. Chọn cạnh ⇒ panel phải đổi điều kiện (`Select` 4 giá trị, có mô tả một câu từng giá trị) hoặc xóa.
- **Auto-layout** (`L`/nút "Sắp xếp"): bố trí lại theo tầng giữ nguyên node đã ghim; animation ngắn (tắt với `prefers-reduced-motion`); **hoàn tác được**.
- **Vấn đề (n)**: popover liệt kê lỗi/cảnh báo từ `graph/validate` (+ cục bộ); bấm một dòng ⇒ chọn và cuộn tới node/cạnh; chặn **Lưu** khi có lỗi (cảnh báo không chặn).
- **Lưu**: `PUT /graph` kèm `baseRevision`; **409 STALE** ⇒ hộp thoại "Đồ thị đã đổi ở nơi khác (r12 → r13)" với tóm tắt khác biệt (+n/−n node, ±n cạnh) và 3 lựa chọn: _Xem bản mới_ (bỏ sửa), _Ghi đè_ (gửi lại với revision mới), _Hủy_. Hoàn tác/làm lại (`Ctrl+Z`/`Ctrl+Shift+Z`/`Ctrl+Y`) là lịch sử bản nháp ở client (≤100 bước, chia sẻ cấu trúc).
- **Minimap, zoom, pan**: minimap (bật/tắt `M`, ẩn mặc định khi >300 node), zoom `+/-/0`, `F` vừa khung, kéo nền/chuột giữa/Space+kéo để pan, cuộn chuột = zoom (Ctrl) hoặc pan (mặc định) — **không cướp cuộn trang**: canvas chỉ bắt cuộn khi có focus/hover rõ ràng (cùng quy tắc xterm).

### 5.4 Node, cạnh, và panel chi tiết

**Node card** (184×56, có chế độ gọn): dòng 1 = nhãn (cắt giữa bằng `TruncatedText`) + biểu tượng trạng thái; dòng 2 = `action · :port` + chip `lần 2/3` / đếm ngược `thử lại sau 8 s` / đồng hồ `00:31`; viền trái theo màu trạng thái; node `disabled` mờ + gạch; node `tolerated` có huy hiệu "bỏ qua lỗi". LOD theo zoom: `<0,45` chỉ chấm trạng thái + icon (giảm DOM), `<0,25` chỉ chấm.

**Panel chi tiết** (phải, `Splitter` 340 px, gập được, nhớ cỡ; ≤1024 px thành Drawer; <768 px bottom-sheet):

| Tab       | Nội dung                                                                                                                                                       | Nguồn                                          |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Tổng quan | Trạng thái + lý do (dịch `reasonCode`), bắt đầu/kết thúc/thời lượng, readiness, port, `blockedBy` (bấm để nhảy), phụ thuộc vào / được dùng bởi (kèm điều kiện) | `workspace.node.state`, graph                  |
| Lần thử   | Bảng `#`, trạng thái, exit code, bắt đầu→kết thúc, [Mở execution]; đếm ngược lần kế                                                                            | `GET .../nodes/:memberId`                      |
| Log       | Tail ≤200 dòng, theo dõi/tạm dừng, tìm nhanh, [Mở đầy đủ] (→ Bảng dưới › Output hoặc `/executions/:id`), tái dùng `OutputViewer` của FB-C nếu đã có            | `execution:<id>`, `GET /executions/:id/output` |
| Cấu hình  | (Sửa) form node 5.3; (Chạy) chỉ đọc + [Sửa node này]                                                                                                           | graph                                          |
| Cạnh      | Danh sách cạnh vào/ra + điều kiện (Sửa: đổi/xóa)                                                                                                               | graph                                          |
| Ad-hoc    | Các execution chạy từ "Run action khác" của node này                                                                                                           | `adHoc[]`                                      |

**Menu hành động node** (chuột phải, nút `⋯` ở card, phím `Shift+F10`/`ContextMenu`/`.`): Run · Run kèm dependencies · Run kèm dependents · Stop (cascade) · Retry now · Retry nhánh · Skip · Mark success · Open output · Open execution · Open terminal (tạo `POST /terminals {projectId}` rồi điều hướng) · Open project · Run action khác ▸ (danh sách action đã lưu của project) · Copy id · (Sửa) Sửa/Tắt/Bật/Nhân bản/Xóa. Mục hiển thị theo ma trận 3.3. Hành động nguy hiểm (Stop cascade, Skip, Mark success, Xóa node) dùng `Popconfirm`/modal **liệt kê node bị ảnh hưởng** và lý do tùy chọn cho `mark_success`/`skip`.

### 5.5 Retry UX

- **Tự động**: node `retrying` hiển thị `↻ thử lại 2/3 sau 8 s` (đếm ngược từ `nextRetryAt`, cập nhật mỗi giây ở client, không cần sự kiện), nút `Thử ngay` và `Hủy thử lại`. Sau hết lượt: `✕ lỗi · đã thử 3/3` + lý do.
- **Thủ công**: `Retry` (một node), `Retry nhánh` (node + hậu duệ chưa thành công), và ở thanh run **`Thử lại các node lỗi (n)`** tạo **run tiếp tục** (`resumeOf`) — giữ nguyên node đã thành công/service đang chạy (2.5.5). Có tùy chọn "chạy cả đồ thị lại" (`mode:'all'`).
- Cấu hình: ô Retry hiển thị **xem trước lịch thử** (`0 s, 5 s, 10 s, 20 s…`) và tích số với `action.maxAttempts` kèm cảnh báo (2.5.3).
- Tách bạch với `Start` (workspace) để người dùng không phải đoán: tooltip nói rõ "Thử lại chỉ chạy lại node lỗi; Start chạy toàn bộ".

### 5.6 A11y và phím tắt

Nguyên tắc: **canvas là lớp trực quan; mọi thao tác có đường tương đương ngoài canvas** (tab Danh sách + panel cấu hình). Mục tiêu WCAG 2.2 AA.

- **Một điểm dừng Tab** cho cả canvas (roving tabindex; `domAttributes.tabIndex = -1` cho node, tắt `nodesFocusable` mặc định tab-stop); Tab vào canvas rơi vào node đã focus gần nhất/node đầu theo thứ tự topo; Tab lần nữa thoát ra. Phải xác nhận được trong spike D0 (rủi ro R6).
- **Điều hướng theo topology** (không theo tọa độ): `←` tới dependency, `→` tới dependent, `↑/↓` node kế trong cùng tầng, `Home/End` node đầu/cuối, `Enter` mở chi tiết, `Space` chọn (`Shift+Space` chọn thêm).
- `aria-label` node: _"api, project api, action run. Trạng thái: đang chạy, lần thử 2 trên 3. Phụ thuộc vào: migrate khi sẵn sàng. Được dùng bởi: web."_; `aria-roledescription="nút của đồ thị"`; cạnh có tên đọc được (_"api phụ thuộc migrate, điều kiện: khi sẵn sàng"_).
- **Vùng `aria-live`**: `polite` gom thay đổi trạng thái mỗi ≤2 s ("2 node đổi trạng thái: api đang chạy; web đang chờ"), `assertive` cho **lỗi node, run kết thúc, vòng bị từ chối**. Không đọc từng tick đếm ngược; chỉ đọc khi bắt đầu/kết thúc chờ.
- Không dựa vào màu: icon + chữ + hoa văn nét cạnh; `forced-colors` dùng `CanvasText/LinkText`; `prefers-reduced-motion` tắt hiệu ứng nhịp/đường chạy/animation layout; tương phản ≥4,5:1 (token đã kiểm); mục tiêu cảm ứng ≥24×24 (tay cầm 24 px, to hơn trên `pointer: coarse`).

Phím tắt khi focus ở canvas (tuân bảng `?` toàn cục; không đụng `Ctrl+Shift+F/`/`):

| Phím                                          | Chạy                                           | Sửa                                                                                                                                            |
| --------------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `←→↑↓` / `Home` `End`                         | điều hướng topology                            | như bên trái                                                                                                                                   |
| `Enter` / `Space`                             | mở chi tiết / chọn                             | như bên trái                                                                                                                                   |
| `Shift+F10`, `ContextMenu`, `.`               | menu hành động                                 | menu hành động                                                                                                                                 |
| `+` `-` `0` · `F` · `M`                       | zoom · vừa khung · minimap                     | như bên trái                                                                                                                                   |
| `R`                                           | Retry node lỗi đang chọn (có xác nhận nếu cần) | —                                                                                                                                              |
| `C`                                           | —                                              | **bắt đầu nối** từ node đang chọn: `↑↓←→`/Tab duyệt các đích _hợp lệ_ (đích gây vòng bị bỏ qua và được thông báo), `Enter` xác nhận, `Esc` hủy |
| `Alt+←↑↓→` (`Shift` ×4)                       | dời vị trí nếu bật "Dời vị trí"                | dời node 8 px (32 px)                                                                                                                          |
| `Delete`/`Backspace`                          | —                                              | xóa node/cạnh đang chọn (node có xác nhận; cạnh hoàn tác được)                                                                                 |
| `L`                                           | —                                              | sắp xếp lại                                                                                                                                    |
| `Ctrl+Z` · `Ctrl+Shift+Z`/`Ctrl+Y` · `Ctrl+S` | —                                              | hoàn tác · làm lại · lưu                                                                                                                       |
| `/`                                           | tìm node                                       | tìm project để thêm                                                                                                                            |
| `Esc`                                         | đóng menu/bỏ chọn                              | hủy nối/đóng menu/bỏ chọn                                                                                                                      |

### 5.7 Responsive

| Rộng                                                                                                        | Hành vi                                                                                                                                                                                                                                       |
| ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ≥1280                                                                                                       | Palette + Canvas + Panel chi tiết cùng hiện                                                                                                                                                                                                   |
| 1024–1279                                                                                                   | Palette thành nút `＋ Thêm` (popover); panel chi tiết gập mặc định, mở khi chọn node                                                                                                                                                          |
| 768–1023                                                                                                    | Panel chi tiết = Drawer; canvas full; **Sửa vẫn dùng được** (tay cầm lớn)                                                                                                                                                                     |
| <768                                                                                                        | **Chỉ xem/Chạy**: canvas pan/zoom + bottom-sheet chi tiết + menu hành động; **Sửa bị tắt** kèm thông báo "Sửa đồ thị cần màn hình ≥768 px" + liên kết sang tab **Danh sách** (vẫn sửa được dạng form). Phù hợp NFR-006 (dùng được từ 768 px). |
| Chiều cao: ngân sách như `docs/design/10` (workbench): canvas ≥360 px ở 1280×720 mặc định, ≥620 px ở Focus. |

### 5.8 Kế hoạch khóa i18n (`vi` gốc kiểu, `en` đủ khóa; ratchet `scripts/check-i18n.mjs` giữ 0)

Namespace mới `wsdag.*` ở `locales/{vi,en}/wsdag.ts` (đăng ký vào `index`; tuân glossary `docs/design/12-glossary.md`, **bổ sung thuật ngữ**: _điều kiện cạnh_, _thử lại_, _giãn cách thử lại (backoff)_, _tiếp tục khi lỗi_, _run tiếp tục_):

| Nhóm khóa                                                                                                                                  | Ví dụ                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| `wsdag.mode.{run,edit,locked,unsaved}`                                                                                                     | chế độ, banner khóa, chưa lưu                                                   |
| `wsdag.tab.{graph,list,runs,timeline}`                                                                                                     | tab                                                                             |
| `wsdag.palette.*`                                                                                                                          | tìm, đã thêm, trùng action, thêm                                                |
| `wsdag.state.{pending,queued,starting,running,succeeded,failed,blocked,skipped,stopping,stopped,retrying,idle,unconfigured}`               | nhãn trạng thái (dùng chung chú giải + `aria-label`)                            |
| `wsdag.edge.cond.{on_ready,on_success,on_complete,on_failure}` + `.hint`                                                                   | tên + mô tả một câu                                                             |
| `wsdag.node.*`                                                                                                                             | nhãn trường: label, timeout, retry, backoff, onError, enabled, env              |
| `wsdag.retry.{attempt,countdown,exhausted,preview,multiplies,now,cancel,failedNodes,branch}`                                               |                                                                                 |
| `wsdag.action.*` + `wsdag.confirm.*`                                                                                                       | mục menu + nội dung xác nhận (có `{n}`, `{names}`)                              |
| `wsdag.detail.*`                                                                                                                           | tab panel, cột bảng lần thử                                                     |
| `wsdag.validate.{cycle,selfDependency,unknownMember,waitsForExit,retryMultiplies,noAction,stale}`                                          | từ `issues/warnings` theo `code`                                                |
| `wsdag.a11y.*` + `wsdag.kbd.*`                                                                                                             | `aria-label` node/cạnh (plural bằng `Intl.PluralRules`), live-region, bảng phím |
| `ws.reason.{condition_not_met,fail_fast,disabled,manually_skipped,marked_success,retries_exhausted,retry_scheduled,interrupted,slot_wait}` | mã lý do mới (cạnh `ws.reason.*` cũ)                                            |
| `err.WORKSPACE_GRAPH_STALE.*`, `err.WORKSPACE_NODE_ACTION_INVALID.*`                                                                       | lớp lỗi `i18n/errors.ts` theo `details.errorCode`                               |
| `ariaLabelConfig` của React Flow được ánh xạ sang các khóa này (không để chuỗi Anh mặc định lọt ra UI).                                    |

### 5.9 Hiệu năng ≥200 node — đo, không đoán

Kỹ thuật: trạng thái run ngoài mảng `nodes`; `NodeCard`/`EdgeLabel` `memo` + selector; gom delta theo `requestAnimationFrame` (≤10 lần/s); `onlyRenderVisibleElements`; LOD theo zoom; cạnh dùng loại mặc định, **không** animation cạnh khi >100; minimap tắt khi >300; layout chạy một lần khi mở/khi bấm (không mỗi tick); đồng hồ/đếm ngược chỉ cập nhật phần tử DOM của node đang **nhìn thấy**.

Phép đo (Playwright, Chrome, bundle production `DWP_E2E_PREVIEW=1`, máy 2 nhân; fixture sinh DAG phân tầng 200 node/≈380 cạnh, rộng 10 × sâu 20, 1 lỗi + 1 retrying). **Ngưỡng đề xuất, hiệu chỉnh bằng số đo D0 rồi khóa vào spec**:

| Chỉ số                                                         | Ngưỡng đề xuất                                                                  |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Từ mở tab Đồ thị đến canvas có node (200 node, đã tải dữ liệu) | ≤ 1,0 s trung vị; ≤ 1,5 s p95                                                   |
| Số node DOM khi vừa khung ở zoom 1 (200 node)                  | ≤ 80 (còn lại bị cắt/LOD)                                                       |
| WS delta nhận → DOM của node đổi (trong khung nhìn)            | ≤ 250 ms p95 (SC-003 cho cả luồng ≤ 1 s)                                        |
| Chạy workspace 200 node: tổng render canvas                    | ≤ 10 render/s; không long task > 100 ms nhiều hơn 3 lần/run                     |
| Pan/zoom 200 node                                              | ≥ 45 fps trung vị (rAF sampler)                                                 |
| Bộ nhớ heap sau 10 phút run + 5.000 delta                      | không tăng đơn điệu (kiểm rò rỉ listener)                                       |
| Server: mỗi tick scheduler 200 node                            | ≤ 20 ms; `executions.get` ≈ O(sự kiện) thay vì ~10.000/s                        |
| Layout tự viết 200 node                                        | ≤ 50 ms; giao cắt ≤ 1,3× dagre trên cùng đồ thị (cổng quyết định có thêm dagre) |

---

## 6. Tính năng đề xuất thêm (xếp ưu tiên)

Tiêu chí: giá trị cho developer chạy cụm project cục bộ × chi phí nhờ nền WP này × rủi ro. **P0** = nằm trong feedback (FB-D0…D6). **P1 = nên làm ngay sau P0 vì rẻ** (tái dùng nền đã dựng). **P2 = sau**, cần quyết định thêm. **P3 = chưa nên**.

| #   | Tính năng                                                                        | Ưu tiên               | Lý do / ghi chú                                                                                                                                               |
| --- | -------------------------------------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Khóa đồ thị khi đang chạy (UI + server)                                          | **P0**                | Tránh sửa lệch khi scheduler đang dùng đồ thị; đã có nửa UI                                                                                                   |
| 2   | Auto-layout + vị trí lưu bền + undo/redo                                         | **P0**                | Cần để canvas dùng được                                                                                                                                       |
| 3   | Dry-run / Plan ("sẽ chạy gì, thứ tự, bỏ qua gì, ước tính")                       | **P1 (FB-D7)**        | Hàm `plan` thuần sẵn từ D1; giảm "bấm Start rồi mới biết"                                                                                                     |
| 4   | Import/Export JSON theo workspace                                                | **P1 (FB-D7)**        | Chia sẻ/commit cấu hình; id project ánh xạ theo tên/đường dẫn khi nhập, báo xung đột, không ghi đè âm thầm (FR-024)                                           |
| 5   | Timeline/Gantt + **critical path**                                               | **P1 (FB-D7)**        | Dữ liệu `startedAt/endedAt/attempts` đã có từ D2; chỉ thêm view                                                                                               |
| 6   | Thông báo node lỗi / run xong (in-app + trình duyệt tùy chọn)                    | **P1 (FB-D7)**        | Module notifications đã xử lý `workspaceRunFailed/Partial` cho **cả run**; thêm theo node, chống lặp theo `runId+memberId`                                    |
| 7   | So sánh hai lần chạy (diff trạng thái/thời lượng từng node)                      | **P1 (FB-D7)**        | Run lưu bền ⇒ phần lớn là UI                                                                                                                                  |
| 8   | Readiness theo **cổng TCP** (probe localhost, dùng `action.port` + module ports) | **P1 (FB-D8)**        | `docs/STATUS` ghi rõ "chưa có health/port check"; sửa đúng nút thắt "service `running` nhưng chưa nghe cổng". Chỉ 127.0.0.1/::1, timeout, không HTTP ra ngoài |
| 9   | `fail_fast` + `maxConcurrency` mặc định cho workspace mới                        | **P0** (đã trong 2.3) | rẻ, có sẵn trong scheduler                                                                                                                                    |
| 10  | Node loại **Workflow** (chạy một Workflow như bước một lần)                      | **P2 (FB-D8)**        | Cầu nối đúng ranh giới 1.3; cần ánh xạ trạng thái + hủy                                                                                                       |
| 11  | Template/nhóm (lưu một đoạn đồ thị làm mẫu; gom node thành nhóm thu gọn)         | **P2**                | Hữu ích khi >50 node; nhóm thu gọn giúp canvas lớn; cần mô hình `group`                                                                                       |
| 12  | Phụ thuộc **giữa các workspace** / node "workspace con"                          | **P2** (Q9)           | Mạnh nhưng kéo theo kiểm vòng liên workspace + stop dây chuyền; không làm khi chưa cần                                                                        |
| 13  | Biến/điều kiện biểu thức cho Workspace                                           | **Không**             | Thuộc Workflow (1.3); dùng node Workflow thay vì nhân đôi                                                                                                     |
| 14  | Lịch chạy (cron/at login)                                                        | **P2**                | Backend chưa có bộ lập lịch; cần quyết định về daemon/khởi động, tự động bật service nên rủi ro an toàn — tách WP riêng                                       |
| 15  | Nhóm tài nguyên loại trừ (`exclusiveGroup`: hai node nặng không chạy cùng lúc)   | **P2**                | Mở rộng của `maxConcurrency`                                                                                                                                  |
| 16  | Chạy từng bước / tạm dừng run (debug)                                            | **P2**                | Hữu ích khi dựng đồ thị mới; thêm trạng thái run `paused`                                                                                                     |
| 17  | Giám sát/tự restart service khi sập sau khi ready                                | **P3**                | Khác retry khởi động; thuộc module processes; không gộp                                                                                                       |
| 18  | Chia sẻ đồ thị qua URL/ảnh chụp (export PNG/SVG của canvas)                      | **P2**                | Nhờ DOM/SVG của canvas; đẹp để dán vào tài liệu                                                                                                               |

---

## 7. Gói công việc (WP)

Ước lượng ngày công của một người, gồm test và i18n của chính gói. Thứ tự và phụ thuộc:

```
D0 (spike, song song) ─────────────────────────────┐
D1 contract+DB+core ─▶ [đóng băng contract] ─▶ D2 scheduler+server ─┐
                                    └──────────▶ D3 canvas đọc/chạy ─┴▶ D4 canvas sửa ─▶ D5 chi tiết+hành động+retry ─▶ D6 hoàn thiện
                                                                                                     └▶ D7 (P1) ─▶ D8 (P1/P2)
```

D3 bắt đầu được ngay sau khi contract đóng băng (dùng mock theo contract) và **sau khi Q2 được duyệt** (hoặc làm phương án B). D0–D2 không bị chặn bởi người dùng.

| WP                                                                       | Phạm vi và file chính                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Ngày                |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| **FB-D0** Spike thư viện + đo                                            | Nhánh bỏ đi/thư mục tạm: `@xyflow/react` + layout tự viết vs dagre trên fixture 50/200 node; đo **gzip thực** của chunk, thời gian layout, giao cắt, fps, DOM node, xác nhận **roving tabindex/`domAttributes.tabIndex`/`ariaLabelConfig`/`aria-live`**, kéo-nối cảm ứng, điều khoản huy hiệu; kết quả ghi vào phụ lục doc này + cập nhật bảng 4.2. **Không merge code, không thêm dependency vào repo trước khi có Q2.**                                                                                                                                                                                                                                                                                   | Số đo + ảnh chụp; ngưỡng 5.9 hiệu chỉnh                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 1,5                 |
| **FB-D1** Contract + DB + lõi đồ thị                                     | `packages/contracts/src/{workspace-dag.ts(mới),workspaces.ts}`; `packages/core/src/workspaces/{dependency-graph.ts,plan.ts(mới),index.ts}` (điều kiện cạnh, validate mở rộng, `criticalPath`, `plan`); `packages/storage/src/migrations/00NN-workspace-dag.sql` + `rollback/00NN-down.sql`, `repositories/workspaces.ts` (cột mới, `graph_revision`, `baseRevision`), `repositories/backups.ts`+`modules/backup/snapshot.ts` (cột mới, loại bảng run); `apps/server/src/{routes/workspaces.ts,http/workspace-dto.ts,http/workspace-errors.ts}` (`PUT /graph` mở rộng, `POST /graph/validate`, `STALE`/`BUSY`); docs 17 + 04                                                                                 | core: điều kiện cạnh, cycle, layers, `criticalPath` + **bộ test vector JSON dùng chung**; storage: migration lên trên DB mẫu `0011`, up→down→up, repo (cạnh có điều kiện, revision); backup nhập snapshot cũ; srv routes; contract zod                                                                                                                                                                                                                                                         | 3                   |
| **FB-D2** Scheduler + persistence + realtime                             | `packages/core/src/workspaces/scheduler.ts` (thuần, theo sự kiện, `queued/retrying`, concurrency theo pha khởi động, retry/backoff, timeout, `fail_fast`, `onError`, `scope`, `resumeOf`); `packages/modules/src/workspaces/{service.ts,types.ts,run-store.ts(mới),errors.ts}` (gắn scheduler, lưu run, `recoverOnStartup`, hành động node, `cancel`/`retry`, chỉ mục `actionId→member`, `status()` một truy vấn); `packages/storage/src/repositories/{workspace-runs.ts(mới),executions.ts(lọc `actionIds`)}`; `apps/server/src/routes/workspaces.ts` (+ route mới mục 3.2) + publish `workspace.node.state/run.state/member.live` + `workspace.run` gộp; `modules/notifications` (theo node, tùy chọn P1) | **Cổng tương đương cũ**: `modules/workspaces/service.test.ts` + `workspaces-workflows(-real).spec` chạy **không sửa**; golden trạng thái; core scheduler với timers/clock giả (backoff, timeout, hủy khi retrying, fail-fast, tolerated, scope, resume, 200 node ≤ ngưỡng); module với port execution giả; srv routes (ma trận 3.3); **e2e server thật**: chuỗi db→api→web có lỗi + retry thành công lần 2, retry-từ-node-lỗi, restart backend giữa run (INTERRUPTED), 5 service ≤1 s (SC-003) | 6                   |
| **FB-D3** Canvas Chạy/Xem + realtime                                     | **Cần Q2.** `apps/web/src/design-system/dag-canvas/**` (mới, đăng ký `/_ds` + `component-specs.ts`); `screens/workspaces/graph/{WorkspaceGraphTab,graph-store,NodeCard,EdgeLabel,graph-adapters}.tsx`; `WorkspaceDetailScreen.tsx` (TabStrip, `usePageKind`); `useWorkspaceLive.ts` (delta + gom rAF); `api/workspaces.ts`; `workspaces.css`; thêm dependency vào `apps/web/package.json`                                                                                                                                                                                                                                                                                                                   | vitest: `layout-layered`, `dag-model`, adapters, store (delta idempotent/đảo thứ tự), nhãn aria; e2e mock: render, trạng thái đổi realtime, WS rớt→poll, điều hướng bàn phím, axe + ma trận tràn 1280/1024/768/390 dark/light; **perf 200 node** (5.9)                                                                                                                                                                                                                                         | 4,5                 |
| **FB-D4** Canvas Sửa                                                     | `Palette`, nối cạnh + kiểm vòng tức thời, `graph-store` (draft, undo/redo, dirty), `IssuesPopover`, form cấu hình node/cạnh, Lưu với `baseRevision` + hộp thoại STALE, khóa khi run active, auto-layout, beforeunload; cập nhật tab **Danh sách** (`WorkspaceMembersPanel`/`WorkspaceGraphPanel`: điều kiện cạnh, nút sắp xếp) làm đường thay thế; `api/workspaces.ts`                                                                                                                                                                                                                                                                                                                                      | vitest: draft/undo, cycle vectors, diff STALE, adapters ↔ PUT body; e2e mock: kéo thả + nối + vòng bị từ chối + lưu + STALE + khóa; e2e **chỉ bàn phím** (thêm node bằng Enter, nối bằng `C`); axe                                                                                                                                                                                                                                                                                             | 5                   |
| **FB-D5** Chi tiết + hành động + retry                                   | `NodeDetailPanel` (tab Tổng quan/Lần thử/Log/Cấu hình/Cạnh/Ad-hoc), `NodeActionsMenu` theo ma trận 3.3, `RetryControls` (đếm ngược, Thử ngay, Thử lại node lỗi, Retry nhánh), xác nhận liệt kê node bị ảnh hưởng, Open terminal (`POST /terminals`), Run action khác (ad-hoc); `api/workspaces.ts`                                                                                                                                                                                                                                                                                                                                                                                                          | vitest: ma trận hành động ↔ UI, đếm ngược; e2e mock: từng hành động, xác nhận, 409 `NODE_ACTION_INVALID`; **e2e server thật**: Retry/Skip/Mark success/Cancel/Retry nhánh trên run thật, ad-hoc action, Open terminal tạo phiên                                                                                                                                                                                                                                                                | 4                   |
| **FB-D6** Hoàn thiện + cổng UX                                           | i18n `wsdag.*` đủ vi/en + `ws.reason.*` + `err.*`; a11y: kịch bản trình đọc màn hình thủ công (NVDA/Orca), `forced-colors`, reduced-motion; cảm ứng; <768 chỉ xem; cờ `DWP_WORKSPACE_DAG`; tinh chỉnh hiệu năng theo số đo; cập nhật `docs/04`, `docs/17`, `docs/STATUS`, báo cáo UX `docs/ux-reviews/`; `tasks.md` tích                                                                                                                                                                                                                                                                                                                                                                                    | `i18n.spec`/ratchet 0; `layout.spec` (không cuộn trang, canvas ≥360 px); ma trận axe/overflow; perf thật; **cổng UX** (`docs/08`)                                                                                                                                                                                                                                                                                                                                                              | 3                   |
| **FB-D7** (P1) Dry-run, import/export, timeline, so sánh, thông báo      | `POST /plan` + UI "Xem trước"; export/import JSON (`routes`, `modules/workspaces/portable.ts`); tab Timeline (Gantt + critical path); so sánh run; thông báo theo node                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | unit plan/portable (ánh xạ id, xung đột), e2e import xung đột, snapshot Gantt, notifications không lặp                                                                                                                                                                                                                                                                                                                                                                                         | 4                   |
| **FB-D8** (P1/P2) Readiness cổng TCP; node Workflow; (template/nhóm sau) | `readiness: 'port'` (probe localhost qua module ports, `docs/15`), node `kind:'workflow'` (cần nới `project_id` nullable ⇒ **phải dựng lại bảng** `workspace_members` — migration riêng có kế hoạch rollback), nhóm thu gọn                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | probe giả + e2e thật nghe cổng; ánh xạ trạng thái Workflow↔node; migration dựng lại bảng trên DB mẫu                                                                                                                                                                                                                                                                                                                                                                                           | tách riêng, ước 5–6 |

Tổng P0 (D0–D6) ≈ **27,5 ngày công**; D7 ≈ 4; D8 ≈ 5–6. Có thể rút ngắn khi chia hai người: (D1→D2→phần server của D5) song song (D3→D4→phần UI của D5) sau mốc đóng băng contract.

File dùng chung dễ xung đột với WP khác (cần phối hợp khi gộp): `apps/web/src/i18n/locales/{vi,en}/index.ts` (đăng ký namespace), `apps/web/src/design-system/index.ts`, `docs/04-api-contract.md`, **số migration** (đánh số khi gộp), `specs/.../tasks.md` (mỗi WP chỉ sửa dòng của mình).

---

## 8. Rủi ro

| #   | Rủi ro                                                                                                           | Giảm thiểu                                                                                                                                                               |
| --- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| R1  | **Hai tính năng trùng nhau** (Workspace DAG ↔ Workflow)                                                          | Ranh giới 1.3 + Q1; không thêm script/biểu thức/output vào Workspace; dùng chung contract/canvas; cầu nối node Workflow (D8)                                             |
| R2  | Đổi hành vi Start cũ khi thay `driveStart` bằng scheduler                                                        | Mặc định = hành vi cũ; **cổng tương đương**: chạy nguyên văn test/e2e cũ + golden; cờ `DWP_WORKSPACE_DAG`; giữ nguyên `reasonCode` cũ                                    |
| R3  | Migration hỏng dữ liệu                                                                                           | Chỉ thêm, test trên DB mẫu `0011`, bản sao DB trước migration, `down.sql` + test up→down→up                                                                              |
| R4  | Thêm dependency lớn / license                                                                                    | Q2; lazy chunk; đo ở D0; không dùng elkjs; phương án B                                                                                                                   |
| R5  | Run lưu DB làm tăng ghi (200 node)                                                                               | Gom giao dịch 250 ms; retention; chỉ ghi khi đổi; đo ở D2                                                                                                                |
| R6  | A11y canvas: mỗi node là tab stop, không có nối bằng phím                                                        | Roving tabindex + điều hướng topology + `C`; **tab Danh sách là đường thay thế đầy đủ**; kiểm trình đọc màn hình thật ở D6; spike D0 xác nhận khả năng ghi đè `tabIndex` |
| R7  | Retry lồng (`node.maxAttempts × action.maxAttempts`) gây chạy lặp ngoài ý muốn (side effect như migrate hai lần) | Hiển thị tích số + cảnh báo; mặc định không retry; `retryOn` chỉ `failed/timed_out`; Q8                                                                                  |
| R8  | "Mark success"/"Skip" làm dependents chạy trên nền không đúng                                                    | Xác nhận liệt kê dependents, lý do, sự kiện kiểm toán, huy hiệu `overridden` bền trong run                                                                               |
| R9  | Hai tab cùng sửa đồ thị                                                                                          | `graphRevision` + `baseRevision` + hộp thoại STALE; khóa khi run active                                                                                                  |
| R10 | Lệch giữa kiểm vòng client và server                                                                             | Bộ test vector JSON dùng chung; server luôn là nguồn sự thật                                                                                                             |
| R11 | Thay đổi realtime làm client cũ hỏng                                                                             | Giữ `workspace.run` (gộp) + `workspaces.changed`; web và server phát hành cùng nhau                                                                                      |
| R12 | Hiệu năng ≥200 node (DOM, cập nhật dồn dập)                                                                      | Mục 5.9; LOD; trạng thái ngoài `nodes`; fixture + ngưỡng khóa trong e2e; fallback tắt minimap/animation                                                                  |
| R13 | `maxConcurrency` treo vì đếm service đã chạy                                                                     | Slot chỉ tính pha khởi động (2.5.1) + test riêng                                                                                                                         |
| R14 | Node Workflow (D8) buộc dựng lại bảng `workspace_members` (`project_id NOT NULL`)                                | Tách WP riêng, migration rebuild có rollback; không làm trong P0                                                                                                         |
| R15 | Cạnh `on_success/on_complete` từ service chờ mãi                                                                 | Cảnh báo `edge_waits_for_exit` + timeout của node đích                                                                                                                   |
| R16 | Máy chia sẻ nhiều agent, e2e nặng rơi ngẫu nhiên                                                                 | Chạy e2e theo tập con/riêng như các WP trước; fixture nhỏ cho mock, fixture 200 node chỉ ở spec perf                                                                     |

---

## 9. Câu hỏi cần người dùng quyết (mỗi câu có mặc định đề xuất để không chặn D0–D2)

1. **Q1 — Ranh giới**: xác nhận _Workspace = topology service/project bền vững, Workflow = pipeline hữu hạn có script/output_; Workspace **không** có script/biểu thức, và sau này có thể nhúng Workflow làm node. _Mặc định: đồng ý._ (**Chặn D3 nếu không đồng ý**, vì quyết định có hợp nhất hai tính năng không.)
2. **Q2 — Dependency canvas**: cho phép thêm **`@xyflow/react` (MIT)** vào `apps/web`, nạp lazy ở chunk riêng? _Mặc định: đồng ý._ Nếu **không**: chọn phương án B (SVG tự vẽ chỉ xem + sửa bằng danh sách, +6–8 ngày). **Q2b**: nếu layout tự viết không đạt ngưỡng, cho thêm `@dagrejs/dagre` (MIT)? _Mặc định: đồng ý có điều kiện._ `elkjs` không đề xuất.
3. **Q3 — Huy hiệu ghi công của React Flow**: giữ (khuyến nghị tôn trọng tác giả) hay ẩn nếu điều khoản cho phép? _Mặc định: giữ, nhỏ, ở góc._
4. **Q4 — Song song mặc định**: workspace mới `maxConcurrency=4` (cũ giữ không giới hạn)? _Mặc định: 4._
5. **Q5 — Chính sách lỗi mặc định**: `continue` (như hiện tại) hay `fail_fast`? _Mặc định: `continue`; `fail_fast` là tùy chọn._
6. **Q6 — Lưu run vào DB** (≤100 run/workspace, ≤90 ngày) thay vì chỉ RAM? _Mặc định: đồng ý._ Cần thiết cho "retry từ node lỗi", timeline, so sánh.
7. **Q7 — "Mark success"/"Skip" thủ công** có được phép (kèm xác nhận, lý do, ghi sự kiện)? _Mặc định: được._
8. **Q8 — Retry của node với `maxAttempts` của action**: cùng tồn tại (nhân nhau, có cảnh báo) hay retry của node **ghi đè**? _Mặc định: cùng tồn tại + cảnh báo._
9. **Q9 — "Phụ thuộc giữa các project"**: chỉ trong **một workspace** (mặc định) hay cả **liên workspace** / node "workspace con" (P2, cần kiểm vòng liên workspace)? _Mặc định: một workspace; liên workspace để sau._
10. **Q10 — Sửa khi đang chạy**: khóa hoàn toàn (mặc định) hay cho sửa node _chưa chạy_ (hot edit)? _Mặc định: khóa._
11. **Q11 — Readiness theo cổng TCP (D8)** và **bản sao DB trước migration** (đụng `storage/database.ts`): cho phép? _Mặc định: đồng ý cả hai; D8 ngoài P0._ **Quyết định: chỉ TCP-readiness (D8, ngoài P0) còn mở; bản sao DB trước migration KHÔNG làm.**
12. **Q12 — Phạm vi ngay vòng 3**: chỉ P0 (D0–D6) hay kèm P1 (D7)? _Mặc định: P0 trước; P1 duyệt sau khi xem bản chạy._

---

## Phụ lục A — Bản đồ file hiện có sẽ bị ảnh hưởng

| Lớp       | File                                                                                                                                                                                                                                        |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| contracts | `packages/contracts/src/workspaces.ts` (+ `workspace-dag.ts` mới, `index.ts`)                                                                                                                                                               |
| core      | `packages/core/src/workspaces/{dependency-graph,errors,index}.ts` (+ `scheduler.ts`, `plan.ts`) — `packages/core/src/workflows/**` **không đổi**                                                                                            |
| storage   | `packages/storage/src/migrations/00NN-workspace-dag.sql`, `repositories/{workspaces,backups,executions}.ts` (+ `workspace-runs.ts`), `database.ts` (tùy chọn bản sao)                                                                       |
| modules   | `packages/modules/src/workspaces/{service,types,errors}.ts`, `backup/snapshot.ts`, `notifications/service.ts` (P1)                                                                                                                          |
| server    | `apps/server/src/routes/workspaces.ts`, `http/{workspace-dto,workspace-errors}.ts`, `realtime/routes.ts` (không cần thêm topic: `workspace:<id>` đã hợp lệ)                                                                                 |
| web       | `apps/web/src/screens/workspaces/**`, `api/workspaces.ts`, `design-system/dag-canvas/**` (mới), `i18n/locales/{vi,en}/{workspaces,wsdag,err-workspace}.ts`, e2e `workspaces-workflows*.spec.ts` + spec mới (`workspace-dag*.spec.ts`, perf) |
| docs      | `docs/17`, `docs/04`, `docs/STATUS.md`, `docs/ux-reviews/`, `docs/design/12-glossary.md` (thuật ngữ mới)                                                                                                                                    |

## Phụ lục B — Nguồn số liệu thư viện (tra 2026-12-05)

- `@xyflow/react` 13.0.3: registry npm (license MIT; deps `zustand ^5.0.15`, `classcat`, `@xyflow/system 1.0.1`, `react-compiler-runtime`; peer `react >=18`; unpacked 1.319.032 B); bundlephobia ≈ 261.722 B min / 88.396 B gzip (thô, gồm phụ thuộc); tài liệu a11y của React Flow (Tab/Enter/Space/Esc, phím mũi tên dời node, `A11yDescriptions` + `aria-live`, `ariaLabelConfig`, `disableKeyboardA11y`, `domAttributes`; **không** mô tả nối cạnh bằng bàn phím).
- `@dagrejs/dagre` 3.1.4: MIT, dep `@dagrejs/graphlib 4.0.8`, unpacked 1.425.363 B (gzip **chưa đo**).
- `elkjs` 0.12.2: `EPL-2.0 OR GPL-3.0-or-later`, unpacked 8.246.066 B (gzip **chưa đo**).
- Đối chiếu trong repo: chunk `xterm` 82.694 B gzip (nạp lazy) và chunk khởi động ~562 KB gzip (build hiện có ở `apps/web/dist`).

## Phụ lục C — Tiến độ triển khai (cập nhật 2026-12-05)

**Quyết định của người dùng:** Q2 cho phép `@xyflow/react` (nạp lazy, chunk riêng; dagre chỉ thêm nếu layout tự viết không đạt, kèm số đo); Q12 P0 trước (D0–D6); Q5 `failurePolicy` mặc định `continue`; Q7 cho Mark success/Skip thủ công (có xác nhận + audit); Q9/Q10 một workspace, khóa đồ thị khi có run active (409); Q4 `maxConcurrency` mặc định 4 (UI gợi ý; DB/contract `null` = không giới hạn để giữ hành vi cũ); Q6 lưu run DB ≤100 run/workspace ≤90 ngày; Q11 không làm bản sao DB.

**FB-D1 (xong):** contract `workspace-dag.ts`; migration `0012-workspace-dag.sql` (chỉ cộng cột/bảng, mặc định = hành vi cũ, không viết lại hàng) + `rollback/0012-down.sql` (test up→down→up); lõi `core/workspaces/dag.ts` (`wouldCreateCycle`, `criticalPath`, `analyzeWorkspaceGraph`, `strongSubgraph`) với vector JSON dùng chung `packages/core/test/workspaces/graph-vectors.json` (bản web sao chép trong D3 phải đọc cùng file); repository (điều kiện cạnh, trường node, revision, `baseRevision`); backup nhập được snapshot cũ (cột mới import-optional có mặc định); service khóa đồ thị khi run active + `validateGraph` + `stopOrder` theo cạnh mạnh; server `POST /graph/validate`, `PATCH dependencies/...`, `PUT /graph` mở rộng, 409 `WORKSPACE_GRAPH_STALE`/`WORKSPACE_BUSY`. Bảng run (`workspace_runs`, `workspace_run_nodes`, `workspace_run_attempts`) đã tạo nhưng chưa dùng (D2).
Quyết định hợp đồng: các trường engine của run/member để optional ở D1; **D2 đã chuyển thành bắt buộc** và gỡ 422 của `POST /start`; `workspaces.changed.revision` chưa phát (D3/D4).

**FB-D2 (xong, 2026-12-05):** engine theo sự kiện thay `awaitReady` polling 20 ms. `core/workspaces/scheduling.ts` (hàm thuần: `edgeVerdict`, `decideNode`, `shouldRetry`, `retryDelayMs`, `summarizeStates`); `modules/workspaces/scheduler.ts` (`RunScheduler`, một cho mỗi run start: hàng đợi sẵn sàng theo (layer, thứ tự hiển thị), slot `maxConcurrency` chỉ giữ ở pha khởi động và nhả khi ready/failed/cancelled, một timer mỗi node cho settle/deadline/retry + một re-check chạy lùi ≤5 s, mỗi lần vào engine là một lô `work()` → `pump()` → một `flush()` thông báo); `modules/workspaces/reasons.ts` (văn bản mã lý do); `storage/repositories/workspace-runs.ts` (lưu run vào bảng 0012 — không đổi schema; `save` upsert trong transaction, `interruptActiveRuns`, `prune` ≤100 run/workspace ≤90 ngày); service viết lại (RAM là nguồn sự thật, flush DB gộp 250 ms + khi kết thúc, `hydrate`, `recoverOnStartup`); server: route mới (cancel, retry, node detail/actions, member run/stop, stop theo `scope`, lọc `GET /runs`), gỡ guard 422 của `/start`, `workspace.run` gộp ≤4 Hz (đầu tiên/đổi status/run mới gửi ngay) + delta `workspace.node.state`/`workspace.run.state`/`workspace.member.live`; DTO run bắt buộc đủ trường D2; mock e2e cập nhật.
Quyết định kỹ thuật: (1) timeout chỉ hủy execution đang `queued`/`starting`; execution đang `running` giữ nguyên (không rollback) trừ khi còn lượt thử → hủy rồi thử lại; pha node đặt `frozen` TRƯỚC khi gọi hủy vì hủy có thể phát sự kiện đồng bộ; (2) engine chỉ quyết định khi `depth===1` (không quyết trên thay đổi dở dang); (3) `fail_fast` hai lượt (bỏ node chờ rồi dừng node đang khởi động), lỗi được `continue` dung thứ không kích hoạt; (4) retry thủ công trên node `failed` cấp ngân sách mới (`maxAttempts = attempt + policy`); (5) run theo phạm vi: nguồn ngoài phạm vi được xét một lần theo trạng thái sống (running/succeeded → ready, failed → failed, còn lại → stopped); (6) `begin()` hoãn một microtask để snapshot đầu toàn `pending` và `stop` cùng tick hủy trước khi chạy gì; (7) hành động node theo ma trận trạng thái — sai → 409 `WORKSPACE_NODE_ACTION_INVALID {state, allowed}`; run đã kết thúc được mở lại bởi hành động (trừ run `cancelled`, hoặc có run khác đang chạy → Busy).
Test: core scheduling 37, storage runs 6, modules scheduler 37 (fake timers; đồ thị 200 node `maxConcurrency` 8, retry/backoff/timeout, điều kiện, fail_fast, cancel giữa chừng, hành động thủ công + audit, retry theo nhánh/failed, run theo phạm vi, restart giữa run → interrupted, chế độ chỉ-RAM), server routes +7 (scope, cancel, node detail/actions, retry, lọc runs, member run/stop) và realtime (delta + gộp). `service.test.ts` cũ (24) chạy không sửa trên scheduler mới. Test cũ chỉ đổi 2 chỗ có chủ đích: run sau restart giờ còn trong DB (trước: 404/[]), và test "422 scope" thay bằng test chạy theo phạm vi. Ghi chú đo: `routes.test.ts` "stops members in reverse dependency order" phụ thuộc node khởi động < `settleMs` 400 ms nên **flaky khi load > ~9 trên 4 core** — kiểm cả trên HEAD cũ (worktree sạch) cũng fail ở cùng tải, không phải hồi quy.

**FB-D0 (spike canvas) — xong 2026-12-05 (đóng ở FB-D6).** `@xyflow/react` 13.0.3 (MIT; peer `react >=18`, repo dùng React 19.2) đã cài và commit `97efb4a` sau khi người dùng duyệt Q2; nạp lazy. **Số đo thật từ `vite build`:** chunk `WorkspaceCanvas` 258,9 KB raw / **89,5 KB gzip** (kèm thư viện, layout, thẻ node, panel chi tiết), chunk chế độ Sửa `edit-ui` 18,2 KB raw / **4,7 KB gzip**, bundle vào 1786,7 KB raw / 538,4 KB gzip và `npm run check:bundle` xanh. **Layout:** thuật toán phân tầng tự viết (`layout-layered.ts`) trên fixture 200 node/380 cạnh: trung vị **2,0 ms** (ngưỡng ≤50 ms), 171 giao cắt so với 323 khi chưa sắp thứ tự; cổng "≤1,3× dagre" không cần xét vì **không thêm dagre** (không cài thêm thư viện để so). Roving tabindex (`domAttributes.tabIndex`), nhãn node/cạnh, `aria-live` đã được xác nhận bằng e2e D3. Chưa có phép đo kéo-nối cảm ứng thật (kiểm tay). Bảng 4.2 giữ nguyên: số đo thật nằm ở đây và ở `docs/ux-reviews/workspace-dag.md`.

**FB-D3 … FB-D5 (xong):** canvas Chạy/Xem, canvas Sửa, panel chi tiết + hành động + retry; xem `docs/handoff-fb-d.md`, `docs/handoff-fb-d5.md`, `docs/STATUS.md` (Phase 11 — FB-D).

**FB-D6 (xong 2026-12-05):** hoàn thiện + cổng UX; báo cáo `docs/ux-reviews/workspace-dag.md`, bàn giao `docs/handoff-fb-d6.md`.

- **Quyết định thực hiện (khác/chi tiết hơn thiết kế):** (1) tab Canvas mặc định từ 768 px (`CANVAS_DEFAULT_MIN_WIDTH`), dưới đó Danh sách; URL `?tab=` và lựa chọn đã nhớ thắng. (2) Cờ `DWP_WORKSPACE_DAG` (mục 2.7.6) đi qua `GET /api/v1/health` → `data.flags.workspaceDag` (mặc định bật; `0/false/off/no` tắt); web coi "không có `flags`" là bật; tắt thì ẩn tab Canvas, Danh sách là toàn bộ UI. (3) Thu hẹp cửa sổ dưới 768 px khi đang Sửa: không có thay đổi → tự về Chạy/Xem; có thay đổi → giữ bản nháp, báo, vẫn Lưu/Hủy được (không bao giờ mất bản nháp). (4) `fitView` dùng `padding: '10%'` vì ở React Flow 13 số = px (0,12 → 0 px làm tay cầm sát mép). (5) Kéo-thả chip từ palette (MIME `application/x-dwp-dag-member`, thẻ đặt giữa con trỏ, snap lưới 8 px, không fit lại); nút "Thêm vào canvas" vẫn là đường chính cho bàn phím và cảm ứng. (6) Tab "Cấu hình" của panel chi tiết đọc cấu hình node, nút "Sửa node này" mở chế độ Sửa và chọn node (tắt kèm lý do khi đang chạy/hẹp).
- **Chưa theo thiết kế 5.7:** palette không thành popover ở 1024–1279 px và panel không thành Drawer ở 768–1023 px; bố cục thực tế dùng container query 900 px (canvas + panel cạnh nhau; hẹp hơn thì panel xếp dưới canvas). Ghi là nợ UX, không chặn.
- **Đo ở D6 (máy tải 2–4/4 core, preview build):** mở tab → thẻ đầu 0,94–0,99 s; DOM zoom 100% = 24 node (ngưỡng ≤80); burst 200 delta → DOM 1,5–1,6 s (**chưa đạt** mục tiêu ≤1 s cho cả luồng trên máy tải; chưa đo riêng p95 một delta); rAF rảnh 45–56 fps; layout 2 ms.
