# UX gate — Wave 2b · Environment Manager (FR-07) + tab Env của Project Detail

> Phạm vi: `/environments`, `/environments/:profileId`, component `ProjectEnvTab` (tab `env` của `/projects/:id/env`). Dữ liệu THẬT (server `apps/server` + SQLite), không mock. Reviewer: agent `web-env` tự chấm theo `docs/08` §5; người duyệt cuối là `ui-ux-owner`.
> Kết luận tự chấm: **không tiêu chí nào < 4**; các khoảng trống còn lại ở mục 5.

## 1. Bằng chứng
| Loại | Kết quả | Vị trí |
|---|---|---|
| Vitest (`--project web`, từ cwd `C:/…` ổ hoa) | **73 test / 7 file pass** (+ `token-compliance` 4 test pass) | `apps/web/test/environments/**` |
| Playwright + Chrome hệ thống, **server thật** (`DWP_PORT=7803`, dữ liệu tạm, `DWP_DEV_UI_PORTS=5183`), `--workers=1`, DB mới | **30/30 pass** (13,3 phút) | `apps/web/e2e/environments.spec.ts` |
| Screenshot dark + light × 1280/1024/768 (vars, resolve, so sánh, lịch sử) + drawer Import/Export + modal Profile + popconfirm reveal + state rỗng/lỗi/offline | 40 ảnh PNG | `apps/web/e2e/screenshots/environments/` (gitignored) |
| axe-core wcag2a/2aa/21a/21aa/22aa | **0 vi phạm (mọi mức)** trên 34 trang/trạng thái; test chặn critical + serious, ghi json cả minor | `…/environments/axe-*.json` |
| Tràn ngang `#main-content` | 0px ở cả 3 viewport (assert trong e2e) | `environments.spec.ts` |
| typecheck / eslint | sạch cho `screens/environments`, `api/env-profiles.ts`, `test/environments`, `e2e/environments.spec.ts` | — |

Luồng thật đã chạy bằng trình duyệt (không chỉ render): tạo profile mặc định (idempotent, không nhân đôi); cây kế thừa; biến thừa kế "← base"/ghi đè cha/required thiếu; sửa tại chỗ + thêm biến + secret suy ra theo tên + **Ctrl+S**; xóa staged + Hoàn tác + **Del**; lưu bằng `PUT replace:true`; dirty guard khi đổi profile; Production cần xác nhận khi lưu; **reveal** (xác nhận nhẹ → `POST …/reveal` → hiện → ẩn tay / tự ẩn 10s → hiện lại gọi API lại); resolve 8 tầng với project+action thật (tầng 7 đọc `.env` thật, tầng 8 action override), missing, lọc theo tầng; so sánh; lịch sử; import dán + file JSON + dry-run + replace + lỗi parse; export mặc định, includeSecrets (xác nhận → tải file thật, kiểm nội dung file); xóa (bị khóa khi là mặc định của project, typed-confirm); tạo profile (lỗi trùng tên từ server, chặn vòng kế thừa); offline; Select/Drawer thay cho cây ở 1024/768; `/projects/:id/env` (đổi `default_env_id` qua PATCH).

### Bằng chứng "secret không lộ"
- **E2E (server thật):** secret gieo duy nhất theo run (`DbSecret-…`, `JwtSecret-…`, `NewSecret-…`). Quét toàn bộ `html` DOM, `localStorage`, `sessionStorage` và **body mọi response `/api/v1`** sau khi duyệt Biến → Resolve → So sánh → Lịch sử → profile cha: **không có plaintext**. Body `PUT /vars` không chứa `***`, không chứa secret cũ; secret không đổi chỉ gửi `{key}`. Sau khi lưu secret mới, giá trị biến mất khỏi DOM. Reveal: trước xác nhận chưa có request; DOM sạch trước/sau; hiện 10s rồi tự ẩn; mỗi lần hiện = 1 request (server audit). Export includeSecrets: nội dung không bao giờ vào DOM, chỉ vào file tải xuống.
- **Vitest:** `secret-leak.test.tsx` + `SecretVarCell.test.tsx` kiểm DOM, storage, **cache TanStack Query (query + mutation)**, request đã gửi; giá trị reveal không nằm trong cache; dry-run import chỉ trả khóa.

