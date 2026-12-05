#!/usr/bin/env bash
# Chạy backend + frontend trong một terminal.
#   ./start.sh            bản production (mặc định, mượt): tự build khi thiếu/cũ rồi `vite preview`
#   ./start.sh --dev      Vite dev server có HMR (để lập trình)
#   ./start.sh --rebuild  production, ép build lại   |   --no-open: giữ cho tương thích (không tự mở trình duyệt)
set -u
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "[lỗi] Không tìm thấy Node.js (cần >= 22.13). Cài tại https://nodejs.org rồi chạy lại." >&2
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "[setup] Chưa có node_modules — đang chạy npm install (chỉ lần đầu)..."
  npm install || { echo "[lỗi] npm install thất bại." >&2; exit 1; }
fi

# Qua `npm run start` để npm đặt biến npm_execpath mà scripts/dev.mjs cần.
exec npm run start -- "$@"
