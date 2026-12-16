#!/bin/bash
# Double-click this file to start Habrio. Close this window to stop it.
cd "$(dirname "$0")" || exit 1
if ! command -v npm >/dev/null 2>&1; then
  echo "Node.js is not installed. Install the LTS version from https://nodejs.org and try again."
  read -r -p "Press Enter to close."; exit 1
fi
if [ ! -f .env ]; then
  echo "There is no .env file yet. Copy .env.example to .env and add your Gemini key (see README.md, Step 4)."
  read -r -p "Press Enter to close."; exit 1
fi
if [ ! -d node_modules ]; then
  echo "First run: installing (takes a minute)…"
  npm install || { read -r -p "Install failed. Press Enter to close."; exit 1; }
fi
npm run setup || { echo; echo "Database setup failed. Check DATABASE_URL in .env (your Supabase connection string and password)."; read -r -p "Press Enter to close."; exit 1; }
PORT_IN_ENV=$(sed -n 's/^PORT=\([0-9]*\).*/\1/p' .env)
(sleep 6 && open "http://localhost:${PORT_IN_ENV:-3001}") &
npm start
