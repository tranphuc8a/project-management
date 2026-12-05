# 08 — UI/UX Governance: Design System, Track & Agent riêng

> Bổ sung sau review: UI/UX là tiêu chí nghiệm thu ngang hàng chức năng. Tài liệu này **ưu tiên hơn** §Tokens/Component trong `05-uiux-spec.md` và cột UI trong `02-architecture.md` nếu có mâu thuẫn.

## 1. Quyết định Design System: **Ant Design 6** (antd 6.7 + `@ant-design/icons`)

| Tiêu chí | Ant Design | Material (MUI 9) | Tailwind+Radix (đề xuất cũ) |
|---|---|---|---|
| Mật độ thông tin (dev tool/admin) | **Rất tốt** (compact algorithm) | Thấp (spacing rộng, cảm giác mobile) | Tùy tự làm |
| Bộ component sẵn cho bài toán | **Table ảo hóa, Tree, Form+validate, Splitter, Layout, Descriptions, Steps, Tag, Badge, Drawer, Notification, Tour, Segmented, Statistic, Timeline** | Thiếu Tree/Table nâng cao bản free (MUI X trả phí) | Phải tự xây hầu hết |
| Dark mode + theme token | **Có sẵn** (`darkAlgorithm`, `compactAlgorithm`, token + component token) | Có | Tự làm |
| Nhất quán thị giác | **Cao, 1 hệ duy nhất** | Cao | Dễ lệch |
| Rủi ro | Bundle lớn hơn (tree-shake được), look "enterprise" → cần tùy biến token để không generic | | Thời gian & rủi ro không nhất quán |

**Chọn Ant Design** vì dự án giống console quản trị mật độ cao (bảng, cây, form, cấu hình) và tiêu chí "nhất quán" được đảm bảo bởi thư viện. Tránh "generic CRUD look" bằng: bộ token riêng (§3), shell kiểu IDE, density compact, component chuyên biệt (terminal, graph, diff) bọc theo token chung.

**Không dùng** `@ant-design/pro-components` (chưa chắc tương thích antd 6; giữ ít dependency). Tailwind **bỏ**; style bằng antd token + CSS variables + `antd-style`/CSS modules cho phần tùy biến.

**Thành phần ngoài antd (phải bọc theo token):** xterm.js (terminal), `@xyflow/react` (workflow/dep graph), CodeMirror 6 (editor/diff), `ECharts` (sparkline/analytics), Command Palette (tự dựng từ `Modal`+`Input`+`List`).

**Dùng nguyên bản antd, không tự làm lại:** Layout/Menu, Table (virtual), Tree, Form, Tabs, Splitter (resizable panes), Drawer, Modal/confirm, Dropdown/ContextMenu, Tooltip, Notification/Message, Empty, Result, Skeleton, Statistic, Descriptions, Steps, Timeline, Tag/Badge, Segmented, Switch, Tour (onboarding).

## 2. Nguyên tắc UX bổ sung (chống "đẹp nhưng khó dùng")
1. **Task-first:** mỗi màn hình có "job to be done" + đường đi ngắn nhất (≤3 click cho Build/Run/Stop).
2. **Trạng thái luôn thấy được:** status dot + nhãn thống nhất cho Execution/Process/Service ở mọi nơi (1 component `StatusTag`).
3. **Không chặn người dùng:** tác vụ dài → bottom panel/ toast; không modal lồng nhau.
4. **Phòng lỗi trước khi sửa lỗi:** validate inline, preview "lệnh sẽ chạy", cảnh báo xung đột port trước khi start.
5. **Thao tác nguy hiểm:** ConfirmDialog nêu hệ quả cụ thể; hoàn tác (undo toast) khi có thể.
6. **Keyboard-first:** mọi hành động chính có phím tắt + trong Command Palette.
7. **Mật độ vừa phải:** compact mặc định, tùy chọn comfortable trong Settings.

