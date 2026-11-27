#!/usr/bin/env bash
# One-command deploy for the Taskmarket live market visualizer.
# Fetches fresh data, commits and pushes it, and makes sure GitHub Pages
# is enabled. The hourly workflow then keeps the site fresh.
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
  echo "Ensuring GitHub Pages is enabled..."
  gh api "repos/$(gh repo view --json nameWithOwner -q .nameWithOwner)/pages" \
    -X POST -f build_type=workflow 2>/dev/null \
    || echo "Pages already configured (or could not be changed automatically)."
  echo "Live site (once the workflow runs): https://$(gh repo view --json nameWithOwner -q .nameWithOwner | tr '[:upper:]' '[:lower:]' | tr '/' '.').github.io/$(basename "$(pwd)")/"
else
  echo "gh CLI not found; enable Pages manually: repo Settings > Pages > Build and deployment > GitHub Actions."
fi
echo "Done."
