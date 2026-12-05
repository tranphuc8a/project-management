# 05 — Design Tokens (Ant Design 6, dark + light, compact)

> Nguồn sự thật khi code: `apps/web/src/design-system/theme.ts`. Tài liệu này là **đặc tả để duyệt** + giá trị đã kiểm contrast. Mọi màu/spacing trong component phải đến từ đây (qua `theme.useToken()` hoặc CSS variable `--ant-*` / `--dwp-*`). Tỉ lệ contrast tính bằng script WCAG 2.x (§11); chỉnh màu cho tới khi đạt AA.

## 0. Thay đổi so với `08 §3` / `05-uiux-spec §2` (cần duyệt)
| Mục | 08/05 ghi | Đề xuất | Lý do (đã đo) |
|---|---|---|---|
| `colorTextTertiary` (dark) | `--fg-2 #6e7681` | `#8b949e` | `#6e7681` / `#161b22` = 3.77:1 (<4.5). `#8b949e` = 5.62:1. `#6e7681` giữ làm **disabled** (được miễn) |
| `colorBorder` (dark) | `#2d333b` | Tách 2 token: **`colorBorder #6e7681`** (viền control: Input/Select/Button, 3.77:1) và **`colorBorderSecondary #2d333b`** (đường kẻ/ngăn trang trí, 1.36:1, miễn) | WCAG 1.4.11 yêu cầu ≥3:1 cho ranh giới control; `#2d333b` chỉ 1.36:1 |
| Button primary text (dark) | trắng mặc định antd | `#0d1117` (qua `colorTextLightSolid`/`Button.primaryColor`) | trắng/`#4c9aff` ≈ 2.9:1 (fail); `#0d1117`/`#4c9aff` = 6.64:1 |
| `running` | `#2ea043` | **Running `#56d364`**, **Succeeded `#3fb950`** | `#2ea043` trên tint chỉ 4.4:1; cần phân biệt Running (sáng, pulse) và Succeeded (đậm hơn) |
| Light mode | chưa định nghĩa | Bộ GitHub-light biến thể (§2) | cần cho dark+light đầy đủ |
| ANSI black (dark) | – | `#484f58` **ngoại lệ có chủ ý** (2.28:1 làm chữ) | dùng như nền; bật `minimumContrastRatio: 4.5` ở xterm để tự nâng khi làm chữ |

## 0b. Kết quả kiểm chứng UX-1 (đo trên antd 6.7.1 + Chrome thật; **đã sửa theo đây ở các mục bên dưới**)
| # | Điểm "chưa kiểm chứng" ở UX-0 | Kết quả | Hệ quả / sửa |
|---|---|---|---|
| 1 | `controlHeight` sau `compactAlgorithm` | **Sai giả định**: seed `controlHeight 28` + compact → **24**, `controlHeightSM` → 18, `controlHeightLG` → 30 | Đặt lại sau compact bằng thuật toán tuỳ biến `dwpAlgorithm` (`theme.ts`) → computed **28 / 24 / 32** (comfortable 32 / 28 / 40). Đã đo: button `size` mặc định/`small`/`large` = 28/24/32px trong `/_ds` |
| 2 | Cỡ chữ compact | **Sai giả định**: seed `fontSize 13` + compact → body **10px**, `fontSizeSM` 8 (compact lấy `fontSizeSM` của default làm cỡ gốc) | Cùng `dwpAlgorithm` ghi lại thang 11/12/13/14/16/20, `lineHeight` 1.5/1.4. Đã đo `body` = 13px |
| 3 | `colorPrimary`/`colorSuccess`/… (seed) | **Bị thuật toán biến đổi**: dark `colorPrimary #4c9aff` → render `#4486dc`; `token` KHÔNG ghi đè được seed sau thuật toán (antd xoá key seed khỏi `override`) | `dwpAlgorithm` gán lại `colorPrimary/Link/Success/Warning/Error/Info` ở bước cuối. Test `theme.test.ts` giữ cho màu hiển thị = bảng đã duyệt (nếu không, contrast Phụ lục A sẽ không còn đúng) |
| 4 | Tên token cấp component (§10) | Mọi tên trong bảng §10 đều hợp lệ (TypeScript `ThemeConfig` strict, `tsc` sạch). **Ngoại lệ**: Splitter **không có** `splitBarDraggingSize`; token thật là `splitBarSize`, `splitTriggerSize`, `splitBarDraggableSize` (+ `resizeSpinnerSize` đã deprecated) | §10 đã sửa |
| 5 | `cssVar: true` (§1) | antd 6 **luôn dùng CSS variables**; `cssVar` chỉ nhận object `{prefix, key}` → `cssVar: true` là lỗi kiểu | Bỏ khỏi `buildTheme`. Biến antd là `--ant-*` (đọc được: `--ant-color-primary`…); biến DWP là `--dwp-*` do `dwpCssVars()` sinh |
| 6 | Focus ring 2px | `lineWidthFocus` mặc định = `lineWidth*3` = 3; outline antd dùng `colorPrimaryBorder` (mặc định là tông nhạt) | Đặt `lineWidthFocus: 2` + `colorPrimaryBorder = colorPrimary`; CSS toàn cục `:focus-visible` 2px/offset 1px cho phần tử ngoài antd. Đã đo outline = 2px solid primary |
| 7 | `theme.ts` mẫu (§11) | Chạy được về cấu trúc nhưng thiếu `dwpAlgorithm`; mẫu giữ làm minh hoạ | **Nguồn thật là `apps/web/src/design-system/theme.ts`**; §11 chỉ để tham khảo |
| 8 | DOM của Tabs/Menu antd 6 | `Tabs`: `.ant-tabs-body-holder > .ant-tabs-body > .ant-tabs-content` (không còn `content-holder/tabpane`); Modal: `mask.closable` thay `maskClosable`; Alert `title` thay `message`; Drawer `size` thay `width`; Splitter `orientation` thay `layout`; notification `title`/`actions` thay `message`/`btn` | Code DS/shell dùng API mới (không cảnh báo deprecated) |
| 9 | Heading ≤20px, không dùng Card ngoài ProjectCard, mật độ | Đo bằng `e2e/tokens.spec.ts` (h1–h4 ≤20px ở 5 màn; `.ant-card` = 0 ngoài `/projects`) | Đạt |
| 10 | Tooltip (WP-F) | **Lỗi contrast**: antd lấy chữ tooltip = `colorTextLightSolid`; ở dark đó là `#0d1117` (dùng cho chữ trên nút primary) → chữ tối trên nền spotlight tối `#2d333b` (≈1.4:1). KeyHint trong tooltip cũng đọc màu của theme nên ở light bị chữ tối trên nền tooltip tối | Cặp màu riêng `palette.tooltipText/Muted/KbdBg/KbdBorder` (dark `#e6edf3`/`#b1bac4`/`#1c2128`/`#484f58`; light `#ffffff`/`#b1bac4`/`#32383f`/`#57606a`), gắn qua component token `Tooltip.colorTextLightSolid` + biến `--dwp-tooltip-*` (scope `.ant-tooltip` trong `global.css` đè `--dwp-text-secondary/tertiary`, `--dwp-bg-hover`, `--dwp-border-secondary`). Test `theme.test.ts` (≥4.5:1) + `e2e/shell-debt.spec.ts` (đo màu thật + axe khi tooltip mở) |

