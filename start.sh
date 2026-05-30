#!/usr/bin/env bash
# ── Bay Sandbox launcher for Linux / WSL ──────────────────────────────────────
# Run with:  bash start.sh   (or ./start.sh after: chmod +x start.sh)
# Checks for Node.js, installs dependencies the first time, then starts the app
# (a browser tab opens automatically).

set -e
cd "$(dirname "$0")"

open_url() {
  if   command -v xdg-open    >/dev/null 2>&1; then xdg-open "$1" >/dev/null 2>&1 &
  elif command -v open        >/dev/null 2>&1; then open "$1"
  elif command -v explorer.exe>/dev/null 2>&1; then explorer.exe "$1"   # WSL
  fi
}

if ! command -v node >/dev/null 2>&1; then
  echo
  echo "  Node.js is not installed."
  echo "  Bay Sandbox needs Node.js LTS to run (one-time install)."
  echo
  echo "  Opening the download page in your browser..."
  echo "  Install Node.js LTS, then run this script again."
  echo
  open_url "https://nodejs.org/en/download"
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
echo "  Keep this terminal open while you use the app. Press Ctrl+C to stop."
echo
npm start
