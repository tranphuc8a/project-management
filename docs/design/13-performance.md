# 13 – Hiệu năng webapp (FB-B, feedback vòng 3 mục 5)

Trạng thái: ĐÃ ÁP DỤNG (nhánh `feat/portal-feedback-r3`, 2026-12-05). Quy trình: **đo trước – sửa sau – đo lại**. Không thêm thư viện.

Feedback: _"Webapp hơi chậm, mỗi lần click phải đợi một lát mới load được nội dung."_

## 1. Điều kiện đo (đọc trước khi so số)

- Máy dùng chung với các agent khác: **load trung bình 5–19** (CPU 8 luồng), nên thời gian tường (wall) dao động ±30–100%. Mọi so sánh trước/sau được **chạy xen kẽ A/B trong cùng khung giờ** (ABBA, nhiều phiên, lấy trung vị) và ưu tiên **CPU luồng chính** (`Performance.getMetrics › ThreadTime`, ít bị tải máy làm nhiễu hơn wall) và các số **đếm được** (số request, số chunk, byte) – những số này không phụ thuộc tải.
- Chrome thật (`channel: chrome`), viewport 1280×720, server thật (Fastify + SQLite) với dữ liệu seed: 40 project (6 là repo git), 80 action, 50 execution, 6 repo đăng ký. Cổng 7926/5306.
- Hai chế độ chạy web, vì trước FB-E `./start.sh` chạy **Vite dev server (không bundle)**: (a) _dev_ (`./start.sh --dev` / `npm run dev`), (b) _prod_ (`vite build` + `vite preview`; từ FB-E là mặc định của `./start.sh` / `npm run start`). Số liệu hai chế độ khác nhau rất nhiều (xem §3).
- "Sẵn sàng" = vùng nội dung hết skeleton/spinner và ổn định 20 khung hình; "long" = tổng thời gian long-task (>50 ms) từ lúc click.
- Công cụ đo là script tạm (Playwright + CDP + plugin rollup đo module), **không commit**; kết quả tóm tắt ở đây. Lệnh đếm bundle lâu dài: `npm run check:bundle`.

## 2. Baseline (trước khi sửa)

### 2.1 Bundle (`vite build`, HEAD `c80cd24`)

| Số đo                                                          | Baseline                                                                                                                                                                                            |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chunk vào (`index-*.js`)                                       | **1.831 KB** (gzip 551 KB), tải toàn bộ trước khi vẽ gì                                                                                                                                             |
| Thành phần chunk vào (kích thước sau tree-shake, trước minify) | antd + `@rc-component/*` ≈ 1.090 KB (26%), react-dom 638 KB, **zod 256 KB**, từ điển `vi` 252 KB, `@tanstack/query-core` 132 KB, **màn Projects 106 KB**                                            |
| Code-splitting theo route                                      | Có (`React.lazy` ×13) nhưng **Projects bị vô hiệu hóa**: `App.tsx` import tĩnh `projectsPage` từ `ProjectsRoutes.tsx` (cảnh báo của Vite: "dynamic import will not move module into another chunk") |
| Hợp đồng `@dwp/contracts`                                      | `export *` toàn bộ schema zod bị kéo vào chunk vào vì mỗi `z.object(...)` bị coi là có tác dụng phụ                                                                                                 |
| Prefetch route                                                 | Không có: click lần đầu vào mỗi màn mới bắt đầu tải chunk (1–6 request, 22–330 KB) rồi mới render + gọi API                                                                                         |
| xterm                                                          | Đã tách (329 KB, chỉ khi mở Terminals); `@codemirror/*` không có trong repo                                                                                                                         |

### 2.2 Request / server

