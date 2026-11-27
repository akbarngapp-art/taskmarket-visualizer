#!/usr/bin/env python3
"""Fetch Taskmarket public market data for both chains and write static JSON.

Reads only the public, unauthenticated Taskmarket API
(https://api.taskmarket.dev). No key, no wallet, no writes to Taskmarket.
Run from the repository root:

    python3 scripts/fetch-data.py

Writes data/tempo.json, data/base.json and data/meta.json (atomic,
idempotent: same API answers produce byte-identical files).

HTTP is done with curl (system tool, preinstalled on GitHub runners):
this sandbox reaches the internet through an egress proxy that closes
connections in a way Python's urllib cannot read reliably, while curl
handles the same URLs without errors.

Amounts from the API are in smallest units (6 decimals: OUSD on Tempo,
USDC on Base). They are stored untouched; the site divides by 1e6.
Task-list pagination covers the last 90 days and is reduced to aggregates
(distinct posters per ISO week, top posters, expired/cancelled totals) so
no full task list ships to the browser.
"""

import json
import os
import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone

API_BASE = "https://api.taskmarket.dev/api"
USER_AGENT = "taskmarket-visualizer-fetch/1.0 (bounty TSK-BRK611AN)"
CHAINS = [
    {"chainId": 4217, "name": "tempo", "currency": "OUSD", "file": "tempo.json"},
    {"chainId": 8453, "name": "base", "currency": "USDC", "file": "base.json"},
]
TIME_SERIES_RANGES = ["7d", "30d", "90d", "all"]
TIME_SERIES_DAY_RANGES = ["7d", "30d", "90d", "all"]
TIME_SERIES_WEEK_RANGES = ["90d", "all"]
HEATMAPS = [("mode", "7d"), ("mode", "30d"), ("hourOfWeek", "7d")]
FEED_LIMIT = 50  # API rejects limit>50 with HTTP 400; paginate for 100
FEED_PAGES = 2
TASKS_PAGE_LIMIT = 100
TASKS_MAX_PAGES = 60
POSTER_WINDOW_DAYS = 90
RETRIES = 3
TIMEOUT_S = 30
REQUEST_DELAY_S = 0.15

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT, "data")


def log(msg):
    print("[fetch-data] " + msg, flush=True)


def get_json(path, params=None):
    """GET one API path with retries. Returns the parsed JSON dict/list.

    Uses curl, not urllib: this VM reaches the internet through an
    authenticated egress proxy, and the proxy closes connections in a way
    that makes Python's urllib raise IncompleteRead on some responses
    (curl handles the same URLs reliably). curl is preinstalled on
    GitHub-hosted runners, so the hourly workflow can use this as-is.
    """
    url = API_BASE + path
    if params:
        query = "&".join("%s=%s" % (k, v) for k, v in params.items())
        url += "?" + query
    last_err = None
    for attempt in range(1, RETRIES + 1):
        try:
            proc = subprocess.run(
                ["curl", "-fsSL", "--max-time", str(TIMEOUT_S),
                 "-H", "User-Agent: " + USER_AGENT, url],
                capture_output=True, timeout=TIMEOUT_S + 10)
            if proc.returncode != 0:
                raise RuntimeError("curl exit %d: %s"
                                   % (proc.returncode,
                                      proc.stderr.decode("utf-8", "replace").strip()))
            data = json.loads(proc.stdout.decode("utf-8"))
            time.sleep(REQUEST_DELAY_S)
            return data
        except (RuntimeError, json.JSONDecodeError, subprocess.TimeoutExpired) as err:
            last_err = err
            log("attempt %d/%d failed for %s: %s" % (attempt, RETRIES, url, err))
            if attempt < RETRIES:
                time.sleep(2 ** (attempt - 1))
    raise RuntimeError("failed to fetch %s after %d attempts: %s"
                       % (url, RETRIES, last_err))


def to_int(value):
    try:
        return int(value)
    except (TypeError, ValueError):
        return 0


def week_monday(iso_ts):
    """Monday (YYYY-MM-DD) of the ISO week containing the timestamp."""
    dt = datetime.fromisoformat(iso_ts.replace("Z", "+00:00"))
    monday = dt.date() - timedelta(days=dt.weekday())
    return monday.isoformat()


