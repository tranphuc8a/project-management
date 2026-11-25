# 11 — Wave 2b Brief: Màn hình web Phase 2 (nối API thật)

Áp dụng `docs/09-wave1-brief.md` (quy tắc chung) + `docs/10-phase2-brief.md` (API backend đã xong). Design system & shell đã có (`apps/web/src/design-system`, `shell`) — **chỉ dùng component DS + Ant Design 6 + token (`useDwpToken`/`theme.ts`)**; không thêm thư viện UI, không CSS cứng màu/spacing ngoài token. Đọc: `docs/08-ux-governance.md` (rubric), `docs/design/04a/04b-wireframes.md` (màn hình của bạn), `docs/design/02-information-architecture.md`, `docs/design/03-user-flows.md`, `docs/design/06-component-inventory.md`, `docs/ux-reviews/uxl-prototypes.md` (bài học UX đã gặp).

## Quy tắc riêng cho Wave 2b
1. **Dữ liệu thật:** không mock trong màn hình của bạn. Gọi REST qua `apps/web/src/api` (`http`, TanStack Query). Mỗi agent tạo hook trong file riêng `apps/web/src/api/<domain>.ts` (không sửa file api sẵn có trừ khi cần sửa lỗi và nêu rõ) và export từ `api/index.ts` bằng đúng 1 dòng.
2. **Vùng sở hữu:** `apps/web/src/screens/<vùng của bạn>/**`, `apps/web/src/api/<domain>.ts`, test `apps/web/test/<vùng>/**`, e2e `apps/web/e2e/<vùng>.spec.ts`. File dùng chung — `routes.tsx` (đổi `ph(...)` thành lazy screen của bạn; chỉ sửa dòng route của bạn, đọc lại file ngay trước khi Edit), `api/index.ts` (+1 dòng) — các agent khác cũng sửa song song.
3. **Mọi màn hình:** loading (skeleton), empty (CTA rõ), error (retry), disabled khi mất kết nối (dùng `useShellConnection`), toast kết quả, ConfirmDialog cho thao tác phá hủy (delete luôn gửi `{confirm:true}` hoặc `?confirm=true`), phím tắt theo wireframe, a11y (axe 0 critical/serious), dark+light, 1280/1024/768. Form validate inline phía client (zod từ `@dwp/contracts` khi phù hợp) + hiển thị lỗi server (`ApiError.details`). Secret không bao giờ hiện rõ trừ `SecretField` reveal.
4. **Kiểm chứng gồm 3 lớp:** (a) unit/component test Vitest (`--project web`, stub fetch hoặc `QueryClient` với http fake) ; (b) Playwright e2e chạy với **server THẬT**: dùng cổng riêng cho agent của bạn (xem dưới), dữ liệu tạm; (c) screenshot dark/light × 1280/1024/768 vào `apps/web/e2e/screenshots/<vùng>/` (gitignored) và tự chấm rubric (docs/08 §5) vào `docs/ux-reviews/<vùng>.md` (file này của bạn).
5. **Chạy server + vite thật song song không đụng nhau** (mỗi agent một cặp cổng, thư mục dữ liệu tạm riêng): 
   - Server: `DWP_PORT=<apiPort> DWP_DATA_DIR=<tmp-dir> DWP_DEV_UI_PORTS=<webPort> npx tsx apps/server/src/main.ts` (nền), dev token mặc định `dev-token`. 
   - Web: `DWP_API_PORT=<apiPort> DWP_WEB_PORT=<webPort> npx vite --port <webPort> --strictPort` (nền) rồi mở `http://localhost:<webPort>/?token=dev-token`. 
   - Playwright: đặt `DWP_WEB_PORT` (xem `apps/web/playwright.config.ts`, dùng Chrome hệ thống `channel:'chrome'`). Khi xong phải tắt hết process nền và xóa thư mục tạm. Cổng: web-projects 7801/5181, web-actions 7802/5182, web-env 7803/5183, web-settings 7804/5184.
   - Dữ liệu fixture project cho e2e: tạo thư mục tạm có `package.json`/`pom.xml`/`go.mod`... và `git init` thật.
6. `docs/` chỉ sửa file `docs/ux-reviews/<vùng>.md` của bạn. Không commit. Báo cáo cuối (tiếng Việt, §8 brief): file, hành vi, test thật (số lượng + kết quả), screenshot/axe, điểm rubric, giới hạn, đề xuất.

## Truy vết
FR-01 → web-projects, web-actions; FR-07 → web-env; FR-09/10/13(config) → web-settings. UX gate cuối wave do `ui-ux-owner` duyệt.
