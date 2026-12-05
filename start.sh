#!/usr/bin/env bash
# Chạy backend + frontend trong một terminal. Dùng: ./start.sh  (hoặc: bash start.sh [--no-open])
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

# --prod: phục vụ bản build production (nhanh hơn nhiều khi chuyển màn). Mặc định vẫn là chế độ dev.
# Qua `npm run dev` để npm đặt biến npm_execpath mà scripts/dev.mjs cần.
exec npm run dev -- "$@"