- **API không phải nút thắt** (trung vị, máy ít tải): `/projects` 11–14 ms, `/executions` 5 ms, `/repos` 7 ms, các list rỗng 5 ms; số request mỗi lần chuyển màn 1–5 (Overview 5), không có waterfall tuần tự đáng kể, không N+1. `refetchOnWindowFocus: false`, `retry: false`, `staleTime` mặc định 0 nhưng chuyển lại màn đã xem **không hiện skeleton** (dữ liệu cache hiện ngay, refetch nền); TanStack Query tự dừng poll khi tab ẩn (`refetchIntervalInBackground` mặc định false); polling đã nới khi WebSocket `connected` (15–30 s) và nhanh khi mất kết nối (1–5 s).
- **Quét procfs đồng bộ chặn event loop** (đây là phát hiện server chính): `/ports` 84 ms, `/processes` 41 ms (kể cả `scope=portal`, vì phải quét cả bảng process để dựng cây), `/analytics/dashboard` 129 ms (= ports + processes + probe hệ thống). Trong lúc 3 client dồn các endpoint này, **`GET /health` trễ trung vị 180 ms (máy ít tải) – 307 ms, p95 ≈ 1 s (máy tải cao)**: mọi request khác (list project, execution…) đứng chờ sau mỗi lần quét. Màn Ports/Processes/Overview poll liên tục nên điều này làm _cả app_ chậm lại, không riêng màn đó. Ports còn gọi `/ports` hai lần đồng thời khi mở màn.
- **SQLite thiếu index cho danh sách "mới nhất trước" toàn cục**: `SELECT … FROM executions ORDER BY queued_at DESC LIMIT 25` quét + sắp xếp cả bảng (`SCAN executions` + `TEMP B-TREE`): **68 ms ở 50.000 execution** (lịch sử chỉ tăng). Tương tự `workflow_runs`. Các bảng khác (`events`, `projects`, `repos`…) đã có index phù hợp.
- Server không phục vụ static (Vite phục vụ) nên nén/ETag/cache-header cho static là việc của Vite/preview; API chạy loopback, nén không có lợi.
- WebSocket: một kết nối dùng chung (topic), không phát hiện vấn đề; terminal socket tách riêng.

### 2.3 Render (đo CPU luồng chính)

- **Chế độ dev** (người dùng đang dùng): tải trang đầu **233 request, 11,6 MB, 3,5–10,6 s**; chuyển màn: Projects **~4,3 s**, Executions 1,8 s, Notifications 1,0 s, Ports 1,0 s, các màn còn lại 0,3–0,8 s (CPU luồng chính gần bằng thời gian chờ). React bản dev + `StrictMode` (render đôi) + 3.700 module chưa bundle.
- **Chế độ prod** (cùng máy, cùng dữ liệu): tải trang đầu 13 tài nguyên, 587 KB; chuyển màn: Projects ~0,65–0,73 s, Ports 0,3–0,45 s, Repositories 0,3–0,9 s, Executions 0,26–0,43 s, còn lại 0,06–0,17 s. Tức **chế độ dev chậm hơn prod 3–7 lần ở mọi màn**.
- Nguyên nhân render nặng của **Projects** (profile CDP + đếm fiber): một lần điều hướng sinh **15 commit**, ~1.000 `AntdIcon`, ~875 `Button`, ~800 `Trigger`/`Tooltip`, ~300 `EllipsisTooltip` cho 25 dòng (≈ 40 icon + 35 button + 30 tooltip mỗi dòng, mỗi dòng render ~5 lần khi dữ liệu về từng đợt), cộng `getTargetScrollBarSize` của antd `Table` (ép layout, ~180 ms/lần mount). Đây là chi phí **số lượng phần tử trong ô bảng** → thuộc phạm vi FB-A (ListView/ô bảng), xem §5.

## 3. Nguyên nhân xếp theo ảnh hưởng tới cảm giác "click rồi chờ"

1. **Chạy bằng Vite dev server** (mặc định của `start.sh` trước FB-E; nay mặc định là prod): React dev + StrictMode + 233 request/11,6 MB → mọi màn chậm 3–7× so với bản build. Nhóm ảnh hưởng lớn nhất, **không cần sửa logic** → thêm chế độ `--prod`.
2. **Số phần tử trong ô bảng** (Projects ≫ Ports/Executions ≫ còn lại): 0,3–0,7 s mỗi lần mở ở prod, 1–4 s ở dev. Cần giảm phần tử mỗi dòng (FB-A), không thuộc cấu hình build.
3. **Tải chunk của màn lần đầu** (không prefetch): 1–6 request + parse trước khi render; trên dev còn là biên dịch module theo yêu cầu.
4. **Event loop bị chặn bởi quét procfs** + dashboard/ports/processes poll liên tục → request khác bị trễ 0,2–1 s.
5. **Chunk vào quá lớn/đơn khối** (1,83 MB; Projects nằm trong đó): chỉ ảnh hưởng lần tải đầu (parse ~0,2–0,4 s trên máy này).
6. SQLite thiếu index list toàn cục: không đau ở dữ liệu nhỏ, tăng dần theo lịch sử.
7. API/Query: **không phải nguyên nhân** (đã đo, §2.2).