## 3. Token riêng (ghi đè theme antd — nguồn sự thật duy nhất ở `apps/web/src/design-system/theme.ts`)
- Algorithm: `darkAlgorithm + compactAlgorithm` (mặc định), `defaultAlgorithm + compactAlgorithm` (light). Đổi theo OS + toggle.
- `colorPrimary #4c9aff` · `colorSuccess #3fb950` · `colorWarning #d29922` · `colorError #f85149` · `colorInfo #58a6ff` · `colorBgBase #0d1117` · `colorBgContainer #161b22` · `colorBorder #2d333b`.
- `borderRadius 6` · `fontSize 13` · `fontFamily Inter` · `fontFamilyCode "JetBrains Mono","Cascadia Code"` · `controlHeight 28` · `motionDurationMid 0.15s`.
- Component token: Table `cellPaddingBlock 6`, Menu `itemHeight 32`, Tabs `horizontalMargin`, Card chỉ dùng cho project card (không dùng card làm khung mọi thứ).
- Terminal/graph/diff đọc cùng token qua `theme.useToken()` → không lệch màu.
- Bản đồ màu trạng thái Execution (1 nơi duy nhất): Pending/Queued xám · Starting xanh nhạt · Running xanh lá (pulse) · Succeeded xanh đậm · Failed đỏ · Cancelled xám gạch · TimedOut cam.

## 4. Track UI/UX riêng + Agent chịu trách nhiệm

### 4.1 Agent: `ui-ux-owner` (định nghĩa tại `.claude/agents/ui-ux-owner.md`)
**Sở hữu:** `apps/web/src/design-system/**` (theme, tokens, component bọc), app shell, layout, điều hướng, command palette, a11y, và **UX gate** của mọi màn hình.
**Quyền:** viết/sửa code trong phạm vi trên; **review & chặn (veto)** màn hình của agent FE chức năng chưa đạt rubric §5.
**Không làm:** logic nghiệp vụ/backend/API.
**Công cụ & skill dùng:** `ant-design-react`, `ui-ux-pro-max`, `frontend-design`, `design-token`, `component-spec`, `dark-mode-design`, `loading-states`, `error-handling-ux`, `navigation-patterns`, `heuristic-evaluation`, `design-qa-checklist`, `data-visualization`, `playwright` (screenshot/luồng thật), `archify` (đọc trực tiếp từ `~/.agents/skills`).

### 4.2 Phân vai
| Vai | Trách nhiệm |
|---|---|
| `ui-ux-owner` | Design system, shell, mẫu màn hình (screen blueprint), review/gate |
| FE feature agent | Ghép logic + dữ liệu vào screen theo blueprint, chỉ dùng component DS |
| BE agent | API/engine |
| QA | E2E + a11y automation (axe) |

### 4.3 Phase UX (tách riêng, chèn vào roadmap)
- **UX-0 (trước Phase 1 code):** Design brief, thông tin kiến trúc (IA), user flow cho 5 luồng chính, wireframe 13 màn hình (ASCII/HTML), chốt token + theme, chọn typeface/icon. Deliverable: `docs/design/` (brief, IA, flows, wireframes, token table).
- **UX-1 (song song Phase 1):** Xây `design-system` + app shell + trang "Design System Gallery" (`/_ds`) hiển thị mọi component/state/theme; prototype clickable bằng dữ liệu giả cho Overview/Projects/Terminal Workspace để duyệt trước khi nối backend.
- **UX gate cuối mỗi phase (Phase 2–6):** review các màn hình mới theo rubric.
- **UX-7 (Phase 7):** polish, hiệu năng cảm nhận, a11y audit, motion, onboarding (`Tour`), empty states, copywriting (`ux-writing`).

## 5. Rubric UX nghiệm thu (điểm 1–5, mỗi tiêu chí ≥ 4, không tiêu chí nào ≤ 2)
1. Visual hierarchy · 2. Consistency với DS (không custom lệch) · 3. Task efficiency (số click/đường đi) · 4. Feedback & states (loading/empty/error/success/disabled) · 5. Prevention & recovery (confirm, undo, validate) · 6. Keyboard & a11y (focus, aria, contrast, axe 0 critical) · 7. Responsive/density (1280, 1024, 768) · 8. Performance cảm nhận (không freeze, skeleton, optimistic).
9. **i18n** (từ LR-I0): mọi chữ hiển thị qua từ điển `apps/web/src/i18n` (không hard-code), có bản `en` đủ khóa, thuật ngữ theo `docs/design/12-glossary.md`, ngày/số/dung lượng qua `i18n/format.ts`, `npm run check:i18n` không tăng.
Bằng chứng bắt buộc: screenshot dark+light, kết quả chạy luồng bằng Playwright, báo cáo axe, bảng điểm trong `docs/ux-reviews/<screen>.md`.

## 6. Ảnh hưởng tới Definition of Done
Một màn hình chỉ "Done" khi **UX gate = Pass** (rubric §5) *và* chức năng pass. `ui-ux-owner` có quyền từ chối đóng task.
