# UX gate — Wave 2b · web-settings (FR-09, FR-10, FR-13 cấu hình)

> Phạm vi: `/settings/{appearance,terminal,profiles,limits,retention,editors}` nối **API thật** (không mock). Rubric: `docs/08-ux-governance.md` §5 (mỗi tiêu chí ≥4, không tiêu chí nào ≤2). Người chấm: agent `web-settings` (tự chấm — người duyệt cuối là `ui-ux-owner`).
> Kết luận tự chấm: **PASS** (min = 4). Trang `shortcuts` giữ nguyên; `notifications`, `backup` vẫn là placeholder (ngoài phạm vi).

## 1. Ánh xạ section (không sửa `shell/navigation.tsx`)
| Route | Nội dung | API |
|---|---|---|
| `appearance` | Theme / mật độ / chuyển động, đồng bộ UI profile active | `GET /ui-profiles/active`, `PATCH /ui-profiles/:id` |
| `terminal` | Terminal profile (danh sách, phát hiện shell, CRUD, validate) | `/terminal-profiles*` |
| `profiles` | UI profile (danh sách, active nổi bật, kích hoạt, CRUD, export/import JSON) | `/ui-profiles*` |
| `limits` | maxConcurrentExecutions, scrollbackLines, killGraceMs | `GET/PUT /settings` |
| `retention` | logRetentionDays | `GET/PUT /settings` |
| `editors` | Editor ngoài (danh sách, phát hiện, CRUD, mở thử) | `/external-editors*` |

## 2. Bằng chứng
| Loại | Kết quả |
|---|---|
| Vitest (`--project web`) | **41 test** của vùng settings (limits 8 · terminal 10 · ui-profiles 9 · editors 7 · appearance-sync 7) + token-compliance 4: **45/45 pass**; fetch được stub bằng server giả trong `test/settings/fake-server.tsx`. |
| Playwright với server THẬT (`DWP_PORT=7804`, dữ liệu tạm, Chrome hệ thống) | **43/43 pass**: 5 luồng thật + 38 ảnh/axe. Luồng thật: phát hiện shell thật (cmd, Git Bash, PowerShell, WSL) → tạo → sửa → xóa; UI profile tạo/kích hoạt/export tải tệp/import tệp (trùng tên → đổi tên)/xóa; editor phát hiện + từ chối mã lạ + 412 xác nhận path ngoài project; Limits PUT/GET thật + reload; Appearance đồng bộ hai chiều với server. |
| Screenshot | 6 mục × 2 theme × 3 viewport = 36 + 4 ảnh trạng thái/dialog (drawer lỗi validate, 412, offline, lỗi tải) tại `apps/web/e2e/screenshots/settings/` (gitignored). |
| axe-core (wcag2a/aa/21a/21aa/22aa) | **0 vi phạm ở mọi mức** trên cả 36 trang (kể cả minor/moderate); thêm 0 critical/serious ở Drawer lỗi validate, hộp xác nhận 412 và trạng thái lỗi tải. |
| Tràn ngang | Vùng nội dung không tràn ngang ở 1280/1024/768 (assert trong spec). |
| Lint / typecheck | `eslint` sạch trên `screens/settings`, `api/profiles.ts`, `test/settings`, `e2e/settings.spec.ts`; `tsc` không có lỗi ở file của vùng (lỗi tồn tại ở `screens/environments` — vùng khác). |

