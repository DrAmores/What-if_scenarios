#!/usr/bin/env bash
# ── Bay Sandbox launcher for macOS ────────────────────────────────────────────
# Double-click this file in Finder. If macOS blocks it the first time, either
# right-click → Open, or run once in Terminal:  chmod +x start.command
# Checks for Node.js, installs dependencies the first time, then starts the app
# (a browser tab opens automatically).

set -e
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo
  echo "  Node.js is not installed."
  echo "  Bay Sandbox needs Node.js LTS to run (one-time install)."
  echo
  echo "  Opening the download page in your browser..."
  echo "  Install Node.js LTS, then double-click this file again."
  echo
  open "https://nodejs.org/en/download"
  read -r -p "Press Enter to close..."
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "Installing dependencies (first run only, this can take a couple of minutes)..."
  npm install
fi

echo
echo "  Starting Bay Sandbox..."
echo "  A browser tab will open at http://localhost:5173"
echo "  Keep this Terminal window open while you use the app. Press Ctrl+C to stop."
echo
npm start
