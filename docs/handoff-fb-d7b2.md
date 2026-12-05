# Bàn giao FB-D7b-2: Workspace DAG — thông báo theo node và khi run kết thúc

Nhánh `feat/terminal-pty-dag-p1`. Thiết kế: `docs/design/15-workspace-dag.md` §6 mục 6, §7 FB-D7. Hợp đồng: `docs/18` (mục "Thông báo theo node và khi run workspace kết thúc"). Không thêm dependency, không đổi schema/migration, không đổi hành vi scheduler/service workspace.

## Đã làm

- **Điểm gắn**: `NotificationsService.handleWorkspaceEvent` (đã được `projects/service.ts` gọi với mỗi snapshot run). Suy ra node lỗi và run kết thúc từ snapshot nên KHÔNG sửa `workspaces/{service,scheduler}.ts`. `failed` chỉ xuất hiện sau khi hết retry (đang chờ thử lại là `retrying`), nên không cần lọc thêm theo attempt.
- **Loại mới** (`contracts/notifications.ts`, chỉ cộng): `workspace.node_failed` (error), `workspace.run_completed` (info, chỉ run `start`), `workspace.run_cancelled` (info). `run_failed`/`run_partial` giữ nguyên nhưng nêu node lỗi đầu tiên (theo `endedAt`) + số node còn lại, `data.firstFailedMemberId`. Thêm khóa diễn đạt tiêu đề/nội dung (`EVENT_TITLE_KEYS`, `EVENT_BODY_KEYS`).
- **Chống lặp**: `dedupeKey = workspace-node:<runId>:<memberId>:<attempt>` (attempt cuối), `workspace-run:<runId>` cho run. Thêm tập khóa trong RAM (có giới hạn 5000) để snapshot lặp không phải truy vấn DB; DB `dedupeKey` vẫn là chốt bền qua restart.
- **Gộp (chọn: tối đa 3 thông báo node/run)**. Lý do: người dùng cần biết sớm khi node đầu tiên lỗi (không chờ run xong như phương án "1 thông báo gộp/run"), nhưng 30 node lỗi không thành 30 chuông. Node lỗi thứ 4+ không tạo event, chỉ được đếm trong thông báo của run (`bodyKey workspace_run_first_node_more`, `params.more`). Số đếm lấy từ DB (`events.list` theo type+workspace, lọc `data.runId`), nên bền qua restart; event bị tắt thông báo vẫn được đếm.
- **Preferences**: dùng nguyên cơ chế sẵn có (`enabled`, `minSeverity`, `browser`, theo project rồi toàn cục). Node lỗi gắn `projectId` của member nên preference theo project áp dụng; event run không có project. Tắt thì event vẫn vào lịch sử (`notified:false`), không tạo notification, không publish realtime. Node lỗi `tolerated` (`onError: continue`) không báo (người dùng đã chọn bỏ qua); `blocked`/`skipped`/`retrying` không báo.
- **Web**: `notificationTarget` thêm `workspaceRunTarget` -> `/workspaces/:id?tab=canvas&run=<runId>&node=<memberId>` ("Mở run/node"; không có node: "Mở run"); event cũ không có `data.runId` giữ `/workspaces/:id`. i18n mới `wsdag-notify.ts` vi/en (+1 dòng đăng ký/ngôn ngữ).

## Test và kết quả (Ubuntu)

- vitest modules `packages/modules/test/notifications` (4 file, 48 test): xanh, trong đó `workspace-node.test.ts` (mới, 12 ca: node lỗi, timed out, retrying/blocked/skipped/tolerated không báo, hết retry đúng 1 lần, không lặp qua restart, attempt mới báo lại, trần 3 + gộp, node đầu tiên theo endedAt, completed/cancelled/stop, preferences tắt/mức tối thiểu/theo project/trình duyệt). Sửa `service.test.ts` cũ cho phù hợp (snapshot có node lỗi nay có thêm event node và run_completed).
- vitest server `apps/server/test/notifications` (2 file, 15 test): xanh, `workspace-node.test.ts` mới chạy workspace thật 5 node lỗi: đúng 3 node + 1 run (REST và realtime), và preferences tắt thì không có notification.
- vitest web `apps/web/test/notifications` (+`workspace-node.test.tsx`): xanh (diễn đạt vi/en, mọi mã title/body có từ điển, link, hiển thị trong ListView).
- `tsc --noEmit -p packages/modules`, `-p apps/web`: sạch. eslint phạm vi: sạch.
- e2e mock `workspace-dag-notify.spec.ts` (4 test: chuông + danh sách + link mở canvas đúng URL; run lỗi nêu node đầu tiên; axe + overflow dark/light 1280/390), cổng 7890/5290, workers 1, dev server: lần đầu 2 xanh + 2 đỏ do sai kỳ vọng (nội dung chỉ hiện ở mật độ large), sửa rồi chạy lại 2 test đó: xanh; `check:i18n` = 0, prettier sạch.
- Lệnh: `PLAYWRIGHT_CHANNEL=chrome DWP_WEB_PORT=5290 DWP_PORT=7890 npx playwright test --config apps/web/playwright.config.ts workspace-dag-notify --workers 1`.

## Chưa làm / rủi ro

- **Canvas chưa đọc `?run=` và `?node=` từ URL**: liên kết mở đúng tab Canvas của workspace (`?tab=canvas` đã được hỗ trợ), còn chọn đúng run/node là việc của canvas (`WorkspaceGraphTab`/`WorkspaceCanvas`, chung với D7b-1 nên không đụng). Cần một bước nối nhỏ: đọc hai tham số khi mở rồi chọn node + panel chi tiết.
- Chưa có công tắc bật/tắt riêng theo loại event (preferences hiện chỉ theo bật/tắt, mức tối thiểu, trình duyệt, project). Muốn tắt riêng "run xong" dùng `minSeverity: warning`.
- Run `start` xong ở mức info nay sinh thông báo mỗi lần: với `minSeverity` mặc định `info` chuông sẽ có thêm mục này. Run `stop` xong không báo.
- Lỗi của node trong run bị `fail_fast` (node khác bị hủy) hoặc `blocked` không có thông báo node riêng, chỉ nằm trong tổng kết run.
- `dictionary.test.ts` (web i18n) đang đỏ do khóa `wsdag.tl.*` của D7b-1 chưa đủ trong từ điển, không thuộc gói này.
