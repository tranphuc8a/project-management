# Developer Workspace Portal

[![CI](https://github.com/tranphuc8a/project-management/actions/workflows/ci.yml/badge.svg)](https://github.com/tranphuc8a/project-management/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/tranphuc8a/project-management?sort=semver)](https://github.com/tranphuc8a/project-management/releases)
[![License: MIT](https://img.shields.io/github/license/tranphuc8a/project-management)](LICENSE)
![Node.js >= 22](https://img.shields.io/badge/node-%3E%3D22-3c873a)

[English](README.md) | Tiếng Việt

**Trung tâm điều khiển local-first cho các dự án phần mềm trên máy của bạn.** Nhập repository, build và chạy, theo dõi output, quản lý process và port, thao tác Git, đổi môi trường và điều phối workspace nhiều service — trong một giao diện web. Mọi thứ chạy trên máy bạn và chỉ lắng nghe ở loopback.

![Màn hình Projects](docs/ux-reviews/assets/phase10/projects-dark-vi-1280.jpg)

## Tính năng

| Nhóm                       | Nội dung                                                                                                                                                                                          |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Projects**               | Nhập thư mục; tự nhận diện stack (Maven/Gradle, .NET, npm/pnpm/yarn, pip/uv/Poetry, Go, Rust, Docker); action build/run/stop theo profile môi trường, yêu thích, ghim, tag, tìm kiếm và bộ lọc.   |
| **Execution & output**     | Chạy song song với máy trạng thái chặt, hủy dọn cả cây process, lịch sử và chạy lại, output ANSI có lọc/tìm/sao chép, chế độ thường hoặc kiểu terminal, nhận diện URL/port (mở web app, Swagger). |
| **Terminals**              | Phiên PTY thật (`@lydell/node-pty` + xterm.js): tab, chia đôi, đổi cỡ, Ctrl+C, kết nối lại sau khi tải lại trình duyệt.                                                                           |
| **Processes & Ports**      | Danh sách process quản lý dạng cây kèm CPU/RAM, dừng/kill an toàn, phát hiện orphan; quét cổng TCP, ánh xạ port→process, cảnh báo xung đột trước khi chạy. _(Hiện chỉ Linux.)_                    |
| **Git**                    | Trạng thái, log có đồ thị, diff (kể cả file chưa theo dõi), nhánh, stash, merge/rebase, cherry-pick, reset/revert, xử lý xung đột; ảo hóa cho 10.000+ commit. Thao tác phá hủy luôn hỏi xác nhận. |
| **Environments**           | Profile có kế thừa, nhập/xuất `.env`, kiểm biến bắt buộc, secret mã hóa khi lưu (AES-256-GCM) và được che ở mọi nơi.                                                                              |
| **Workspaces & Workflows** | Gom project, DAG phụ thuộc với điều kiện cạnh, retry/timeout/chính sách lỗi, canvas trực tiếp hiển thị trạng thái node, thử lại, bỏ qua/đánh dấu thành công (có audit) và chế độ chỉnh sửa.       |
| **Files**                  | Trình duyệt và soạn thảo file có chặn đường dẫn, tự sao lưu trước mỗi lần ghi.                                                                                                                    |
| **Monitoring**             | Dashboard, metric, thông báo khi lỗi, crash và xung đột port.                                                                                                                                     |
| **Backup**                 | Xuất/nhập project, workspace, action, profile; không kèm secret trừ khi bạn chọn.                                                                                                                 |
| **Trải nghiệm**            | Giao diện tiếng Việt và tiếng Anh, sáng/tối, ưu tiên bàn phím (command palette `Ctrl/⌘+K`), tương phản WCAG AA kiểm bằng axe, co giãn đến 390 px.                                                 |

## Bắt đầu nhanh

Yêu cầu: **Node.js ≥ 22** (khuyến nghị 22.13+) và **npm**; Git cho tính năng repository. Docker, Java, .NET, Python, Go, Rust chỉ cần khi chạy project loại đó.

```bash
git clone https://github.com/tranphuc8a/project-management.git
cd project-management
./start.sh            # Windows: start.bat
```

Mở <http://127.0.0.1:5180/>. Lần đầu script tự cài dependency và build bản web; các lần sau chỉ build lại khi mã nguồn thay đổi.

| Lệnh                    | Tác dụng                                                     |
| ----------------------- | ------------------------------------------------------------ |
| `./start.sh`            | Bản production phục vụ bằng `vite preview` (mặc định, mượt). |
| `./start.sh --dev`      | Vite dev server có HMR, để lập trình.                        |
| `./start.sh --rebuild`  | Production, ép build lại.                                    |
| `npm run dev` / `start` | Như `--dev` / mặc định, không qua script shell.              |

Dữ liệu nằm ở `~/.local/share/dev-workspace-portal` (Linux) hoặc `%APPDATA%\dev-workspace-portal` (Windows). Cổng và giới hạn cấu hình qua biến môi trường `DWP_*` — xem bảng biến trong [quickstart](specs/001-developer-workspace-portal/quickstart.md).

## Hỗ trợ nền tảng

| Nền tảng       | Trạng thái                                                                                                                                                                  |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Linux (Ubuntu) | Hỗ trợ đầy đủ và đã kiểm thử (unit, integration, Playwright e2e).                                                                                                           |
| Windows        | API, UI, execution, Git, Files, Backup chạy theo thiết kế; các suite test độc lập nền tảng đạt trên CI. Processes và Ports trả `501`; terminal ConPTY chưa được kiểm chứng. |
| macOS          | Chưa kiểm chứng.                                                                                                                                                            |

Chi tiết và các khoảng trống đã biết: [docs/13-ci-and-platform-notes.md](docs/13-ci-and-platform-notes.md).

## Mô hình bảo mật

Portal là công cụ **một người dùng, chạy cục bộ**. Chỉ bind `127.0.0.1`, kiểm `Host` và `Origin`, dùng cookie phiên ngẫu nhiên `httpOnly`/`SameSite=Strict`, giới hạn truy cập file trong các root cho phép, không đụng process ngoài phạm vi quản lý nếu chưa được xác nhận rõ, và mã hóa secret khi lưu. **Không mở ra mạng.** Báo lỗ hổng: xem [SECURITY.md](SECURITY.md).

## Kiến trúc

Monorepo npm workspaces, toàn bộ TypeScript:

```
apps/server         API Fastify + WebSocket realtime
apps/web            React 19, Ant Design 6, TanStack Query, Vite 7
packages/contracts  schema zod dùng chung cho server và web
packages/core       logic miền thuần (máy trạng thái, DAG, lập lịch)
packages/host       tích hợp hệ điều hành: process, port, PTY, Git
packages/storage    repository SQLite (node:sqlite) và migration
packages/modules    dịch vụ ứng dụng
```

Tài liệu thiết kế ở [docs/](docs/) (bắt đầu từ [01-product-spec](docs/01-product-spec.md) và [02-architecture](docs/02-architecture.md)); trạng thái hiện tại ở [docs/STATUS.md](docs/STATUS.md).

## Phát triển

```bash
npm install
npm run typecheck     # tsc --noEmit cho từng package
npm run lint          # ESLint + ratchet i18n
npm test              # Vitest (packages, server, web)
npm run build && npm run check:bundle
npm run test:e2e      # Playwright, API/Vite và thư mục dữ liệu tạm cô lập
```

Quy ước và quy trình pull request: [CONTRIBUTING.md](CONTRIBUTING.md). Ghi chú phát hành: [CHANGELOG.md](CHANGELOG.md).

## Giấy phép

[MIT](LICENSE) © 2026 Trần Văn Phúc