def fetch_open_tasks(chain_id):
    """Count currently open tasks via /tasks?status=open (all ages).

    market/stats reports openTasks as one platform-wide total, so the
    per-chain split is counted here from the live task list.
    Returns {"count", "reward"} with reward in smallest units.
    """
    count = 0
    reward = 0
    cursor = None
    pages = 0
    while True:
        params = {"chainId": chain_id, "status": "open", "sort": "newest",
                  "limit": TASKS_PAGE_LIMIT}
        if cursor:
            params["cursor"] = cursor
        page = get_json("/tasks", params)
        tasks = page.get("tasks", [])
        pages += 1
        for task in tasks:
            count += 1
            reward += to_int(task.get("reward"))
        if not page.get("hasMore") or pages >= TASKS_MAX_PAGES:
            break
        cursor = page.get("nextCursor")
        if not cursor:
            break
    return {"count": count, "reward": reward, "pages": pages}


def fetch_tasks_window(chain_id, cutoff):
    """Paginate /api/tasks newest-first until createdAt < cutoff.

    Returns (weeks, top_posters, died, totals, pages). weeks is a list of
    {"week", "posters", "tasks", "rewardPosted"} sorted by week.
    Only aggregate values are kept; individual tasks are discarded.
    """
    per_week = {}
    poster_reward = {}
    poster_tasks = {}
    died = {"expired": 0, "cancelled": 0, "expiredReward": 0,
            "cancelledReward": 0}
    total_tasks = 0
    total_reward = 0
    distinct_posters = set()
    pages = 0
    cursor = None
    while True:
        params = {"chainId": chain_id, "sort": "newest",
                  "limit": TASKS_PAGE_LIMIT}
        if cursor:
            params["cursor"] = cursor
        page = get_json("/tasks", params)
        tasks = page.get("tasks", [])
        pages += 1
        if not tasks:
            break
        stop = False
        for task in tasks:
            created = task.get("createdAt") or ""
            if created < cutoff:
                stop = True
                break
            total_tasks += 1
            reward = to_int(task.get("reward"))
            total_reward += reward
            requester = task.get("requester") or ""
            distinct_posters.add(requester)
            week = week_monday(created)
            slot = per_week.setdefault(
                week, {"posters": set(), "tasks": 0, "rewardPosted": 0})
            slot["posters"].add(requester)
            slot["tasks"] += 1
            slot["rewardPosted"] += reward
            poster_reward[requester] = poster_reward.get(requester, 0) + reward
            poster_tasks[requester] = poster_tasks.get(requester, 0) + 1
            status = task.get("status")
            if status == "expired":
                died["expired"] += 1
                died["expiredReward"] += reward
            elif status == "cancelled":
                died["cancelled"] += 1
                died["cancelledReward"] += reward
        if stop or not page.get("hasMore") or pages >= TASKS_MAX_PAGES:
            break
        cursor = page.get("nextCursor")
        if not cursor:
            break
    weeks = [
        {"week": w, "posters": len(v["posters"]), "tasks": v["tasks"],
         "rewardPosted": v["rewardPosted"]}
        for w, v in sorted(per_week.items())
    ]
    top = sorted(poster_reward.items(), key=lambda kv: (-kv[1], kv[0]))[:10]
    top_posters = [
        {"requester": addr, "tasks": poster_tasks.get(addr, 0),
         "reward": reward}
        for addr, reward in top
    ]
    totals = {"tasks90d": total_tasks, "rewardPosted90d": total_reward,
              "distinctPosters90d": len(distinct_posters)}
    return weeks, top_posters, died, totals, pages


