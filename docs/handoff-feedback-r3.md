# Bàn giao — Feedback vòng 3 (nhánh `feat/portal-feedback-r3`)

Cập nhật 2026-12-05. PR #1 đã merge vào `main` (v1.0). Nhánh này đã ghép `origin/main` (e8c1475), **chưa push**; người dùng tự push rồi tôi tạo PR #2 bằng `gh`.

## Đã xong

- **FB-A** bảng bo góc/padding + `TruncatedText` (cắt gọn, hover/focus xem đủ, sao chép). **FB-E** sửa chồng chữ thẻ lưới (gốc: `flex-basis` của `nowrap` trong `.dwp-fl-primary`), `start.sh` mặc định production (`--dev` cho HMR).
- **FB-B** hiệu năng: route lazy + prefetch, tách vendor, procfs không chặn event loop, index lịch sử, ngân sách bundle (`npm run check:bundle`, initial 538 KB gzip).
- **FB-C pha 1** output project: lọc/tìm/sao chép/xóa phía client, Terminal view (xterm, lazy), nhận diện URL/port, mở web app/Swagger an toàn.
- **FB-F** diff hiển thị nội dung file untracked (`packages/host/src/git/untracked.ts`).
- **FB-D1..D6** Workspace DAG: điều kiện cạnh, scheduler theo sự kiện, run lưu DB, canvas (`@xyflow/react`) Chạy/Xem + Sửa, chi tiết node/retry/skip/mark-success, cờ `DWP_WORKSPACE_DAG`. Chi tiết: `docs/handoff-fb-d.md`, `-d5.md`, `-d6.md`, `docs/design/15-workspace-dag.md`.
- Metadata GitHub: README (en/vi), CONTRIBUTING, SECURITY, CHANGELOG, CODEOWNERS, template issue/PR, dependabot.

## Cổng kiểm tra trên Ubuntu (sau khi ghép main)

- Xanh: `tsc --noEmit` mọi package, `npm run lint` (i18n = 0), build + `check:bundle`.
- Vitest toàn repo: 2.840–2.841/2.844. Test đỏ thay đổi theo lượt và đạt khi chạy riêng/nối tiếp: `git/routes`, `workspaces/routes` "stops members…", `performance/output`, `host/terminal/pty` (UTF-8, scrollback). Do tải máy, không do thay đổi (mã terminal không đổi).
- Playwright nhóm (list-views, truncate-table, card-geometry, monitoring-files-backup, processes-ports): 141 xanh; 3 đỏ do tải đều đạt khi chạy riêng; AC-4 list-views là test lỗi thời sau FB-A (đã sửa selector `p` → `.dwp-trunc`).
- Chưa chạy lại cục bộ sau merge: các spec còn lại (repos, git-advanced, executions, terminals…). Để CI 4 shard làm cổng đầy đủ.

## Còn mở

- Windows CI cho nhánh này (T070/T071); kiểm tay: NVDA/Orca, cảm ứng, High Contrast, kéo cạnh đồ thị lớn, 409 thật khi hai người sửa, Fullscreen API, `./start.sh` cảm giác thật.
- DAG chưa đạt: burst 200 delta → DOM 1,5–1,6 s (mục tiêu ≤ 1 s, đo trên máy tải); bố cục 768–1279 px theo container query 900 px thay vì mục 5.7 doc 15; chưa đo bộ nhớ dài hạn, chưa có e2e trình duyệt cho restart.
- **Chưa duyệt:** Terminal pha 2 (PTY + stdin cho output project, FB-C5..C7); DAG P1/P2 (dry-run, import/export, timeline, so sánh run, thông báo theo node, readiness TCP, node Workflow, template).
- Cài đặt GitHub cần chủ repo: bật Private vulnerability reporting, bảo vệ nhánh `main`.
- Quy ước làm việc: mỗi agent ≤30–40 phút; e2e đầy đủ chạy một lần ở cổng cuối; `tsc --noEmit -p`, không `tsc -b`.
