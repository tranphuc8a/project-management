#!/usr/bin/env bash
# Starts both the backend and frontend dev servers.
# Opens each in its own terminal window when a terminal emulator is available;
# otherwise falls back to background processes with log files.
set -e
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DIR"

if command -v gnome-terminal >/dev/null 2>&1; then
  gnome-terminal --title="Developer Workspace Portal - Backend" -- bash -c "cd '$DIR/backend' && npm run dev; exec bash"
  gnome-terminal --title="Developer Workspace Portal - Frontend" -- bash -c "cd '$DIR/frontend' && npm run dev; exec bash"
elif command -v xterm >/dev/null 2>&1; then
  xterm -T "Developer Workspace Portal - Backend" -e "cd '$DIR/backend' && npm run dev" &
  xterm -T "Developer Workspace Portal - Frontend" -e "cd '$DIR/frontend' && npm run dev" &
else
  echo "No terminal emulator found (gnome-terminal/xterm) — starting both in the background instead."
  (cd "$DIR/backend" && npm run dev > /tmp/dwp-backend.log 2>&1 &)
  (cd "$DIR/frontend" && npm run dev > /tmp/dwp-frontend.log 2>&1 &)
  echo "Backend log:  /tmp/dwp-backend.log"
  echo "Frontend log: /tmp/dwp-frontend.log"
fi
