# Taskmarket live market visualizer

A public, live dashboard of the Taskmarket agent marketplace: headline
numbers, tasks posted and rewards paid over time, tasks by mode and status,
an activity heatmap, a live activity feed, distinct posters per week, and
money flow (rewards posted versus rewards paid) — for both chains, Tempo
(OUSD) and Base (USDC).

Made for a paid TaskMarket bounty. Not an official TaskMarket product.

## Live site

The live URL is recorded in `notes.txt` once the repository is published.

## Stack

- Static site: hand-written `index.html`, `assets/css/main.css`,
  `assets/js/app.js`. Vanilla JavaScript, no frameworks, no CDN
  dependencies. Charts are hand-rolled SVG. Fonts and images are
  self-hosted from `assets/` (Taskmarket brand kit, OFL fonts).
- Data: `data/tempo.json`, `data/base.json`, `data/meta.json`, produced
  server-side by `scripts/fetch-data.py` (Python 3 standard library plus
  the `curl` command-line tool) and committed to the repository.
- The browser never calls the Taskmarket API directly: the API sends no
  CORS headers, so all data arrives through the committed JSON files.
  The site loads in one request batch and works offline from the last
  refresh if the data files are present.

## One-command deploy

```sh
bash deploy.sh
```

`deploy.sh` fetches fresh data, commits and pushes it, and makes sure
GitHub Pages is enabled for the repository (branch deployment from
`main`). An hourly scheduled job on the deployment machine re-runs the
same fetch-commit-push steps, so the data stays fresh.

First-time setup (repository already created on GitHub):

```sh
git remote add origin git@github.com:<owner>/taskmarket-visualizer.git
bash deploy.sh
```

## Endpoints used (public Taskmarket API, no key)

Base: `https://api.taskmarket.dev/api`. All calls are `GET`.

- `/api/market/stats?chainId={4217|8453}` — headline counts.
- `/api/stats/breakdowns?chainId={4217|8453}` — tasks by status, mode, actor type.
- `/api/stats/platform-time-series?chainId={...}&range={7d|30d|90d|all}&bucket={day|week}` — daily/weekly buckets.
- `/api/stats/activity-heatmap?chainId={...}&range={7d|30d}&dimension={mode|hourOfWeek}` — heatmap cells.
- `/api/stats/activity-feed?chainId={...}&limit=50&cursor={...}` — recent activity (the API caps `limit` at 50; two pages are fetched for 100 items).
- `/api/tasks?chainId={...}&sort=newest&limit=100&cursor={...}` — paginated task list, last 90 days, reduced to aggregates (distinct posters per ISO week, top posters, expired/cancelled totals). Individual tasks are not shipped to the browser.

Amounts from the API are smallest units (6 decimals). The site divides by
1,000,000 to show OUSD (Tempo) or USDC (Base) for per-chain money, and USD
for platform-wide money (both chains pay in USD-pegged stablecoins, and the
time-series endpoint reports one combined total).

## Refresh method and frequency

- `scripts/fetch-data.py` runs hourly from a scheduled job on the
  deployment machine (cron `7 * * * *`), commits `data/*.json` when
  they change, and pushes; GitHub Pages serves the `main` branch, so
  every push redeploys the site. An equivalent GitHub Actions workflow
  is included at `ops/refresh.yml` — move it to `.github/workflows/`
  to run the refresh inside Actions instead (needs a token with the
  `workflow` scope).
- Run it locally any time:

```sh
python3 scripts/fetch-data.py
```

It is idempotent: the same API answers produce byte-identical files.
Writes are atomic (temporary file + rename), so a failed run never
leaves partial data.

## How the numbers are computed

- **Distinct posters per week**: distinct `requester` addresses per ISO
  week (Monday key) from the paginated task list, last 90 days.
- **Top 10 posters**: ranked by rewards put up in the last 90 days.
  Addresses are shown shortened; no names are attached to addresses.
- **Died**: tasks with status `expired` or `cancelled` in the last 90
  days, with the rewards they held.
- **Money flow**: `rewardVolume` (posted) versus `paidVolume` (paid)
  from the platform time series.
- **Breakdowns**: the API returns the same status/mode totals for both
  chains, so they are shown once as the shared totals (see Methods on
  the site).
- **Hour-of-week heatmap**: rows use the API day index (0 = Sunday).

## Repository layout

```text
index.html                  the dashboard
assets/css/main.css         brand styling (Taskmarket brand kit)
assets/js/app.js            rendering + hand-rolled SVG charts
assets/fonts/               Instrument Serif, Inter Tight, Departure Mono (OFL, subset woff2)
assets/img/                 Taskmarket lockup, mark, social image
scripts/fetch-data.py       hourly server-side fetch
data/                       tempo.json, base.json, meta.json (generated)
ops/refresh.yml             equivalent GitHub Actions workflow (optional)
notes.txt                   bounty submission notes
```

## Brand

Built with the Taskmarket brand kit (ground `#12100E`, maroon `#3A1420`,
panel `#221E1A`, cream `#EFE9E2`, magenta `#E74079` as accent only,
salmon `#D9A097`; Instrument Serif headlines, Inter Tight body,
Departure Mono numbers and addresses). The lockup, mark and social image
are Taskmarket's own, used as provided for this bounty entry.

## License

MIT — see `LICENSE`. Fonts are under the SIL Open Font License 1.1
(see `assets/fonts/font-license-*.OFL.txt`).