## 4. Đã áp dụng (và số đo sau)

| #   | Thay đổi                                                                                                                                                                                                                                                                                                         | File                                                                                                 | Kết quả đo                                                                                                                                                                      |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Tách `projectsPage`** khỏi `ProjectsRoutes.tsx` → màn Projects thực sự lazy                                                                                                                                                                                                                                    | `screens/projects/projects-page.ts` (mới), `ProjectsRoutes.tsx`, `App.tsx`                           | Projects ra khỏi chunk vào (−106 KB mã nguồn; CSS vào 76 → 38 KB)                                                                                                               |
| 2   | **`sideEffects: false`** cho `@dwp/contracts` → schema zod chỉ vào chunk dùng nó                                                                                                                                                                                                                                 | `packages/contracts/package.json`                                                                    | schema environments/workspaces/workflows (~20 KB) chuyển sang chunk màn tương ứng                                                                                               |
| 3   | **`manualChunks` vendor** (react / antd+rc-* / data: tanstack, zustand, zod), chỉ gom module _đã nằm trong đồ thị tải đầu_ (xterm… vẫn đi theo màn của nó)                                                                                                                                                       | `vite.config.ts`                                                                                     | Chunk vào 1 file 1.831 KB → 4 file (index 399 + react 217 + data 130 + antd 1.003 KB); gzip 551 → 529 KB; **không file nào > 1,0 MB**; vendor cache ổn định qua các lần sửa app |
| 4   | **Prefetch route**: khi trình duyệt rảnh (sau khi vẽ màn đầu) tải lần lượt 13 chunk màn (chunk sau chỉ bắt đầu khi chunk trước đã về: tối đa 1 request warm-up cùng lúc, để click hoặc Vite dev biên dịch theo yêu cầu không phải xếp hàng sau một đống request); **hover/focus** mục menu tải ngay chunk màn đó | `route-loaders.ts` (mới), `App.tsx`, `shell/AppShell.tsx`                                            | Click lần đầu vào màn: **chunk tải lúc click 35 → 0** (13 màn, tổng); test hồi quy `perf-navigation.spec.ts`                                                                    |
| 5   | **Quét procfs không chặn event loop**: `yieldToEventLoop` mỗi 24 process; **single-flight "latest"** (nhiều request đồng thời dùng chung một lần quét _bắt đầu sau khi chúng gọi_ → N request tốn tối đa 2 lần quét; không bao giờ trả snapshot cũ hơn lúc gọi)                                                  | `packages/host/src/{scheduling,ports/inspector,process/inspector}.ts`                                | `/health` dưới tải quét: **trung vị 307 → 25 ms, p95 1.060 → 120 ms, max 2.057 → 130 ms** (cùng máy tải ~18)                                                                    |
| 6   | **Index đọc cho danh sách toàn cục**: `executions(queued_at DESC)`, `workflow_runs(queued_at DESC)` tạo idempotent khi mở DB (không dùng số migration để không đụng số 0012/0013 các nhánh khác đang giữ; bản cũ vẫn mở được DB mới)                                                                             | `packages/storage/src/database.ts`                                                                   | Danh sách execution toàn cục ở 50.000 dòng: **68 ms → 0,17 ms** (kế hoạch truy vấn: `SCAN … USING INDEX`)                                                                       |
| 7   | **Chế độ production tùy chọn**: `./start.sh --prod` / `npm run start:prod` build web rồi phục vụ bản build bằng `vite preview` (cùng cổng, cùng proxy API/WS); mặc định **vẫn là dev**                                                                                                                           | `scripts/dev.mjs`, `package.json`, `apps/web/package.json`, `vite.config.ts` (`preview`), `start.sh` | Xem §2.3: màn nhanh hơn dev 3–7×                                                                                                                                                |
| 8   | **Dev server làm nóng module** (`server.warmup.clientFiles`: entry các màn) → click đầu trên dev không đợi Vite biên dịch cả cây module                                                                                                                                                                          | `vite.config.ts`                                                                                     | Chưa đo riêng (xem §4.2)                                                                                                                                                        |
| 9   | **Ngân sách kích thước bundle**: `npm run check:bundle` (+ test đơn vị); chunk canvas DAG (`@xyflow/react`, lazy) có ngân sách riêng 700 KB và bị cấm nằm trong tải đầu                                                                                                                                          | `scripts/{bundle-budget.mjs,check-bundle-size.mjs}`, `test/bundle/bundle-budget.test.ts`             | Baseline vi phạm (chunk 1.831 KB > 1.123 KB); bản mới đạt                                                                                                                       |

