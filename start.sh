#!/usr/bin/env bash
# Aegis CRM - local launcher for macOS/Linux. Requires Node.js 22.5+.
set -e
cd "$(dirname "$0")"
[ -d node_modules ] || npm install
[ -f web/dist/index.html ] || npm run build
echo "Aegis CRM: http://localhost:8080  (workspace margalla / sara@margalla.demo / Demo#2026pass)"
exec node --no-warnings server/index.js