def fetch_chain(chain, fetched_at, cutoff):
    """Fetch every endpoint for one chain. Returns the chain data dict."""
    chain_id = chain["chainId"]
    log("chain %s (%d)" % (chain["name"], chain_id))
    market_stats = get_json("/market/stats", {"chainId": chain_id})
    breakdowns = get_json("/stats/breakdowns", {"chainId": chain_id})
    series = {}
    for rng in TIME_SERIES_DAY_RANGES:
        key = rng + "_day"
        series[key] = get_json("/stats/platform-time-series",
                               {"chainId": chain_id, "range": rng,
                                "bucket": "day"})
    for rng in TIME_SERIES_WEEK_RANGES:
        key = rng + "_week"
        series[key] = get_json("/stats/platform-time-series",
                               {"chainId": chain_id, "range": rng,
                                "bucket": "week"})
    heatmaps = {}
    for dimension, rng in HEATMAPS:
        key = dimension + "_" + rng
        heatmaps[key] = get_json("/stats/activity-heatmap",
                                 {"chainId": chain_id, "range": rng,
                                  "dimension": dimension})
    feed_items = []
    feed_cursor = None
    for _ in range(FEED_PAGES):
        params = {"chainId": chain_id, "limit": FEED_LIMIT}
        if feed_cursor:
            params["cursor"] = feed_cursor
        feed_page = get_json("/stats/activity-feed", params)
        feed_items.extend(feed_page.get("items", []))
        feed_cursor = feed_page.get("nextCursor")
        if not feed_cursor:
            break
    open_live = fetch_open_tasks(chain_id)
    log("chain %s: %d open tasks live (%d pages)"
        % (chain["name"], open_live["count"], open_live["pages"]))
    weeks, top_posters, died, totals, pages = fetch_tasks_window(
        chain_id, cutoff)
    log("chain %s: %d task pages, %d tasks in 90d window"
        % (chain["name"], pages, totals["tasks90d"]))
    return {
        "chainId": chain_id,
        "chain": chain["name"],
        "currency": chain["currency"],
        "fetchedAt": fetched_at,
        "marketStats": market_stats,
        "breakdowns": breakdowns,
        "timeSeries": series,
        "heatmaps": heatmaps,
        "activityFeed": feed_items,
        "openTasksLive": open_live,
        "posters": {
            "weeks": weeks,
            "total90d": totals["distinctPosters90d"],
            "top10": top_posters,
            "died90d": died,
            "posted90d": {"tasks": totals["tasks90d"],
                          "reward": totals["rewardPosted90d"]},
        },
        "taskPagesFetched": pages,
    }


def atomic_write_json(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(obj, fh, ensure_ascii=False, sort_keys=True, indent=1)
        fh.write("\n")
    os.replace(tmp, path)


def main():
    started = time.time()
    fetched_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    cutoff_dt = datetime.now(timezone.utc) - timedelta(days=POSTER_WINDOW_DAYS)
    cutoff = cutoff_dt.strftime("%Y-%m-%dT%H:%M:%SZ")
    log("fetching at %s (task window since %s)" % (fetched_at, cutoff))
    os.makedirs(DATA_DIR, exist_ok=True)
    endpoints = [
        "GET /api/market/stats?chainId={chainId}",
        "GET /api/stats/breakdowns?chainId={chainId}",
        "GET /api/stats/platform-time-series?chainId={chainId}&range={7d|30d|90d|all}&bucket={day|week}",
        "GET /api/stats/activity-heatmap?chainId={chainId}&range={7d|30d}&dimension={mode|hourOfWeek}",
        "GET /api/stats/activity-feed?chainId={chainId}&limit=50&cursor={cursor} (2 pages, 100 items; API caps limit at 50)",
        "GET /api/tasks?chainId={chainId}&status=open&sort=newest&limit=100&cursor={cursor} (open-task census, all ages)",
        "GET /api/tasks?chainId={chainId}&sort=newest&limit=100&cursor={cursor} (paginated, last 90 days)",
    ]
    results = {}
    for chain in CHAINS:
        try:
            results[chain["file"]] = fetch_chain(chain, fetched_at, cutoff)
        except Exception as err:
            log("ERROR chain %s: %s" % (chain["name"], err))
            raise
    meta = {
        "fetchedAt": fetched_at,
        "generator": "scripts/fetch-data.py",
        "endpoints": endpoints,
        "chains": [c["chainId"] for c in CHAINS],
        "posterWindowDays": POSTER_WINDOW_DAYS,
        "durationSeconds": round(time.time() - started, 1),
        "notes": (
            "Amounts are smallest units (6 decimals). "
            "Market stats, breakdowns and the time series are platform-wide: "
            "the API returns the same values for both chains. Active wallets "
            "and paid workers differ per chain, as do the heatmap, the "
            "activity feed and the poster counts. Open tasks by chain are "
            "counted live from the task list (openTasksLive). "
            "Hour-of-week heatmap rows use the API day index 0=Sunday. "
            "Posters are distinct task requester addresses per ISO week, "
            "computed from the paginated task list; no names are attached "
            "to addresses."
        ),
    }
    for chain in CHAINS:
        atomic_write_json(os.path.join(DATA_DIR, chain["file"]),
                          results[chain["file"]])
        log("wrote data/%s" % chain["file"])
    atomic_write_json(os.path.join(DATA_DIR, "meta.json"), meta)
    log("wrote data/meta.json in %.1fs" % (time.time() - started))
    return 0


if __name__ == "__main__":
    sys.exit(main())