### 4.1 Bundle trước/sau

| Số đo (bản build, cùng dữ liệu; KB = KiB) | Trước (HEAD)                                     | Sau                                                                                                   |
| ----------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| Số file JS tải trước khi vẽ               | 3 (`index` 1.831 KB + 2 file nhỏ)                | 4 (`index` 399 + `vendor-react` 217 + `vendor-data` 130 + `vendor-antd` 1.003 KB)                     |
| Tổng JS tải đầu (raw / gzip)              | 1.867 KB / 563 KB                                | 1.749 KB / 529 KB (−6% / −6%)                                                                         |
| File JS lớn nhất tải đầu                  | 1.831 KB                                         | 1.003 KB (antd + rc-*; ổn định giữa các lần sửa app → cache trình duyệt)                              |
| CSS vào (raw / gzip)                      | 76 KB / 11,7 KB                                  | 38 KB / 6,3 KB (CSS Projects 5 KB, Repositories 19 KB, Executions 4 KB, Processes 3 KB tách theo màn) |
| Chunk màn Projects                        | nằm trong chunk vào                              | `ProjectsRoutes` 65 KB tải theo màn (+ prefetch lúc rảnh)                                             |
| Ngân sách `check:bundle`                  | **Vi phạm** (chunk lớn nhất 1.831 KB > 1.123 KB) | Đạt                                                                                                   |

Lưu ý trung thực: tổng byte tải đầu chỉ giảm ~6% (zod/antd/react vẫn cần cho màn đầu); lợi ích chính là Projects và CSS ra khỏi đường tải đầu, vendor tách ổn định để cache, và byte của màn khác được prefetch khi rảnh thay vì lúc click.

### 4.2 Chuyển màn trước/sau (prod, A/B xen kẽ)

Đo CPU luồng chính (ms, trung vị 4 phiên A/B xen kẽ ABBA, load máy 13–27) từ lúc click đến +700 ms, bản prod. A = HEAD, B = HEAD + thay đổi của WP này:

| Màn                                                              | Lần đầu CPU A/B   | Chunk tải lúc click A/B | Vào lại CPU A/B   |
| ---------------------------------------------------------------- | ----------------- | ----------------------- | ----------------- |
| /projects                                                        | 1.239 / 1.287     | 0 / 0                   | 1.229 / 1.249     |
| /executions                                                      | 789 / 792         | 4 / 0                   | 711 / 732         |
| /ports                                                           | 827 / 871         | 1 / 0                   | 689 / 666         |
| /repositories                                                    | 404 / 411         | 6 / 0                   | 439 / 450         |
| /workflows                                                       | 301 / 299         | 5 / 0                   | 240 / 234         |
| /workspaces                                                      | 221 / 220         | 4 / 0                   | 179 / 180         |
| /files                                                           | 223 / 217         | 4 / 0                   | 173 / 172         |
| /processes, /environments, /notifications, /terminals, /settings | 214–339 / 209–362 | 2–3 / 0                 | 183–301 / 180–299 |
| **Tổng (trừ "/")**                                               | **5.478 / 5.607** | **35 / 0**              | **4.803 / 4.829** |

Kết luận:

