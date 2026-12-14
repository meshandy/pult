#!/usr/bin/env bash
# Read-only status of Pult (Claude's workspace): code, tests, live version.
#   bash scripts/check.sh          – everything
#   bash scripts/check.sh api      – only the tests whose file name contains "api"
set -uo pipefail
cd "$(dirname "$0")/.."

echo "== code"
git log --oneline -1 2>/dev/null || echo "(no git)"
git status --short | head -10
echo "node $(node --version)"

echo "== tests"
[ -d node_modules ] || npm ci --silent
if [ -n "${1:-}" ]; then node --no-warnings --test test/*"$1"*.test.js 2>&1 | grep -E '^# (pass|fail)|^not ok'
else node --no-warnings --test test/*.test.js 2>&1 | grep -E '^# (pass|fail)|^not ok'; fi

echo "== config"
npx --no-install wrangler deploy --dry-run --outdir /tmp/pult-dry 2>&1 | grep -E 'Total Upload|binding|error|Error' | head -12

echo "== live (public ping only)"
curl -s --max-time 10 https://pult.kharcan.trade/in/ping || echo "(not reachable from here)"
echo