## 3. Hành vi chính
- **Terminal profile:** bảng (tên + tag “Phát hiện” + loại shell, lệnh đầy đủ, phạm vi toàn cục/project, trạng thái Khả dụng/Không khả dụng kèm lý do “shell không còn”). “Phát hiện shell” → toast đếm profile mới, lần 2 không tạo trùng. Drawer: tên, loại, executable, args (tags), cwd, startup, env, font, theme, project liên kết. Validate inline bằng chính `CreateTerminalProfileInput` (contracts) trước khi gọi server; lỗi `issues` của server gắn vào đúng ô. **Cảnh báo env lưu plaintext** + link tới Environment profile (secret). Xóa qua ConfirmDialog (`?confirm=true`), profile “Phát hiện” cảnh báo sẽ được tạo lại.
- **UI profile:** profile active là panel nổi bật (viền trái primary + nền chọn + tag “Đang dùng”), có câu giải thích “không thể xóa” và **không có nút Xóa** (server cũng trả 409 — đã test). Kích hoạt 1 click; tạo (tuỳ chọn bắt đầu từ bản sao profile đang dùng); sửa tên + dữ liệu JSON có validate `UiProfileDataPatch`; xuất JSON tải tệp `ui-profile-<tên>.json`; nhập JSON (chọn tệp hoặc dán, kiểm tra `UiProfileExport` trước, xem trước, chọn `fail|rename`, 409 → gợi ý đổi tên).
- **Editor ngoài:** bảng + trạng thái khả dụng; phát hiện; thêm/sửa (mã lệnh lạ bị server từ chối hiện ngay dưới ô “Mã lệnh”); xóa có xác nhận. “Mở thử”: nhập path tuyệt đối → nếu server trả **412** hiện hộp xác nhận nói rõ “nằm ngoài các project đã đăng ký” kèm path, “Vẫn mở bằng …” gửi lại `confirm:true`; Hủy thì không gửi lại; lỗi khác (404…) hiện Alert trong hộp.
- **Appearance:** localStorage vẫn là nguồn khởi tạo (không nháy). Thay đổi áp dụng ngay, đẩy nền lên `data.preferences.appearance` của UI profile active sau debounce 400ms (giữ nguyên các preferences khác). Server đổi (hoặc đổi profile active) mà người dùng chưa đổi gì cục bộ → áp dụng giá trị server. **Người dùng đổi trước khi server trả về → giá trị cục bộ thắng và ghi đè server** (test riêng). Server lỗi → vẫn đổi được, hiện cảnh báo “Chỉ lưu trên máy này”. Không thêm field vào `AppSettings`.
- **Limits/Retention:** form bám `AppSettings`; chỉ PUT các trường đã đổi; trạng thái “Đã lưu” / “Có thay đổi chưa lưu (n)”; Lưu disabled khi không dirty/không hợp lệ/mất kết nối (kèm lý do); `Ctrl+S`; Hoàn tác; lỗi server giữ nguyên giá trị đã nhập; rời mục khi dirty → ConfirmDialog “Bỏ thay đổi chưa lưu?”; `beforeunload` khi dirty.
- Chung: skeleton khi tải, EmptyState có CTA, ErrorState có Thử lại, mọi thao tác ghi disabled khi mất kết nối (`useShellConnection`) kèm lý do, toast kết quả, 768px: menu mục thành `Select`.

## 4. Bảng điểm (1–5)
| # | Tiêu chí | Điểm | Ghi chú |
|---|---|---|---|
| 1 | Visual hierarchy | 4 | h1 20px → h2 section 16px → mô tả 12px secondary; active profile nổi bật bằng viền trái + nền chọn; thao tác chính (Thêm/Tạo) là primary duy nhất mỗi section. |
| 2 | Consistency với DS | 4 | Chỉ antd 6 + component DS (`PageHeader`, `StatusTag`, `EmptyState`, `ErrorState`, skeleton, `ConfirmDialog`, `KeyHint`, toast) + token/CSS var; không màu/px lệch lưới (token-compliance pass). `StatusTag kind="service"` dùng cho Khả dụng/Không khả dụng (nhãn tùy biến). |
| 3 | Task efficiency | 4 | Kích hoạt profile 1 click; phát hiện shell/editor 1 click; Ctrl+S lưu; Appearance không cần Lưu. Tạo terminal profile cần ≥3 trường (tên, executable, Lưu). |
| 4 | Feedback & states | 4 | Đủ loading/empty/error/disabled(lý do)/success cho cả 5 section; saved/dirty rõ; trạng thái đồng bộ giao diện (đã đồng bộ/đang đồng bộ/chỉ lưu cục bộ). |
| 5 | Prevention & recovery | 4 | Xóa luôn qua ConfirmDialog nêu hệ quả (+ cách khôi phục: xuất JSON); active không xóa được và được giải thích; 412 hỏi trước khi mở path lạ; rời form dirty hỏi lại; import báo trùng tên và gợi ý đổi tên. |
| 6 | Keyboard & a11y | 4 | axe 0/0/0/0; mọi control có label (nút icon có `aria-label` chứa tên đối tượng), icon trang trí `aria-hidden`; lỗi inline có `role=alert` + `aria-describedby`; Drawer/Modal của antd trap focus + Esc. Chưa kiểm với screen reader thật. |
| 7 | Responsive/density | 4 | 1280/1024/768 không tràn ngang; menu → Select ở 768; Drawer `max-width:100vw`; lưới env/font xếp 1 cột ở 768; bảng dùng ellipsis/wrap thay vì cuộn ngang. |
| 8 | Performance cảm nhận | 4 | Section tải dữ liệu song song, không layout shift ở skeleton; thay đổi Appearance áp dụng đồng bộ (không chờ server); debounce gộp nhiều thay đổi thành 1 PATCH. |