- **Số request/chunk lúc click: 35 → 0** (đếm được, không phụ thuộc tải máy). Trước đây click đầu vào mỗi màn phải chờ 1–6 chunk (22–330 KB) rồi mới render; nay chunk đã có sẵn (idle) hoặc đã tải khi hover menu.
- **CPU render của màn không đổi** (A ≈ B trong sai số ±3%): thay đổi của WP này không làm render nhanh hơn, và không làm chậm hơn. Chi phí render còn lại chủ yếu là số phần tử trong ô bảng (§2.3, §5) — phạm vi FB-A. Thời gian tường "sẵn sàng" dao động ±30–100% theo tải máy nên không dùng làm bằng chứng; xu hướng B ≤ A ở các màn lần đầu (ví dụ Executions 2,0 → 2,3 s hay Projects 2,5 → 3,0 s đều nằm trong nhiễu) không được tính là cải thiện.
- Tải trang đầu (một lượt, nhiễu cao): FCP 4,6 → 3,4 s, `load` 2,6 → 1,4 s (ít file/byte hơn; chỉ mang tính tham khảo).
- Bài học từ e2e trên dev server: bản đầu của prefetch phát cả 13 `import()` cùng lúc (không đợi chunk về) khiến các spec dài như `foundation.spec` (30 s mặc định, máy load ~15) quá hạn; đã đổi sang tuần tự (mỗi chunk đợi chunk trước) và các spec đó chạy lại trong hạn (22–30 s). Với dev server, prefetch vẫn tốn CPU server nền ~vài chục giây sau lần tải đầu.
- **Chưa đo** riêng tác dụng của `server.warmup` trên dev server (máy quá tải để tách khỏi nhiễu); giữ vì không đổi hành vi và chỉ làm biên dịch module sớm hơn lúc rảnh. Lợi ích lớn nhất cho người dùng `./start.sh` là chế độ `--prod` (§2.3: nhanh hơn dev 3–7× mọi màn).

## 5. Đề xuất chưa áp dụng (kèm lý do)

| Đề xuất                                                                                                                                                                                                                                                       | Lợi ích đo/ước                                                               | Lý do chưa làm                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| **Giảm phần tử mỗi dòng bảng** (gom `Tooltip`/`Dropdown`/`Button` hành động thành 1 menu "⋯" dựng khi mở; `EllipsisTooltip` chỉ gắn khi hover; `React.memo` hàng + `useProjectExecution` dùng chung 1 observer thay vì mỗi dòng 1 `useQuery`+2 `useMutation`) | Projects mở 0,65 → ước 0,2–0,3 s (prod), 4,3 → ~1,5 s (dev); giảm ~70% fiber | Thuộc ListView/ô bảng (FB-A đang sửa `ListView`, `project-fields.tsx`) → tránh xung đột; nên làm ngay sau khi FB-A merge.         |
| ~~**Mặc định `start.sh` chạy `--prod`** (giữ `--dev` cho lập trình)~~ **Đã làm ở FB-E** (xem §5.2)                                                                                                                                                            | Mọi màn nhanh hơn 3–7× với người dùng cuối                                   | Là quyết định quy trình (mất HMR, phải build ~40 s mỗi lần khởi động); chỉ thêm tùy chọn, chủ dự án quyết.                        |
| Tắt `React.StrictMode` ở dev                                                                                                                                                                                                                                  | Dev nhẹ hơn ~2× lúc mount                                                    | Mất kiểm tra hiệu ứng/cleanup của StrictMode; không đáng đổi khi đã có `--prod`.                                                  |
| `staleTime` toàn cục (5–30 s) / prefetch dữ liệu khi hover                                                                                                                                                                                                    | Bỏ 1–5 request nhỏ (5–50 ms) mỗi lần chuyển màn                              | Đã đo: API không phải nút thắt (§2.2); có rủi ro hiển thị dữ liệu cũ và làm hỏng test e2e mock kiểm tra refetch.                  |
| Cache TTL cho `ports`/`processes`/dashboard phía server                                                                                                                                                                                                       | Giảm tải CPU khi nhiều tab cùng mở                                           | Single-flight + nhường event loop đã bỏ phần gây hại (chặn request khác); TTL có thể trả trạng thái cũ ngay sau khi dừng process. |
| `PRAGMA synchronous = NORMAL` (WAL)                                                                                                                                                                                                                           | Ghi nhanh hơn                                                                | Đổi độ bền khi mất điện, không nằm trên đường click; cần chủ dự án quyết.                                                         |
| Quét procfs bằng worker thread / chỉ quét fd của pid quan tâm                                                                                                                                                                                                 | `/ports` 84 → ~20 ms                                                         | Cần thiết kế riêng (độ tin cậy sở hữu cổng); hiện đã không chặn event loop.                                                       |
| Thư viện `@tanstack/react-virtual`/`react-window` cho bảng lớn                                                                                                                                                                                                | —                                                                            | Không thêm dependency (yêu cầu của WP); ListView đã có `virtual` của antd > 60 dòng.                                              |