## 2. Bảng điểm (1–5)
| # | Tiêu chí | Điểm | Ghi chú |
|---|---|---|---|
| 1 | Visual hierarchy | 4 | h1 "Environments" 20px; tên profile h2 16px; Segmented 4 phần; 8 tầng ưu tiên là một dải thẻ có đánh số, tầng không áp dụng nét đứt kèm lý do; dòng thừa kế nền khác, ghi "← base" |
| 2 | Consistency với DS | 4 | Chỉ antd 6 + component DS (`SecretField`, `ConfirmDialog`, `PageHeader`, `EmptyState/ErrorState`, `TableSkeleton`, `KeyHint`, toast); token CSS (test token-compliance pass). Trừ điểm: `SecretVarCell` bọc `SecretField` bằng click DOM (xem G1) |
| 3 | Task efficiency | 4 | Sửa giá trị: 1 thao tác + Ctrl+S; thêm biến 1 click + gõ; `/environments` tự mở profile gần nhất; import: dán → xem trước → nhập (3 bước); reveal 2 click (cố ý: xác nhận + audit). Đổi profile mặc định của project 1 Select |
| 4 | Feedback & states | 4 | Skeleton đúng layout (cây + bảng), empty (CTA "Tạo profile mặc định"/"Import .env"; profile rỗng "Chưa có biến"), error có mã + Thử lại, disabled có lý do (offline, đang là mặc định của project), toast "Đã lưu N thay đổi" + ghi chú process đang chạy không bị ảnh hưởng, thanh "N thay đổi chưa lưu" |
| 5 | Prevention & recovery | 5 | Xóa biến là **staged** (Hoàn tác trước khi lưu); dirty guard khi đổi profile/đóng tab; Production luôn xác nhận; bỏ cờ secret xác nhận; xóa profile typed-confirm + nêu hệ quả (con thành độc lập) + khóa khi đang dùng; export kèm secret xác nhận cảnh báo (danger); không bao giờ gửi `***`; lỗi server giữ nguyên nháp; mọi lần lưu có bản trong Lịch sử |
| 6 | Keyboard & a11y | 4 | axe 0 vi phạm / 34 trang; Tree `role=tree`; bảng có `aria-label`; reveal `aria-pressed` + `aria-live` (từ DS); phím tắt Ctrl+S/Ctrl+Shift+V/Ctrl+E/Del; ladder là `ol` + nút `aria-pressed`; không dùng màu đơn lẻ (icon + nhãn). Khoảng trống G2, G3, G7 |
| 7 | Responsive/density | 4 | 1280: 2 pane (cây 288px, cuộn riêng + sticky); 1024: Select chọn profile; 768: nút "Profiles (N)" mở Drawer, ẩn cột Nguồn/Loại, ladder 2 cột; 0px tràn ngang ở cả 3 |
| 8 | Performance cảm nhận | 4 | Route lazy; panel resolve/compare/history chỉ tải khi mở tab; giá trị secret không đi qua cache; skeleton thay spinner. Chưa đo với >500 biến (bảng không virtualize, mỗi phím gõ render lại bảng — G4) |

## 3. Lỗi UX tìm được bằng chạy thật và đã sửa
1. Secret mới thêm **không tự gạt cờ khi gõ tên** (`…_TOKEN`) vì chỉ suy luận lúc tạo dòng → suy luận theo tên cho đến khi người dùng tự gạt.
2. `Bỏ cờ secret` + để trống giá trị sẽ gửi `value:''` và ghi đè giá trị bằng chuỗi rỗng → `valueTouched`: secret chỉ tính khi gõ khác rỗng; thêm test.
3. Cây profile làm dài cả trang khi có nhiều profile → cây cuộn riêng, `sticky`, nút "Profile mới" luôn thấy.
4. Chip "3–4 Profile" lặp lại nhiều lần ở cột "Đã ghi đè" → loại trùng.
5. `Select` có `allowClear` bị axe `target-size` (nút ✕ < 24px) → nới vùng bấm 24px.
6. Tag phạm vi dài ("Project fixture-api") tràn ô cây → rút gọn thành "Project"/"WS", tên đầy đủ ở tooltip.
7. Danh sách ảo của antd Select chỉ dựng ~8 dòng đầu → test phải gõ để lọc (ghi ở e2e `pick()`); người dùng thật có ô tìm trong Select (đã bật `showSearch`).
8. **Toast góc trên phải che nút header của PageHeader** (Import/Export/Tạo profile mặc định) và `pauseOnHover` giữ toast khi chuột còn ở đó → không bấm được nút ngay sau khi bấm "Tạo profile mặc định". Không sửa được ở vùng này (toast thuộc DS) — xem G5.

## 4. Quyết định thiết kế đáng nhớ
- **8 tầng ưu tiên** = 7 tầng của core, tầng `profile` tách thành "Profile cha (3)" và "Profile đang chọn (4)" theo `sourceDetail` so với `profileChain` (suy ra ở client, không đổi contract). Thẻ tầng cho biết vì sao đang trống ("Chọn action để tính tầng này"…); bấm thẻ lọc bảng theo tầng thắng.
- Chỉnh biến là **nháp trong bộ nhớ** (reducer thuần `varsModel.ts`, có test) → một lần "Lưu": chỉ gửi biến đổi; nếu có xóa thì một `PUT replace:true` (atomic, một dòng lịch sử) với biến không đổi chỉ `{key}`; xóa hết thì `DELETE` từng khóa.
- Secret không bao giờ có giá trị trong state/DOM trừ khi người dùng gõ hoặc reveal; reveal/export không đi qua TanStack Query (`revealEnvVar`/`exportEnvProfile` là hàm thuần).
- Dry-run import chỉ hiện khóa; bước "Nhập" chỉ bật sau khi xem trước và vô hiệu lại khi đổi nội dung/chế độ/đích.