Script contrast chạy từ token thật: `npx tsx apps/web/scripts/contrast.mjs` (188 cặp, 0 FAIL, 1 ngoại lệ ANSI black dark) — thay cho script tạm ở scratchpad.

## 1. Thuật toán & chế độ
- Dark (mặc định): `theme.darkAlgorithm` + `theme.compactAlgorithm`. Light: `theme.defaultAlgorithm` + `theme.compactAlgorithm`.
- **Thứ tự thuật toán thực tế:** `[dark|default, (compact), dwpAlgorithm]` — `dwpAlgorithm` (trong `theme.ts`) chạy **cuối** để đặt lại thang chữ, chiều cao control và màu semantic (xem §0b #1–3).
- Comfortable (tùy chọn Settings): bỏ `compactAlgorithm`; `dwpAlgorithm` đặt body 14px, control 32/28/40.
- Mode: `system` (theo `prefers-color-scheme`) | `dark` | `light`; lưu localStorage (`dwp.ui.theme`). `ThemeProvider` đặt `<html data-theme data-density data-motion>` + toàn bộ `--dwp-*` (sinh từ `dwpCssVars`) trước khi render (không nháy).
- antd 6 luôn dùng CSS variables (không có `cssVar: true`); `hashed: false` (giảm kích thước class, debug dễ hơn).

## 2. Màu

### 2.1 Neutral / surface
| Token (antd) | Vai trò | Dark | Light |
|---|---|---|---|
| `colorBgBase` / `colorBgLayout` | nền app | `#0d1117` | `#f6f8fa` |
| `colorBgContainer` | panel, table, input nền | `#161b22` | `#ffffff` |
| `colorBgElevated` | popover, dropdown, modal | `#1c2128` | `#ffffff` |
| `colorBgSpotlight` | tooltip | `#2d333b` | `#1f2328` |
| hover (`colorFillTertiary`) | hover row/item | `#1f2630` | `#eef1f4` |
| `colorPrimaryBg` | selected row/menu item | `#1f2f45` (primary 16% trên container) | `#ebf3fc` (primary 8%) |
| `colorBorder` | viền control | `#6e7681` | `#848d97` |
| `colorBorderSecondary` | đường kẻ, ngăn | `#2d333b` | `#d0d7de` |
| `colorText` | chữ chính | `#e6edf3` | `#1f2328` |
| `colorTextSecondary` | chữ phụ | `#9da7b3` | `#4b5563` |
| `colorTextTertiary` | meta, caption | `#8b949e` | `#59636e` |
| `colorTextQuaternary`/disabled | disabled (miễn contrast) | `#6e7681` | `#8c959f` |
| `colorTextLightSolid` | chữ trên nền solid (primary/danger btn) | `#0d1117` | `#ffffff` |

### 2.2 Seed & semantic
| Token | Dark | Light | Ghi chú |
|---|---|---|---|
| `colorPrimary` | `#4c9aff` | `#0969da` | hover: dark `#79b3ff` / light `#0860c7`; active: dark `#3b87e6` / light `#0550ae` |
| `colorSuccess` | `#3fb950` | `#1a7f37` | |
| `colorWarning` | `#d29922` | `#8f5f00` | light hạ độ sáng để đạt AA trên tint |
| `colorError` | `#f85149` | `#cf222e` | |
| `colorInfo` | `#58a6ff` | `#0969da` | |
| `colorLink` | = primary | = primary | |
| Focus ring | `colorPrimary`, 2px, offset 1px (`controlOutline` 2px) | idem | ≥3:1 trên mọi nền (6.07–6.64:1 dark) |

Quy tắc: chữ trên nền tint = **cùng màu semantic** (đã đo đạt ≥4.5:1). Nền tint = màu semantic alpha **12% (dark)** / **7% (light)** trên `colorBgContainer`. Tag/Badge/Alert dùng công thức này (qua component token) để nhất quán.

### 2.3 Bản đồ trạng thái — **một nơi duy nhất** (`StatusTag`, graph node, Badge, dot, row border)

**Execution** (08 §3):
| State | Dark | Light | Icon (@ant-design/icons) | Hoạt ảnh | Nhãn |
|---|---|---|---|---|---|
| Pending | `#8b949e` | `#59636e` | `MinusCircleOutlined` | – | Chờ |
| Queued | `#8b949e` | `#59636e` | `HourglassOutlined` | – | Trong hàng đợi |
| Starting | `#79c0ff` | `#0969da` | `LoadingOutlined` (spin) | spin (tắt khi reduced-motion) | Đang khởi động |
| Running | `#56d364` | `#1a7f37` | dot đặc **pulse** | pulse 1.6s | Đang chạy |
| Succeeded | `#3fb950` | `#116329` | `CheckCircleFilled` | – | Thành công |
| Failed | `#f85149` | `#cf222e` | `CloseCircleFilled` | – | Thất bại |
| Cancelled | `#8b949e` | `#59636e` | `StopOutlined` + chữ gạch ngang | – | Đã hủy |
| TimedOut | `#f0883e` | `#bc4c00` | `FieldTimeOutlined` | – | Quá thời gian |

**Process:**
| State | Màu (dark/light) | Icon | Ghi chú |
|---|---|---|---|
| Starting | như Execution.Starting | `LoadingOutlined` | |
| Running | như Execution.Running | dot pulse | |
| Stopping | `warning` (`#d29922`/`#8f5f00`) | `LoadingOutlined` | |
| Stopped | `#8b949e`/`#59636e` | `PauseCircleOutlined` | |
| Exited (0) | như Succeeded | `CheckCircleFilled` | |
| Crashed (≠0) | như Failed | `CloseCircleFilled` | |
| Orphan | `warning` | `WarningFilled` | banner orphan |
| Unknown | `#8b949e`/`#59636e` | `QuestionCircleOutlined` | |

**Service (Workspace):**
| State | Màu | Icon |
|---|---|---|
| Stopped | neutral | `PauseCircleOutlined` |
| Starting (chờ readiness) | Starting | `LoadingOutlined` |
| Ready | Running | dot pulse + ✓ |
| Degraded/Unhealthy | warning | `ExclamationCircleFilled` |
| Failed | Failed | `CloseCircleFilled` |
| Blocked (phụ thuộc lỗi) | neutral, viền nét đứt | `LockOutlined` |

**Quy tắc a11y:** trạng thái = **icon + nhãn + màu** (không chỉ màu). Dấu hiệu độc lập với màu: hình dạng icon, gạch ngang (Cancelled), pulse (Running), nét đứt (Blocked).

Export dùng chung (không để component tự chọn màu):
```ts
export const statusTokens = { execution: {...}, process: {...}, service: {...} } // §10
```

## 3. Typography
| Token | Giá trị | Ghi chú |
|---|---|---|
| `fontFamily` | `Inter, "Segoe UI", system-ui, -apple-system, "Noto Sans", "Helvetica Neue", Arial, sans-serif` | Có fallback tiếng Việt (Segoe UI/Noto Sans hỗ trợ dấu) |
| `fontFamilyCode` | `"JetBrains Mono", "Cascadia Code", "Cascadia Mono", Consolas, "SFMono-Regular", monospace` | Terminal/output/PID/port/hash |
| `fontSize` (base) | **13** | Compact |
| Thang | **11** caption · **12** meta/table-small · **13** body · **14** subhead/tab · **16** h2 · **20** h1 | Heading ≤20px |
| `lineHeight` | 1.5 (body) · 1.4 (compact table) · 1.35 (heading) | |
| Weight | 400 body · 500 label/tab · 600 heading/tên project | Không dùng 700 |
| Code | 12–13px, `line-height 1.45`, `font-variant-ligatures: none` trong terminal/output | |
| Số | `font-variant-numeric: tabular-nums` cho CPU/RAM/duration/port/PID/line number | |
| Tracking | 0 (không letter-spacing) trừ section label 11px uppercase `0.04em` | |

Heading map: `h1` 20/28 (PageHeader title) · `h2` 16/24 (section) · `h3` 14/22 (subsection, 600) · caption/section-label 11/16.
Typeface: **Inter** (self-host `@fontsource/inter`, subset latin + latin-ext + vietnamese) và **JetBrains Mono** (`@fontsource/jetbrains-mono`) — không tải từ CDN (local-first). Hai font là dependency mới → cần duyệt (câu hỏi mở).
Icon: **`@ant-design/icons`** (outlined, 14–16px) cho UI; icon stack ngôn ngữ (Java/Node/…) dùng bộ SVG nhỏ nội bộ qua component `StackIcon`. *Khác `05-uiux-spec §2` (lucide)*: `08` ưu tiên antd, không thêm thư viện icon thứ hai.

## 4. Spacing, sizing
- Lưới **4px**: `sizeUnit 4`, `sizeStep 4`. Thang: 4 · 8 · 12 · 16 · 24 · 32 (`marginXXS 4`, `XS 8`, `SM 12`, `MD 16` ≡ `margin`, `LG 24`, `XL 32`).
- Padding mặc định: panel 12, PageHeader 8×16, table cell 6×8, card (project) 12, form item gap 12 (`marginLG` không dùng trong form compact).
- Layout: Header **40**, Sidebar **208/48**, Status bar **24**, Bottom panel mặc định 30% (min 120px), PageHeader ≈ 48. Detail panel (Splitter) mặc định 40%, min 320px.

## 5. Radius
`borderRadiusXS 2` (tag nhỏ, checkbox) · `borderRadiusSM 4` (control nhỏ, tag) · **`borderRadius 6`** (button/input/card) · `borderRadiusLG 8` (modal/drawer/popover). Không bo >8 (tránh “friendly app”).

## 6. Shadow & elevation
- Phẳng: `boxShadow: none`, phân tách bằng border (`colorBorderSecondary`).
- Chỉ popover/dropdown/modal/drawer/tooltip có shadow:
  - `boxShadowSecondary` dark: `0 8px 24px rgba(1,4,9,0.60), 0 0 0 1px #2d333b` (viền thay cho glow)
  - light: `0 8px 24px rgba(31,35,40,0.15)`
- Không glow, không gradient (anti-pattern, brief §6).

## 7. Control size (compact)
| Size | Cao | Dùng |
|---|---|---|
| `controlHeightSM` | **24** | table row action, toolbar trong panel, chip, input trong bảng |
| `controlHeight` (mặc định) | **28** | button/input/select chuẩn |
| `controlHeightLG` | **32** | CTA đơn lẻ (Import), Command Palette input (36 riêng) |
| Menu item | 32 | sidebar |
| Table row | 32 (cellPaddingBlock 6) / small 28 | |
| Tab | 32 (small), 28 (bottom panel) | |
Lưu ý kỹ thuật (**đã kiểm chứng ở UX-1**): `compactAlgorithm` thuần cho `controlHeight` 24 và `fontSize` 10 → bắt buộc `dwpAlgorithm`; giá trị computed hiện hiển thị ở `/_ds › Typography` và được test (`theme.test.ts`, `e2e/tokens.spec.ts`).
Hit target: ≥24×24 (WCAG 2.2 AA 2.5.8) — mọi icon button tối thiểu 24px.

## 8. Motion
| Token | Giá trị |
|---|---|
| `motionDurationFast` | 0.1s (hover, press) |
| `motionDurationMid` | **0.15s** (08) (tab, popover, drawer) |
| `motionDurationSlow` | 0.25s (panel resize snap, modal) |
| `motionEaseOut` | `cubic-bezier(0.2, 0, 0, 1)` (vào) · `motionEaseInOut` `cubic-bezier(0.4, 0, 0.2, 1)` |
| Pulse (Running dot) | `box-shadow` ring 0→6px alpha .4→0, 1.6s ease-out infinite |
| Quy tắc | Chỉ animate `opacity`/`transform`; không animate layout của bảng/output; `prefers-reduced-motion: reduce` → `motion: false` (antd `ConfigProvider theme.token.motion=false`) + tắt pulse/spin (thay bằng dot tĩnh + nhãn) |

## 9. Terminal / Output ANSI palette (xterm.js + OutputViewer, đọc từ cùng token)
Nền terminal = `colorBgBase` (dark) / `colorBgContainer` (light); chữ = `colorText`. Cursor = `colorPrimary`. Selection = primary alpha 35%.

| ANSI | Tên | Dark | Light |
|---|---|---|---|
| 0 | black | `#484f58` *(ngoại lệ, xem §0)* | `#24292f` |
| 1 | red | `#ff7b72` | `#cf222e` |
| 2 | green | `#3fb950` | `#116329` |
| 3 | yellow | `#d29922` | `#7d4e00` |
| 4 | blue | `#58a6ff` | `#0969da` |
| 5 | magenta | `#bc8cff` | `#8250df` |
| 6 | cyan | `#39c5cf` | `#1b7c83` |
| 7 | white | `#b1bac4` | `#57606a` |
| 8 | bright black | `#7d8590` | `#6e7781` |
| 9 | bright red | `#ffa198` | `#a40e26` |
| 10 | bright green | `#56d364` | `#1a7f37` |
| 11 | bright yellow | `#e3b341` | `#633c01` |
| 12 | bright blue | `#79c0ff` | `#0550ae` |
| 13 | bright magenta | `#d2a8ff` | `#6639ba` |
| 14 | bright cyan | `#56d4dd` | `#2a7d8c` |
| 15 | bright white | `#f0f6fc` | `#424a53` |
(Light “white/bright white” cố ý tối: nền sáng nên “trắng” sẽ vô hình — cách GitHub/VS Code light xử lý.)

Cấu hình xterm bắt buộc: `minimumContrastRatio: 4.5`, `allowProposedApi` theo nhu cầu, `fontFamily = fontFamilyCode`, `fontSize 13`, `lineHeight 1.2`, `scrollback 10000`. OutputViewer highlight: dòng `error` nền `colorError` 12% + gutter `✖`; `warn` 12% vàng; `info` không nền; search match nền `#d29922` 40% (dark) / `#fff8c5`+viền (light), match hiện tại viền 2px `colorPrimary`.
Contrast đã đo: mọi màu ANSI 1–15 ≥4.5:1 trên nền terminal (cả dark và light); ANSI 0 dark là ngoại lệ — xem Phụ lục.

## 10. Component token chính (antd `components`)
| Component | Token | Dark/Light | Lý do |
|---|---|---|---|
| Layout | `headerHeight 40`, `headerPadding 0 12px`, `headerBg = colorBgContainer`, `siderBg = colorBgContainer`, `bodyBg = colorBgLayout` | cùng | Shell IDE |
| Menu | `itemHeight 32`, `itemMarginInline 4`, `itemBorderRadius 4`, `iconSize 16`, `itemSelectedBg = colorPrimaryBg`, `itemSelectedColor = colorPrimary`, `activeBarBorderWidth 0` | | Sidebar gọn; thanh active 2px vẽ riêng bằng `::before` đọc `colorPrimary` |
| Table | `cellPaddingBlock 6`, `cellPaddingInline 8`, `cellPaddingBlockSM 4`, `headerBg = transparent`, `headerColor = colorTextSecondary`, `rowHoverBg = hover`, `borderColor = colorBorderSecondary`, `headerSplitColor = transparent` | | Mật độ cao, ít khung |
| Tabs | `horizontalMargin 0 0 0 0`, `horizontalItemPadding 6px 12px`, `titleFontSize 13`, `inkBarColor = colorPrimary` | | Tab gọn |
| Card | `bodyPadding 12`, `headerHeight 36`, `boxShadow none`, `borderRadiusLG 6`, `headerBg transparent` | | **Chỉ project card** |
| Button | `defaultShadow none`, `primaryShadow none`, `dangerShadow none`, `primaryColor` (dark `#0d1117`), `paddingInlineSM 8`, `fontWeight 500` | | Phẳng; contrast nút primary |
| Tag | `defaultBg = tint`, `defaultColor = text status`, `borderRadiusSM 4`, `lineHeight 18`, `fontSizeSM 11` | | StatusTag nền tint |
| Input/Select | `activeShadow = 0 0 0 2px primary 25%`, `paddingInline 8` | | Focus rõ |
| Splitter | `splitBarSize 1`, `splitTriggerSize 8`, `splitBarDraggableSize 24` (**không có** `splitBarDraggingSize` — đã kiểm chứng) | | VS Code panel |
| Drawer / Modal | `Modal.contentBg = colorBgElevated`, `Modal.titleFontSize 14`, `Drawer.padding 12` | | |
| Statistic | `titleFontSize 12`, `contentFontSize 20` | | Overview stat row (≤20px) |
| Alert | `withDescriptionPadding 8 12`, `defaultPadding 4 12` | | Inline compact |
| Tooltip | `colorBgSpotlight`, `colorTextLightSolid = palette.tooltipText` | dark `#e6edf3` / light `#ffffff` | Chữ tooltip đủ contrast trên nền spotlight (xem §0b #10) |
| Tree | `titleHeight 24`, `nodeHoverBg = hover`, `nodeSelectedBg = colorPrimaryBg` | | |
| Segmented | `itemSelectedBg = colorBgElevated` (dark) | | |
| Typography | `titleMarginBottom 0` | | |
> Tên token cấp component phải **xác minh với antd 6.x thực tế** ở UX-1 (`/_ds` làm nơi kiểm chứng); thay đổi tên chỉ sửa ở `theme.ts`.

Token tuỳ biến ngoài antd (`--dwp-*`): `--dwp-status-{execution,process,service}-{state}` (màu + tint), `--dwp-terminal-*` (ANSI, selection, cursor), `--dwp-gutter-width`, `--dwp-panel-min`, `--dwp-focus-ring`. Được sinh từ cùng object `dwpTokens` (không hardcode trong CSS).

## 11. Mẫu `theme.ts` (minh họa — **nguồn thật: `apps/web/src/design-system/theme.ts`**, xem §0b #7)
> Mẫu dưới thiếu `dwpAlgorithm` (bắt buộc, §0b), còn dùng `cssVar: true` (lỗi kiểu ở antd 6) và tên token Splitter cũ. Giữ nguyên để so sánh với bản đã kiểm chứng.
```ts
// apps/web/src/design-system/theme.ts  (illustrative — nguồn sự thật khi code)
import { theme, type ThemeConfig } from 'antd';

export type Mode = 'dark' | 'light';
export type Density = 'compact' | 'comfortable';

const common = {
  fontFamily: 'Inter, "Segoe UI", system-ui, -apple-system, "Noto Sans", Arial, sans-serif',
  fontFamilyCode: '"JetBrains Mono", "Cascadia Code", "Cascadia Mono", Consolas, monospace',
  fontSize: 13,
  borderRadius: 6, borderRadiusSM: 4, borderRadiusLG: 8, borderRadiusXS: 2,
  controlHeight: 28, controlHeightSM: 24, controlHeightLG: 32,
  sizeUnit: 4, sizeStep: 4,
  motionDurationFast: '0.1s', motionDurationMid: '0.15s', motionDurationSlow: '0.25s',
  boxShadow: 'none', wireframe: false,
};

const palette = {
  dark: {
    colorPrimary: '#4c9aff', colorSuccess: '#3fb950', colorWarning: '#d29922',
    colorError: '#f85149', colorInfo: '#58a6ff',
    colorBgBase: '#0d1117', colorBgLayout: '#0d1117', colorBgContainer: '#161b22',
    colorBgElevated: '#1c2128', colorBgSpotlight: '#2d333b',
    colorText: '#e6edf3', colorTextSecondary: '#9da7b3',
    colorTextTertiary: '#8b949e', colorTextQuaternary: '#6e7681',
    colorBorder: '#6e7681', colorBorderSecondary: '#2d333b',
    colorTextLightSolid: '#0d1117',
    boxShadowSecondary: '0 8px 24px rgba(1,4,9,.60), 0 0 0 1px #2d333b',
  },
  light: {
    colorPrimary: '#0969da', colorSuccess: '#1a7f37', colorWarning: '#8f5f00',
    colorError: '#cf222e', colorInfo: '#0969da',
    colorBgBase: '#f6f8fa', colorBgLayout: '#f6f8fa', colorBgContainer: '#ffffff',
    colorBgElevated: '#ffffff', colorBgSpotlight: '#1f2328',
    colorText: '#1f2328', colorTextSecondary: '#4b5563',
    colorTextTertiary: '#59636e', colorTextQuaternary: '#8c959f',
    colorBorder: '#848d97', colorBorderSecondary: '#d0d7de',
    colorTextLightSolid: '#ffffff',
    boxShadowSecondary: '0 8px 24px rgba(31,35,40,.15)',
  },
} as const;

/** Trạng thái: nguồn duy nhất cho StatusTag / DepGraph / OutputViewer / Badge. */
export const statusTokens = {
  dark: {
    execution: {
      Pending:   { color: '#8b949e', icon: 'MinusCircleOutlined' },
      Queued:    { color: '#8b949e', icon: 'HourglassOutlined' },
      Starting:  { color: '#79c0ff', icon: 'LoadingOutlined', spin: true },
      Running:   { color: '#56d364', pulse: true },
      Succeeded: { color: '#3fb950', icon: 'CheckCircleFilled' },
      Failed:    { color: '#f85149', icon: 'CloseCircleFilled' },
      Cancelled: { color: '#8b949e', icon: 'StopOutlined', strike: true },
      TimedOut:  { color: '#f0883e', icon: 'FieldTimeOutlined' },
    },
    tintAlpha: 0.12,
  },
  light: {
    execution: {
      Pending:   { color: '#59636e', icon: 'MinusCircleOutlined' },
      Queued:    { color: '#59636e', icon: 'HourglassOutlined' },
      Starting:  { color: '#0969da', icon: 'LoadingOutlined', spin: true },
      Running:   { color: '#1a7f37', pulse: true },
      Succeeded: { color: '#116329', icon: 'CheckCircleFilled' },
      Failed:    { color: '#cf222e', icon: 'CloseCircleFilled' },
      Cancelled: { color: '#59636e', icon: 'StopOutlined', strike: true },
      TimedOut:  { color: '#bc4c00', icon: 'FieldTimeOutlined' },
    },
    tintAlpha: 0.07,
  },
} as const;

export const terminalTheme = (mode: Mode) => ({
  dark: {
    background: '#0d1117', foreground: '#e6edf3', cursor: '#4c9aff',
    selectionBackground: 'rgba(76,154,255,.35)',
    black: '#484f58', red: '#ff7b72', green: '#3fb950', yellow: '#d29922',
    blue: '#58a6ff', magenta: '#bc8cff', cyan: '#39c5cf', white: '#b1bac4',
    brightBlack: '#7d8590', brightRed: '#ffa198', brightGreen: '#56d364',
    brightYellow: '#e3b341', brightBlue: '#79c0ff', brightMagenta: '#d2a8ff',
    brightCyan: '#56d4dd', brightWhite: '#f0f6fc',
  },
  light: { /* theo bảng §9, nền #ffffff, cursor #0969da */ },
}[mode]);
// Thực tế: component không import trực tiếp màu; đọc qua useDwpToken() = theme.useToken() + statusTokens[mode].

export function buildTheme(mode: Mode, density: Density = 'compact', reducedMotion = false): ThemeConfig {
  const algorithm = [
    mode === 'dark' ? theme.darkAlgorithm : theme.defaultAlgorithm,
    ...(density === 'compact' ? [theme.compactAlgorithm] : []),
  ];
  const p = palette[mode];
  return {
    algorithm,
    cssVar: true,
    hashed: false,
    token: { ...common, ...p, motion: !reducedMotion },
    components: {
      Layout:   { headerHeight: 40, headerPadding: '0 12px', headerBg: p.colorBgContainer,
                  siderBg: p.colorBgContainer, bodyBg: p.colorBgLayout },
      Menu:     { itemHeight: 32, itemMarginInline: 4, itemBorderRadius: 4, iconSize: 16 },
      Table:    { cellPaddingBlock: 6, cellPaddingInline: 8, cellPaddingBlockSM: 4,
                  headerBg: 'transparent', headerSplitColor: 'transparent',
                  borderColor: p.colorBorderSecondary },
      Tabs:     { horizontalItemPadding: '6px 12px', titleFontSize: 13 },
      Card:     { bodyPadding: 12, headerHeight: 36, boxShadow: 'none' },
      Button:   { defaultShadow: 'none', primaryShadow: 'none', dangerShadow: 'none',
                  primaryColor: p.colorTextLightSolid, fontWeight: 500 },
      Tag:      { borderRadiusSM: 4, fontSizeSM: 11 },
      Splitter: { splitBarSize: 1, splitTriggerSize: 8 },
      Statistic:{ titleFontSize: 12, contentFontSize: 20 },
      Tree:     { titleHeight: 24 },
    },
  };
}
// <ConfigProvider theme={buildTheme(mode, density, reducedMotion)}><App/></ConfigProvider>
```

## 12. Quy tắc dùng token (để lint/review)
1. Không hex/rgb/px màu trong `*.tsx`/`*.css` ngoài `design-system/theme.ts` (kiểm bằng grep/ESLint rule ở UX-1).
2. Spacing chỉ từ thang 4/8/12/16/24/32 (token `padding*`/`margin*` hoặc CSS var); không giá trị lẻ.
3. Thư viện ngoài (xterm/xyflow/CodeMirror/ECharts) gọi `useDwpToken()`; đổi theme → cập nhật live (xterm: `term.options.theme = …`).
4. Màu trạng thái chỉ lấy từ `statusTokens`; không dùng `colorSuccess/Error` trực tiếp cho state của Execution/Process/Service.
5. Mỗi token mới phải có hàng trong `/_ds` (swatch + contrast).

---
# Phụ lục A — Kết quả contrast WCAG 2.x (đo thật)

Phương pháp: luminance tương đối sRGB (`L = 0.2126R + 0.7152G + 0.0722B`, gamma-decoded); tỉ lệ `(L1+0.05)/(L2+0.05)`. Ngưỡng: chữ thường **4.5:1** (AA); non-text/UI (viền control, focus ring) **3:1** (WCAG 1.4.11). Nền tint = màu semantic alpha-composite trên `colorBgContainer` (12% dark / 7% light). Script: `apps/web/scripts/contrast.mjs` (đọc token thật từ `theme.ts`; chạy `npx tsx apps/web/scripts/contrast.mjs` hoặc thêm `md`).

**Tổng kết: 128 cặp, 127 PASS, 1 ngoại lệ có chủ ý** (ANSI 0 black dark = 2.28:1, được xử lý bằng xterm `minimumContrastRatio: 4.5`; chữ sáng `#e6edf3` trên nền ANSI-black `#484f58` = 7.01:1).

Đã chỉnh để đạt AA (trước → sau):
- Dark `colorTextTertiary` `#6e7681`(3.77) → `#8b949e`(5.62).
- Execution Running dark `#2ea043` (trên tint 4.4) → `#56d364` (7.13); Succeeded dark → `#3fb950` (5.63).
- Light warning `#9a6700` (4.17 trên tint) → `#8f5f00`; light tint alpha 12% → 7%; selected light 12% → 8%.
- ANSI brBlack dark `#6e7681`(4.12) → `#7d8590`(5.07); ANSI brCyan light `#3192aa`(3.61) → `#2a7d8c`(4.76).
- Primary button dark: chữ trắng (~2.9) → `#0d1117` (6.64).

Miễn contrast (ghi nhận): disabled text (dark `#6e7681` 3.77, light `#8c959f` 3.04), đường kẻ trang trí `colorBorderSecondary` (dark 1.36), placeholder dùng `colorTextTertiary` (đạt).


## Bảng chi tiết (sinh tự động)

### dark
| Cặp | fg | bg | Tỉ lệ | Ngưỡng | Kết quả |
|---|---|---|---|---|---|
| text.primary / bg.base | `#e6edf3` | `#0d1117` | 16.02:1 | 4.5:1 | PASS |
| text.primary / bg.container | `#e6edf3` | `#161b22` | 14.64:1 | 4.5:1 | PASS |
| text.primary / bg.elevated | `#e6edf3` | `#1c2128` | 13.7:1 | 4.5:1 | PASS |
| text.secondary / bg.container | `#9da7b3` | `#161b22` | 7.09:1 | 4.5:1 | PASS |
| text.secondary / bg.base | `#9da7b3` | `#0d1117` | 7.76:1 | 4.5:1 | PASS |
| text.tertiary / bg.container | `#8b949e` | `#161b22` | 5.62:1 | 4.5:1 | PASS |
| text.tertiary / bg.base | `#8b949e` | `#0d1117` | 6.15:1 | 4.5:1 | PASS |
| text.primary / bg.hover | `#e6edf3` | `#1f2630` | 12.9:1 | 4.5:1 | PASS |
| text.secondary / bg.hover | `#9da7b3` | `#1f2630` | 6.25:1 | 4.5:1 | PASS |
| text.primary / bg.selected | `#e6edf3` | `#1f2f45` | 11.46:1 | 4.5:1 | PASS |
| link primary / bg.container | `#4c9aff` | `#161b22` | 6.07:1 | 4.5:1 | PASS |
| link primary / bg.base | `#4c9aff` | `#0d1117` | 6.64:1 | 4.5:1 | PASS |
| link primary / bg.selected | `#4c9aff` | `#1f2f45` | 4.75:1 | 4.5:1 | PASS |
| Button primary: text / primary bg | `#0d1117` | `#4c9aff` | 6.64:1 | 4.5:1 | PASS |
| focus ring primary / bg.container (UI 3:1) | `#4c9aff` | `#161b22` | 6.07:1 | 3:1 | PASS |
| focus ring primary / bg.base (UI 3:1) | `#4c9aff` | `#0d1117` | 6.64:1 | 3:1 | PASS |
| control border / bg.container (UI 3:1) | `#6e7681` | `#161b22` | 3.77:1 | 3:1 | PASS |
| control border / bg.base (UI 3:1) | `#6e7681` | `#0d1117` | 4.12:1 | 3:1 | PASS |
| decorative border / bg.container (info) | `#2d333b` | `#161b22` | 1.36:1 | – | info |
| semantic success / bg.container | `#3fb950` | `#161b22` | 6.81:1 | 4.5:1 | PASS |
| semantic success / bg.base | `#3fb950` | `#0d1117` | 7.45:1 | 4.5:1 | PASS |
| semantic success / tag tint on container (#1b2e28) | `#3fb950` | `#1b2e28` | 5.63:1 | 4.5:1 | PASS |
| semantic warning / bg.container | `#d29922` | `#161b22` | 6.85:1 | 4.5:1 | PASS |
| semantic warning / bg.base | `#d29922` | `#0d1117` | 7.5:1 | 4.5:1 | PASS |
| semantic warning / tag tint on container (#2d2a22) | `#d29922` | `#2d2a22` | 5.68:1 | 4.5:1 | PASS |
| semantic error / bg.container | `#f85149` | `#161b22` | 5.16:1 | 4.5:1 | PASS |
| semantic error / bg.base | `#f85149` | `#0d1117` | 5.65:1 | 4.5:1 | PASS |
| semantic error / tag tint on container (#312127) | `#f85149` | `#312127` | 4.55:1 | 4.5:1 | PASS |
| semantic info / bg.container | `#58a6ff` | `#161b22` | 6.85:1 | 4.5:1 | PASS |
| semantic info / bg.base | `#58a6ff` | `#0d1117` | 7.49:1 | 4.5:1 | PASS |
| semantic info / tag tint on container (#1e2c3d) | `#58a6ff` | `#1e2c3d` | 5.61:1 | 4.5:1 | PASS |
| Execution Pending / container | `#8b949e` | `#161b22` | 5.62:1 | 4.5:1 | PASS |
| Execution Pending / tint (#242a31) | `#8b949e` | `#242a31` | 4.71:1 | 4.5:1 | PASS |
| Execution Queued / container | `#8b949e` | `#161b22` | 5.62:1 | 4.5:1 | PASS |
| Execution Queued / tint (#242a31) | `#8b949e` | `#242a31` | 4.71:1 | 4.5:1 | PASS |
| Execution Starting / container | `#79c0ff` | `#161b22` | 8.89:1 | 4.5:1 | PASS |
| Execution Starting / tint (#222f3d) | `#79c0ff` | `#222f3d` | 7:1 | 4.5:1 | PASS |
| Execution Running / container | `#56d364` | `#161b22` | 8.98:1 | 4.5:1 | PASS |
| Execution Running / tint (#1e312a) | `#56d364` | `#1e312a` | 7.13:1 | 4.5:1 | PASS |
| Execution Succeeded / container | `#3fb950` | `#161b22` | 6.81:1 | 4.5:1 | PASS |
| Execution Succeeded / tint (#1b2e28) | `#3fb950` | `#1b2e28` | 5.63:1 | 4.5:1 | PASS |
| Execution Failed / container | `#f85149` | `#161b22` | 5.16:1 | 4.5:1 | PASS |
| Execution Failed / tint (#312127) | `#f85149` | `#312127` | 4.55:1 | 4.5:1 | PASS |
| Execution Cancelled / container | `#8b949e` | `#161b22` | 5.62:1 | 4.5:1 | PASS |
| Execution Cancelled / tint (#242a31) | `#8b949e` | `#242a31` | 4.71:1 | 4.5:1 | PASS |
| Execution TimedOut / container | `#f0883e` | `#161b22` | 6.83:1 | 4.5:1 | PASS |
| Execution TimedOut / tint (#302825) | `#f0883e` | `#302825` | 5.7:1 | 4.5:1 | PASS |
| terminal fg / terminal bg | `#e6edf3` | `#0d1117` | 16.02:1 | 4.5:1 | PASS |
| ANSI 0 black / term bg | `#484f58` | `#0d1117` | 2.28:1 | 4.5:1 | FAIL |
| ANSI 1 red / term bg | `#ff7b72` | `#0d1117` | 7.51:1 | 4.5:1 | PASS |
| ANSI 2 green / term bg | `#3fb950` | `#0d1117` | 7.45:1 | 4.5:1 | PASS |
| ANSI 3 yellow / term bg | `#d29922` | `#0d1117` | 7.5:1 | 4.5:1 | PASS |
| ANSI 4 blue / term bg | `#58a6ff` | `#0d1117` | 7.49:1 | 4.5:1 | PASS |
| ANSI 5 magenta / term bg | `#bc8cff` | `#0d1117` | 7.51:1 | 4.5:1 | PASS |
| ANSI 6 cyan / term bg | `#39c5cf` | `#0d1117` | 9.07:1 | 4.5:1 | PASS |
| ANSI 7 white / term bg | `#b1bac4` | `#0d1117` | 9.63:1 | 4.5:1 | PASS |
| ANSI 8 brBlack / term bg | `#7d8590` | `#0d1117` | 5.07:1 | 4.5:1 | PASS |
| ANSI 9 brRed / term bg | `#ffa198` | `#0d1117` | 9.74:1 | 4.5:1 | PASS |
| ANSI 10 brGreen / term bg | `#56d364` | `#0d1117` | 9.82:1 | 4.5:1 | PASS |
| ANSI 11 brYellow / term bg | `#e3b341` | `#0d1117` | 9.72:1 | 4.5:1 | PASS |
| ANSI 12 brBlue / term bg | `#79c0ff` | `#0d1117` | 9.73:1 | 4.5:1 | PASS |
| ANSI 13 brMagenta / term bg | `#d2a8ff` | `#0d1117` | 9.72:1 | 4.5:1 | PASS |
| ANSI 14 brCyan / term bg | `#56d4dd` | `#0d1117` | 10.69:1 | 4.5:1 | PASS |
| ANSI 15 brWhite / term bg | `#f0f6fc` | `#0d1117` | 17.39:1 | 4.5:1 | PASS |

### light
| Cặp | fg | bg | Tỉ lệ | Ngưỡng | Kết quả |
|---|---|---|---|---|---|
| text.primary / bg.base | `#1f2328` | `#f6f8fa` | 14.84:1 | 4.5:1 | PASS |
| text.primary / bg.container | `#1f2328` | `#ffffff` | 15.8:1 | 4.5:1 | PASS |
| text.primary / bg.elevated | `#1f2328` | `#ffffff` | 15.8:1 | 4.5:1 | PASS |
| text.secondary / bg.container | `#4b5563` | `#ffffff` | 7.56:1 | 4.5:1 | PASS |
| text.secondary / bg.base | `#4b5563` | `#f6f8fa` | 7.1:1 | 4.5:1 | PASS |
| text.tertiary / bg.container | `#59636e` | `#ffffff` | 6.11:1 | 4.5:1 | PASS |
| text.tertiary / bg.base | `#59636e` | `#f6f8fa` | 5.74:1 | 4.5:1 | PASS |
| text.primary / bg.hover | `#1f2328` | `#eef1f4` | 13.93:1 | 4.5:1 | PASS |
| text.secondary / bg.hover | `#4b5563` | `#eef1f4` | 6.67:1 | 4.5:1 | PASS |
| text.primary / bg.selected | `#1f2328` | `#ebf3fc` | 14.11:1 | 4.5:1 | PASS |
| link primary / bg.container | `#0969da` | `#ffffff` | 5.19:1 | 4.5:1 | PASS |
| link primary / bg.base | `#0969da` | `#f6f8fa` | 4.88:1 | 4.5:1 | PASS |
| link primary / bg.selected | `#0969da` | `#ebf3fc` | 4.64:1 | 4.5:1 | PASS |
| Button primary: text / primary bg | `#ffffff` | `#0969da` | 5.19:1 | 4.5:1 | PASS |
| focus ring primary / bg.container (UI 3:1) | `#0969da` | `#ffffff` | 5.19:1 | 3:1 | PASS |
| focus ring primary / bg.base (UI 3:1) | `#0969da` | `#f6f8fa` | 4.88:1 | 3:1 | PASS |
| control border / bg.container (UI 3:1) | `#848d97` | `#ffffff` | 3.37:1 | 3:1 | PASS |
| control border / bg.base (UI 3:1) | `#848d97` | `#f6f8fa` | 3.16:1 | 3:1 | PASS |
| decorative border / bg.container (info) | `#d0d7de` | `#ffffff` | 1.45:1 | – | info |
| semantic success / bg.container | `#1a7f37` | `#ffffff` | 5.08:1 | 4.5:1 | PASS |
| semantic success / bg.base | `#1a7f37` | `#f6f8fa` | 4.77:1 | 4.5:1 | PASS |
| semantic success / tag tint on container (#eff6f1) | `#1a7f37` | `#eff6f1` | 4.62:1 | 4.5:1 | PASS |
| semantic warning / bg.container | `#8f5f00` | `#ffffff` | 5.52:1 | 4.5:1 | PASS |
| semantic warning / bg.base | `#8f5f00` | `#f6f8fa` | 5.18:1 | 4.5:1 | PASS |
| semantic warning / tag tint on container (#f7f4ed) | `#8f5f00` | `#f7f4ed` | 5.02:1 | 4.5:1 | PASS |
| semantic error / bg.container | `#cf222e` | `#ffffff` | 5.36:1 | 4.5:1 | PASS |
| semantic error / bg.base | `#cf222e` | `#f6f8fa` | 5.03:1 | 4.5:1 | PASS |
| semantic error / tag tint on container (#fcf0f0) | `#cf222e` | `#fcf0f0` | 4.81:1 | 4.5:1 | PASS |
| semantic info / bg.container | `#0969da` | `#ffffff` | 5.19:1 | 4.5:1 | PASS |
| semantic info / bg.base | `#0969da` | `#f6f8fa` | 4.88:1 | 4.5:1 | PASS |
| semantic info / tag tint on container (#eef4fc) | `#0969da` | `#eef4fc` | 4.69:1 | 4.5:1 | PASS |
| Execution Pending / container | `#59636e` | `#ffffff` | 6.11:1 | 4.5:1 | PASS |
| Execution Pending / tint (#f3f4f5) | `#59636e` | `#f3f4f5` | 5.55:1 | 4.5:1 | PASS |
| Execution Queued / container | `#59636e` | `#ffffff` | 6.11:1 | 4.5:1 | PASS |
| Execution Queued / tint (#f3f4f5) | `#59636e` | `#f3f4f5` | 5.55:1 | 4.5:1 | PASS |
| Execution Starting / container | `#0969da` | `#ffffff` | 5.19:1 | 4.5:1 | PASS |
| Execution Starting / tint (#eef4fc) | `#0969da` | `#eef4fc` | 4.69:1 | 4.5:1 | PASS |
| Execution Running / container | `#1a7f37` | `#ffffff` | 5.08:1 | 4.5:1 | PASS |
| Execution Running / tint (#eff6f1) | `#1a7f37` | `#eff6f1` | 4.62:1 | 4.5:1 | PASS |
| Execution Succeeded / container | `#116329` | `#ffffff` | 7.39:1 | 4.5:1 | PASS |
| Execution Succeeded / tint (#eef4f0) | `#116329` | `#eef4f0` | 6.63:1 | 4.5:1 | PASS |
| Execution Failed / container | `#cf222e` | `#ffffff` | 5.36:1 | 4.5:1 | PASS |
| Execution Failed / tint (#fcf0f0) | `#cf222e` | `#fcf0f0` | 4.81:1 | 4.5:1 | PASS |
| Execution Cancelled / container | `#59636e` | `#ffffff` | 6.11:1 | 4.5:1 | PASS |
| Execution Cancelled / tint (#f3f4f5) | `#59636e` | `#f3f4f5` | 5.55:1 | 4.5:1 | PASS |
| Execution TimedOut / container | `#bc4c00` | `#ffffff` | 5.03:1 | 4.5:1 | PASS |
| Execution TimedOut / tint (#faf2ed) | `#bc4c00` | `#faf2ed` | 4.55:1 | 4.5:1 | PASS |
| terminal fg / terminal bg | `#1f2328` | `#ffffff` | 15.8:1 | 4.5:1 | PASS |
| ANSI 0 black / term bg | `#24292f` | `#ffffff` | 14.65:1 | 4.5:1 | PASS |
| ANSI 1 red / term bg | `#cf222e` | `#ffffff` | 5.36:1 | 4.5:1 | PASS |
| ANSI 2 green / term bg | `#116329` | `#ffffff` | 7.39:1 | 4.5:1 | PASS |
| ANSI 3 yellow / term bg | `#7d4e00` | `#ffffff` | 7.09:1 | 4.5:1 | PASS |
| ANSI 4 blue / term bg | `#0969da` | `#ffffff` | 5.19:1 | 4.5:1 | PASS |
| ANSI 5 magenta / term bg | `#8250df` | `#ffffff` | 5.05:1 | 4.5:1 | PASS |
| ANSI 6 cyan / term bg | `#1b7c83` | `#ffffff` | 4.93:1 | 4.5:1 | PASS |
| ANSI 7 white / term bg | `#57606a` | `#ffffff` | 6.39:1 | 4.5:1 | PASS |
| ANSI 8 brBlack / term bg | `#6e7781` | `#ffffff` | 4.55:1 | 4.5:1 | PASS |
| ANSI 9 brRed / term bg | `#a40e26` | `#ffffff` | 7.87:1 | 4.5:1 | PASS |
| ANSI 10 brGreen / term bg | `#1a7f37` | `#ffffff` | 5.08:1 | 4.5:1 | PASS |
| ANSI 11 brYellow / term bg | `#633c01` | `#ffffff` | 9.64:1 | 4.5:1 | PASS |
| ANSI 12 brBlue / term bg | `#0550ae` | `#ffffff` | 7.59:1 | 4.5:1 | PASS |
| ANSI 13 brMagenta / term bg | `#6639ba` | `#ffffff` | 7.34:1 | 4.5:1 | PASS |
| ANSI 14 brCyan / term bg | `#2a7d8c` | `#ffffff` | 4.76:1 | 4.5:1 | PASS |
| ANSI 15 brWhite / term bg | `#424a53` | `#ffffff` | 8.99:1 | 4.5:1 | PASS |
