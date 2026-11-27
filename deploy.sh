#!/usr/bin/env bash
# One-command deploy for the Taskmarket live market visualizer.
# Fetches fresh data, commits and pushes it, and makes sure GitHub Pages
# is enabled (branch deployment from main). An hourly scheduled job
# then keeps the data fresh.
# First run: git remote add origin <repo-url>
set -euo pipefail
cd "$(dirname "$0")"

echo "Fetching fresh market data..."
python3 scripts/fetch-data.py

if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "Not a git repository yet. Run: git init && git remote add origin <repo-url>"
  exit 1
fi

git add data/ index.html assets scripts README.md LICENSE notes.txt .github 2>/dev/null || true
if git diff --cached --quiet; then
  echo "Nothing to commit."
else
  git commit -m "Deploy visualizer with fresh market data"
fi

branch="$(git branch --show-current || echo main)"
git push -u origin "$branch"

if command -v gh >/dev/null 2>&1; then
  echo "Ensuring GitHub Pages is enabled (branch deployment from main)..."
  pages_payload="$(mktemp)"
  printf '%s' '{"build_type":"legacy","source":{"branch":"main","path":"/"}}' > "$pages_payload"
  gh api "repos/$(gh repo view --json nameWithOwner -q .nameWithOwner)/pages" \
    -X POST --input "$pages_payload" 2>/dev/null \
    || echo "Pages already configured (or could not be changed automatically)."
  rm -f "$pages_payload"
  owner="$(gh repo view --json nameWithOwner -q .nameWithOwner | cut -d/ -f1 | tr '[:upper:]' '[:lower:]')"
  echo "Live site: https://$owner.github.io/$(basename "$(pwd)")/"
else
  echo "gh CLI not found; enable Pages manually: repo Settings > Pages > Build and deployment > Deploy from a branch (main, /)."
fi
echo "Done."