## 5. Khoảng trống / giới hạn (ghi nhận, không chặn gate)
| # | Khoảng trống | Tiêu chí | Đề xuất |
|---|---|---|---|
| G1 | `SecretField` luôn khởi tạo ở trạng thái ẩn nên `SecretVarCell` phải tự bấm nút "Hiện" của nó sau khi lấy giá trị (hack DOM, có test) | 2 | DS thêm prop `defaultRevealed`/`onReveal` (ui-ux-owner) |
| G2 | Nút bị `disabled` (offline, đang dùng) không focus được; lý do chỉ có ở tooltip → đã thêm dòng chữ hiển thị cho trường hợp "đang là mặc định của project" nhưng offline chỉ ở tooltip + thanh trạng thái | 6 | Cân nhắc `aria-disabled` (G2 của UX-1) |
| G3 | `Ctrl+N` bị Chrome giữ (mở cửa sổ mới) nên không bắt được trong tab thường; đã có nút "+ Biến" | 3 | Đổi sang `Alt+N`/`Ctrl+Shift+K` ở UX-7 |
| G4 | Bảng biến chưa virtualize; mỗi phím gõ cập nhật reducer và render lại bảng (ổn đến vài trăm biến) | 8 | Tách dòng thành component memo / virtual table khi cần |
| G5 | Toast (DS) che nút của PageHeader và pause khi hover | 4 | DS đặt toast dưới PageHeader hoặc bottom-right; không `pauseOnHover` khi toast chỉ báo thành công |
| G6 | Không có API liệt kê workspace → ô "Mã workspace" (tầng 5–6) là chuỗi tự nhập; chưa có kéo-thả đổi profile cha trên cây (đổi cha qua modal Sửa) | 3 | Khi có `/workspaces` thì thay Input bằng Select |
| G7 | Chưa kiểm với screen reader thật (NVDA/VoiceOver), chỉ axe + cấu trúc ARIA | 6 | UX-7 |
| G8 | Không có "Hoàn tác" sau khi đã lưu (cần API khôi phục từ lịch sử); Lịch sử chỉ xem | 5 | Thêm `POST /:id/restore/:historyId` ở backend rồi nút "Khôi phục bản này" |
| G9 | Chặn xóa profile chỉ xét project dùng làm mặc định; chưa xét action (`envProfileId`), workspace, UI profile tham chiếu | 5 | Backend trả `usedBy` khi `DELETE` hoặc `GET /:id/usages` |
| G10 | Audit reveal/export chỉ được kiểm bằng test server (không có API đọc sự kiện để e2e xác nhận) | 5 | Khi có `GET /events` thì thêm assertion |

## 6. Ngữ cảnh cho phiên sau (compact)
- **File:** `apps/web/src/screens/environments/` — `EnvironmentsScreen.tsx` (màn + guard + drawer), `VarsPanel.tsx` (bảng biến, phím tắt, lưu), `varsModel.ts` (reducer/plan thuần), `SecretVarCell.tsx`, `ResolvedPanel.tsx` + `precedence.ts` (8 tầng), `ComparePanel.tsx`, `HistoryPanel.tsx`, `ImportDrawer.tsx`, `ExportDrawer.tsx`, `ProfileFormModal.tsx`, `ProfileTree.tsx`, `ProjectEnvTab.tsx` (đã cắm vào `screens/projects/detail-tabs.tsx`), `env.module.css`. API: `apps/web/src/api/env-profiles.ts` (hook + `revealEnvVar`/`exportEnvProfile` không cache), export từ `api/index.ts` bằng 1 dòng. Route trong `routes.tsx` (lazy).
- **Chạy lại:** server `DWP_PORT=7803 DWP_DATA_DIR=<tmp> DWP_DEV_UI_PORTS=5183 npx tsx apps/server/src/main.ts`; vite `DWP_API_PORT=7803 DWP_WEB_PORT=5183 npx vite --port 5183 --strictPort`; `DWP_WEB_PORT=5183 npx playwright test -c apps/web/playwright.config.ts environments.spec.ts --workers=1`; vitest `cd "C:/…" && npx vitest run --project web apps/web/test/environments`.
- **Lưu ý test:** trong jsdom antd đặt `id="test-id"` cho mọi `useId` nên `getByRole('dialog',{name})` không đáng tin → tìm theo text rồi `closest('[role=dialog]')`; Segmented ẩn radio bằng `pointer-events:none` → bấm vào `.ant-segmented-item-label`; Select antd chỉ dựng ~8 option đầu → gõ để lọc trước khi chọn.
- **Phím tắt chưa vào `shortcutDefs` của shell** (vùng ui-ux-owner): `Ctrl+S` lưu, `Ctrl+N` biến mới, `Ctrl+Shift+V` dán .env, `Ctrl+E` hiện secret dòng đang focus, `Del` xóa biến — nhóm "Environments".