Không có thư viện mới nào được thêm (kể cả devDependency). Công cụ đo là script tạm.

### 5.1 Ghi chú cho canvas DAG (`@xyflow/react`)

`vendorChunks()` chỉ gom module đã nằm trong đồ thị tải đầu, nên `@xyflow/react` (chỉ được import từ màn Workspace qua `React.lazy`) luôn ở chunk lazy riêng. `scripts/bundle-budget.mjs` chừa sẵn ngân sách riêng cho chunk tên `xyflow|dag-canvas|DagCanvas|WorkspaceGraph` (`canvasChunkRawBytes` = 700 KB, lớn hơn mức 340 KB của chunk lazy thường) và **báo lỗi nếu chunk này lọt vào tải đầu** (có test). Khi canvas thật được thêm, chạy `npm run build -w @dwp/web && npm run check:bundle` để xác nhận.

### 5.2 `./start.sh` mặc định chạy bản production (FB-E)

Người dùng thấy bản `--prod` mượt hơn hẳn nên mặc định đổi: `./start.sh` = `npm run start` = `scripts/dev.mjs` (không cờ) → build `apps/web` (nếu cần) rồi `vite preview`; API vẫn chạy `tsx watch`. Cờ:

| Cờ                      | Tác dụng                                                                                                                                                                                                                                                |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| _(không có)_ / `--prod` | Production; chỉ build khi thiếu `apps/web/dist/index.html` hoặc nguồn web mới hơn nó (so mtime lớn nhất của `apps/web/{src,public,index.html,vite.config.ts,tsconfig.json,package.json}`, `packages/contracts/{src,package.json}`, `package-lock.json`) |
| `--rebuild`             | Production, luôn build lại                                                                                                                                                                                                                              |
| `--dev`                 | Vite dev server có HMR, không build (cho lập trình; `npm run dev` = cờ này)                                                                                                                                                                             |
| `--no-open`             | Giữ cho tương thích — portal không tự mở trình duyệt                                                                                                                                                                                                    |

Script in rõ lý do build hoặc "bỏ qua bước build" và URL phục vụ. Lưu ý khi dùng prod: sửa mã web không tự cập nhật (chạy lại `./start.sh`, nó tự build vì nguồn mới hơn); gallery `/_ds` chỉ có khi build với `VITE_DS=1` (`VITE_DS=1 ./start.sh --rebuild`). CI và e2e **không đổi**: Playwright tự khởi động API + `npm run dev --workspace @dwp/web` (hoặc `vite preview` khi `DWP_E2E_PREVIEW=1`), không gọi `start.sh`/`dev.mjs`.

## 6. Cách kiểm tra lại

- Kích thước bundle: `npm run build -w @dwp/web && npm run check:bundle` (ngân sách ở `scripts/bundle-budget.mjs`).
- Cấu trúc điều hướng nhanh (không phụ thuộc đồng hồ): `PLAYWRIGHT_CHANNEL=chrome npx playwright test --config apps/web/playwright.config.ts perf-navigation` — mọi chunk màn đã tải khi click; hover tải chunk dù không có thời gian rảnh.
- Nhường event loop / single-flight: `npx vitest run packages/host/test/scheduling.test.ts packages/host/test/ports packages/host/test/process`.
- Index: `npx vitest run packages/storage/test/read-indexes.test.ts`.
- Chạy bản production: `./start.sh` (mặc định; `--prod`/`npm run start`/`npm run start:prod` tương đương). Bản dev có HMR: `./start.sh --dev` (hoặc `npm run dev`).
- Ghi chú khi chạy e2e: gallery `/_ds` chỉ bật ở dev hoặc khi build với `VITE_DS=1`, nên chạy spec có gallery trên bản preview cần `VITE_DS=1 npm run build -w @dwp/web`. Thư mục `apps/web/test-results` dùng chung giữa các agent: dùng `--output <thư mục riêng>` để tránh lỗi ENOENT.