## 5. Lỗi tìm thấy khi chạy luồng thật & đã sửa
1. axe `link-in-text-block` (serious): link “Mở Environment profile” trong Alert chỉ khác màu → gạch chân.
2. axe `color-contrast` (serious): chữ `hint` (tertiary) trên nền chọn của panel active tụt ngưỡng AA → dùng secondary trong panel.
3. Debounce Appearance gửi 3 PATCH thay vì 1: effect dọn dẹp chạy lại mỗi lần đổi identity của `flush` và “xả” timer đang chờ → `flush` đọc qua ref, effect đăng ký/dọn dẹp chỉ chạy theo vòng đời.
4. Tên accessible của nút icon có chữ (“undo Hoàn tác…”) do `aria-label` mặc định của icon antd → thêm `aria-hidden` cho icon trong nút có nhãn chữ.
5. Test cũ ở `test/screens.test.tsx` kỳ vọng `/settings/limits` là placeholder → đổi sang `/settings/notifications` (placeholder còn lại); đây là sửa 1 dòng ngoài vùng, do mục `limits` nay là màn thật.

## 6. Khoảng trống / giới hạn
| # | Nội dung | Đề xuất |
|---|---|---|
| S1 | **Đồng bộ giao diện chỉ chạy khi mở Settings** (`useAppearanceSync` gắn ở `SettingsLayout`). Máy khác đổi UI profile sẽ chỉ được áp dụng khi mở Settings. | Gắn `useAppearanceSync` (export từ `screens/settings/useAppearanceSync.ts`) vào `AppShell`/`App` — 1 dòng, thuộc vùng shell. |
| S2 | Server: `DWP_DEV_UI_PORTS` lọc cổng bằng regex `/^d{2,5}$/` (thiếu `\`) nên **không bao giờ nhận cổng phụ** → mọi `POST /auth/session` và WS từ cổng 518x bị 403/4403. Brief Wave 2b dựa vào biến này. Đã chạy e2e bằng cấu hình vite tạm (ngoài repo) ghi đè `Origin` ở proxy. | Sửa `apps/server/src/config.ts` thành `/^\d{2,5}$/` (vùng server). |
| S3 | Server: tên UI profile duy nhất bằng `COLLATE NOCASE` của SQLite chỉ gập chữ ASCII — “e2e trình chiếu” và “E2E TRÌNH CHIẾU” được coi là khác nhau. | Chuẩn hóa tên bằng `toLocaleLowerCase()` ở service nếu cần chặt hơn. |
| S4 | List chỉ lấy 1 trang (`limit=200`, tối đa của API) — đủ cho Settings, chưa phân trang nếu >200 profile. | Chấp nhận. |
| S5 | `ConfirmDialog` (DS): truy vấn `getByRole('dialog', {name: <tiêu đề>})` không khớp (nghi thiếu `aria-labelledby` khi `title` là ReactNode) dù axe không báo lỗi. | `ui-ux-owner` cân nhắc `aria-labelledby` trỏ vào tiêu đề. |
| S6 | “Mở thử” thành công (khởi chạy IDE thật) không chạy trong e2e để tránh mở editor trên máy dev; đã cover bằng test đơn vị (stub fetch) và e2e cho nhánh 412 + lỗi server. | — |
| S7 | Không có `useBlocker` (MemoryRouter trong test không phải data router): chỉ chặn chuyển mục trong Settings và reload; điều hướng bằng sidebar khi dirty không hỏi. | Có thể bổ sung ở cấp shell. |
| S8 | Terminal › theme và font chỉ là trường cấu hình trong profile; chưa có UI chọn theme xterm/preset (wireframe “Terminal” còn cursor, copy-on-select, screen reader mode — `terminal-prefs.ts`). | Phase sau. |

## 7. Ngữ cảnh cho phiên sau (compact)
- File: `apps/web/src/screens/settings/{SettingsScreen,Appearance,TerminalProfiles,UiProfiles,ExternalEditors,LimitsForm,common,terminal-form,useAppearanceSync}.ts(x)` + `settings.module.css`; API: `apps/web/src/api/profiles.ts` (đã export ở `api/index.ts`); test `apps/web/test/settings/*`; e2e `apps/web/e2e/settings.spec.ts`.
- Chạy e2e: server `DWP_PORT=7804 DWP_DATA_DIR=<tmp> DWP_DEV_UI_PORTS=5184 npx tsx apps/server/src/main.ts`; vite từ `apps/web` (cần proxy ghi đè Origin chừng nào S2 chưa sửa); `DWP_WEB_PORT=5184 npx playwright test -c playwright.config.ts e2e/settings.spec.ts --workers=1`.
- Quy ước lưu giao diện: `UiProfile.data.preferences.appearance = { mode, density, motion }`.
