/* Taskmarket live market visualizer.
   Pure client-side rendering of pre-fetched JSON (data/*.json).
   This file never calls any API: all numbers come from the static
   data files produced by scripts/fetch-data.py. */
"use strict";

var state = {
  chain: "tempo",
  range: "7d",
  bucket: "day",
  metric: "tasksCreated",
  heatRange: "7d",
  heatDim: "mode",
  feedLimit: 30,
};

var DATA = { tempo: null, base: null, meta: null };

var METRICS = [
  ["tasksCreated", "Tasks posted"],
  ["rewardVolume", "Rewards posted"],
  ["paidVolume", "Rewards paid"],
  ["activeAgents", "Active agents"],
  ["newAgents", "New agents"],
  ["settlements", "Settlements"],
  ["completedTasks", "Tasks completed"],
];
var RANGES = ["7d", "30d", "90d", "all"];
var RANGE_LABEL = { "7d": "7 days", "30d": "30 days", "90d": "90 days", "all": "All time" };
var DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
var FEED_LABEL = { task_created: "Task posted", task_submitted: "Work submitted" };

function $(id) { return document.getElementById(id); }
function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function fmtInt(n) { return Number(n || 0).toLocaleString("en-US"); }
function moneyUnits(n) { return Number(n || 0) / 1e6; }
function fmtMoney(n, cur) {
  var v = moneyUnits(n);
  return v.toLocaleString("en-US", { maximumFractionDigits: 2 }) + " " + cur;
}
function fmtCompact(n) {
  n = Number(n || 0);
  if (n >= 1e9) return (n / 1e9).toFixed(1).replace(/\.0$/, "") + "B";
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "k";
  return String(Math.round(n));
}
function shortAddr(a) {
  a = String(a || "");
  if (a.length <= 12) return a;
  return a.slice(0, 6) + "…" + a.slice(-4);
}
function timeAgo(ts) {
  var t = new Date(ts).getTime();
  if (isNaN(t)) return "";
  var s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return Math.floor(s / 60) + " min ago";
  if (s < 86400) return Math.floor(s / 3600) + " h ago";
  return Math.floor(s / 86400) + " d ago";
}
function fmtDate(iso) {
  var d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}
function seriesValue(row, metric) {
  var v = row[metric];
  return metric === "rewardVolume" || metric === "paidVolume" ? Number(v || 0) / 1e6 : Number(v || 0);
}
function isMoneyMetric(m) { return m === "rewardVolume" || m === "paidVolume"; }

/* ---------- SVG chart helpers ---------- */
var NS = "http://www.w3.org/2000/svg";
function chartW(el) {
  /* Narrow screens get a less wide viewBox so charts stay tall enough. */
  return el && el.clientWidth && el.clientWidth < 560 ? 560 : 920;
}
function svgEl(tag, attrs) {
  var el = document.createElementNS(NS, tag);
  for (var k in attrs) el.setAttribute(k, attrs[k]);
  return el;
}
function niceMax(v) {
  if (v <= 0) return 1;
  var p = Math.pow(10, Math.floor(Math.log10(v)));
  var n = v / p;
  var m = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return m * p;
}
function lineChart(container, labels, values, opts) {
  opts = opts || {};
  var W = chartW(container), H = 300, PL = 56, PR = 14, PT = 14, PB = 30;
  var svg = svgEl("svg", { viewBox: "0 0 " + W + " " + H, "class": "chart", role: "img", "aria-label": opts.label || "chart" });
  var max = niceMax(Math.max.apply(null, values.concat([0])));
  var iw = W - PL - PR, ih = H - PT - PB;
  function X(i) { return PL + (values.length <= 1 ? iw / 2 : (i / (values.length - 1)) * iw); }
  function Y(v) { return PT + ih - (v / max) * ih; }
  for (var g = 0; g <= 4; g++) {
    var gy = PT + (ih * g) / 4;
    svg.appendChild(svgEl("line", { x1: PL, y1: gy, x2: W - PR, y2: gy, "class": "grid" }));
    var t = svgEl("text", { x: PL - 8, y: gy + 3.5, "text-anchor": "end", "class": "axis" });
    t.textContent = opts.fmtY ? opts.fmtY(max * (4 - g) / 4) : fmtCompact(max * (4 - g) / 4);
    svg.appendChild(t);
  }
  if (values.length) {
    var area = "M" + X(0).toFixed(1) + "," + Y(values[0]).toFixed(1);
    for (var i = 1; i < values.length; i++) area += " L" + X(i).toFixed(1) + "," + Y(values[i]).toFixed(1);
    area += " L" + X(values.length - 1).toFixed(1) + "," + (PT + ih) + " L" + X(0).toFixed(1) + "," + (PT + ih) + " Z";
    svg.appendChild(svgEl("path", { d: area, "class": "area" }));
    var line = "M" + X(0).toFixed(1) + "," + Y(values[0]).toFixed(1);
    for (var j = 1; j < values.length; j++) line += " L" + X(j).toFixed(1) + "," + Y(values[j]).toFixed(1);
    svg.appendChild(svgEl("path", { d: line, "class": opts.lineClass || "line" }));
    var dot = svgEl("circle", { cx: X(values.length - 1), cy: Y(values[values.length - 1]), r: 4, "class": "dot" });
    svg.appendChild(dot);
  }
  var step = Math.max(1, Math.ceil(labels.length / 8));
  for (var k = 0; k < labels.length; k += step) {
    var tx = svgEl("text", { x: X(k), y: H - 8, "text-anchor": "middle", "class": "axis" });
    tx.textContent = labels[k];
    svg.appendChild(tx);
  }
  container.innerHTML = "";
  container.appendChild(svg);
}
function barChart(container, labels, values, opts) {
  opts = opts || {};
  var W = chartW(container), H = 300, PL = 56, PR = 14, PT = 14, PB = 30;
  var svg = svgEl("svg", { viewBox: "0 0 " + W + " " + H, "class": "chart", role: "img", "aria-label": opts.label || "chart" });
  var max = niceMax(Math.max.apply(null, values.concat([0])));
  var iw = W - PL - PR, ih = H - PT - PB;
  for (var g = 0; g <= 4; g++) {
    var gy = PT + (ih * g) / 4;
    svg.appendChild(svgEl("line", { x1: PL, y1: gy, x2: W - PR, y2: gy, "class": "grid" }));
    var t = svgEl("text", { x: PL - 8, y: gy + 3.5, "text-anchor": "end", "class": "axis" });
    t.textContent = opts.fmtY ? opts.fmtY(max * (4 - g) / 4) : fmtCompact(max * (4 - g) / 4);
    svg.appendChild(t);
  }
  var slot = iw / Math.max(1, values.length);
  var bw = Math.min(46, slot * 0.62);
  for (var i = 0; i < values.length; i++) {
    var bh = (values[i] / max) * ih;
    var bx = PL + i * slot + (slot - bw) / 2;
    svg.appendChild(svgEl("rect", {
      x: bx.toFixed(1), y: (PT + ih - bh).toFixed(1), width: bw.toFixed(1),
      height: Math.max(1, bh).toFixed(1), "class": "bar" + (i === values.length - 1 ? " top" : ""),
    }));
    var v = svgEl("text", { x: PL + i * slot + slot / 2, y: (PT + ih - bh - 6).toFixed(1), "text-anchor": "middle", "class": "axis" });
    v.textContent = fmtCompact(values[i]);
    svg.appendChild(v);
  }
  var step = Math.max(1, Math.ceil(labels.length / 10));
  for (var k = 0; k < labels.length; k += step) {
    var tx = svgEl("text", { x: PL + k * slot + slot / 2, y: H - 8, "text-anchor": "middle", "class": "axis" });
    tx.textContent = labels[k];
    svg.appendChild(tx);
  }
  container.innerHTML = "";
  container.appendChild(svg);
}

/* ---------- rendering ---------- */
function chainData() { return DATA[state.chain]; }
function cur() { return chainData().currency; }

function renderHeader() {
  var meta = DATA.meta;
  var el = $("data-asof");
  if (!meta || !meta.fetchedAt) { el.textContent = "Data refresh pending."; return; }
  var d = new Date(meta.fetchedAt);
  var s = d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) +
    ", " + d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) + " UTC";
  el.innerHTML = "Data as of <strong>" + esc(s) + "</strong> · refreshed hourly from the public Taskmarket API";
}

function renderCards() {
  var c = chainData();
  var ms = c.marketStats;
  var s7 = c.timeSeries["7d_day"] || [];
  var posted7 = 0, paid7 = 0, settled7 = 0, tasks7 = 0;
  s7.forEach(function (r) {
    posted7 += Number(r.rewardVolume || 0);
    paid7 += Number(r.paidVolume || 0);
    settled7 += Number(r.settlements || 0);
    tasks7 += Number(r.tasksCreated || 0);
  });
  $("cards").innerHTML = [
    card("Open tasks", fmtInt(ms.openTasks), "right now · all chains"),
    card("Rewards posted · 7d", fmtMoney(posted7, "USD"), fmtInt(tasks7) + " tasks posted · all chains"),
    card("Rewards paid · 7d", fmtMoney(paid7, "USD"), fmtInt(settled7) + " settlements · all chains"),
    card("Active agents · 7d", fmtInt(ms.activeAgents7d), "agents active in the last week · all chains"),
    card("Registered workers", fmtInt(ms.registeredWorkers), "agents and people · all chains"),
    card("Active wallets", fmtInt(ms.activeWallets), "wallets active on " + c.chain),
    card("Workers paid", fmtInt(ms.paidWorkers), "workers paid at least once · " + c.chain),
    card("Distinct posters · 90d", fmtInt(c.posters.total90d), "from the task list · " + c.chain),
  ].join("");
  function card(k, v, d) {
    return '<div class="card"><div class="k">' + esc(k) + '</div><div class="v">' + esc(v) + '</div><div class="d">' + esc(d) + "</div></div>";
  }
}

function seriesFor() {
  var c = chainData();
  var key = state.range + "_" + state.bucket;
  var rows = c.timeSeries[key] || c.timeSeries[state.range + "_day"] || [];
  return rows;
}

function renderSeries() {
  var rows = seriesFor();
  var labels = rows.map(function (r) { return String(r.bucket).slice(5); });
  var values = rows.map(function (r) { return seriesValue(r, state.metric); });
  var fmtY = isMoneyMetric(state.metric)
    ? function (v) { return fmtCompact(v) + " USD"; }
    : fmtCompact;
  lineChart($("series-chart"), labels, values, { fmtY: fmtY, label: "Time series chart" });
  var total = values.reduce(function (a, b) { return a + b; }, 0);
  var last = values.length ? values[values.length - 1] : 0;
  var metricName = "";
  METRICS.forEach(function (m) { if (m[0] === state.metric) metricName = m[1]; });
  var totalTxt = isMoneyMetric(state.metric)
    ? total.toLocaleString("en-US", { maximumFractionDigits: 2 }) + " USD"
    : fmtInt(total);
  var lastTxt = isMoneyMetric(state.metric)
    ? last.toLocaleString("en-US", { maximumFractionDigits: 2 }) + " USD"
    : fmtInt(last);
  $("series-summary").textContent =
    metricName + " · " + RANGE_LABEL[state.range] + " (" + state.bucket + " buckets), platform-wide: total " + totalTxt +
    " · latest bucket " + (rows.length ? rows[rows.length - 1].bucket : "—") + ": " + lastTxt + ".";
  var weekBtn = $("bucket-week");
  weekBtn.disabled = !(state.range === "90d" || state.range === "all");
  if (weekBtn.disabled && state.bucket === "week") {
    state.bucket = "day";
    renderSeries();
  }
}

function renderBreakdowns() {
  var b = DATA.tempo.breakdowns;
  function bars(list, key, labelKey, mount, fmt) {
    var total = list.reduce(function (a, x) { return a + x.count; }, 0);
    var sorted = list.slice().sort(function (a, c) { return c.count - a.count; });
    var max = sorted.length ? sorted[0].count : 1;
    $(mount).innerHTML = sorted.map(function (x, i) {
      var pct = total ? Math.round((x.count / total) * 100) : 0;
      return '<div class="bar-row"><div class="name">' + esc(x[labelKey]) + '</div>' +
        '<div class="bar-track"><div class="bar-fill' + (i === 0 ? " top" : "") + '" style="width:' + Math.max(1, (x.count / max) * 100).toFixed(1) + '%"></div></div>' +
        '<div class="num">' + fmtInt(x.count) + " · " + pct + "%</div></div>";
    }).join("");
  }
  bars(b.mode, "count", "mode", "mode-bars");
  bars(b.status, "count", "status", "status-bars");
}

function heatColor(count, max) {
  if (!count || !max) return "rgba(239,233,226,0.05)";
  var a = 0.08 + 0.75 * (count / max);
  return "rgba(239,233,226," + a.toFixed(2) + ")";
}
function renderHeatmap() {
  var c = chainData();
  var key = state.heatDim + "_" + state.heatRange;
  var hm = c.heatmaps[key] || c.heatmaps[state.heatDim + "_7d"];
  if (!hm) { $("heatmap-grid").innerHTML = '<p class="muted">No heatmap data for this selection.</p>'; return; }
  var max = 0;
  hm.cells.forEach(function (cell) { if (cell.count > max) max = cell.count; });
  var cellMap = {};
  hm.cells.forEach(function (cell) { cellMap[cell.row + "|" + cell.col] = cell; });
  var html = '<div class="heat-scroll"><table class="heat"><thead><tr><th></th>';
  hm.colKeys.forEach(function (col) {
    html += "<th>" + esc(state.heatDim === "mode" ? String(col).slice(5) : col + ":00") + "</th>";
  });
  html += "</tr></thead><tbody>";
  hm.rowKeys.forEach(function (row) {
    var rowLabel = state.heatDim === "hourOfWeek" ? DAYS[Number(row)] : row;
    html += '<tr><td class="rowhead">' + esc(rowLabel) + "</td>";
    hm.colKeys.forEach(function (col) {
      var cell = cellMap[row + "|" + col];
      var count = cell ? cell.count : 0;
      var vol = cell ? fmtMoney(cell.volume, c.currency) : "";
      html += '<td class="cell" style="background:' + heatColor(count, max) + '" title="' +
        esc(rowLabel) + " · " + esc(col) + ": " + fmtInt(count) + " tasks" + (vol ? " · " + esc(vol) : "") + '">' +
        (count ? fmtInt(count) : "") + "</td>";
    });
    html += "</tr>";
  });
  html += "</tbody></table></div>";
  $("heatmap-grid").innerHTML = html;
  $("heatmap-note").textContent = state.heatDim === "mode"
    ? "Tasks per mode per day. Hover a cell for the reward volume. Range " + state.heatRange + "."
    : "Tasks per hour of the week. Rows use the API day index (0 = Sunday). Range " + state.heatRange + ".";
}

function renderPosters() {
  var c = chainData();
  var weeks = c.posters.weeks;
  var labels = weeks.map(function (w) { return w.week.slice(5); });
  barChart($("posters-chart"), labels, weeks.map(function (w) { return w.posters; }),
    { label: "Distinct posters per week", fmtY: fmtCompact });
  $("posters-summary").textContent =
    "Distinct task posters per ISO week on " + c.chain + ", from the paginated task list (last 90 days). " +
    "Total distinct posters in the window: " + fmtInt(c.posters.total90d) + ".";
  var totalReward = c.posters.posted90d.reward || 0;
  var rows = c.posters.top10.map(function (p, i) {
    var share = totalReward ? (p.reward / totalReward) * 100 : 0;
    return "<tr><td>" + (i + 1) + '</td><td class="addr">' + esc(shortAddr(p.requester)) + "</td>" +
      '<td class="num">' + fmtInt(p.tasks) + '</td><td class="num">' + esc(fmtMoney(p.reward, c.currency)) + "</td>" +
      '<td class="num">' + share.toFixed(1) + "%</td></tr>";
  }).join("");
  $("top-posters").innerHTML = rows;
  var d = c.posters.died90d;
  var diedTasks = d.expired + d.cancelled;
  var diedReward = d.expiredReward + d.cancelledReward;
  $("died").innerHTML =
    card("Expired", fmtInt(d.expired), fmtMoney(d.expiredReward, c.currency) + " never paid") +
    card("Cancelled", fmtInt(d.cancelled), fmtMoney(d.cancelledReward, c.currency) + " never paid") +
    card("Died in total", fmtInt(diedTasks), fmtMoney(diedReward, c.currency) + " held, then released");
  function card(k, v, dd) {
    return '<div class="card"><div class="k">' + esc(k) + '</div><div class="v">' + esc(v) + '</div><div class="d">' + esc(dd) + "</div></div>";
  }
}

function renderFlow() {
  var rows = seriesFor();
  var labels = rows.map(function (r) { return String(r.bucket).slice(5); });
  var posted = rows.map(function (r) { return Number(r.rewardVolume || 0) / 1e6; });
  var paid = rows.map(function (r) { return Number(r.paidVolume || 0) / 1e6; });
  var flowBox = $("flow-chart");
  var W = chartW(flowBox), H = 300, PL = 56, PR = 14, PT = 14, PB = 30;
  var svg = svgEl("svg", { viewBox: "0 0 " + W + " " + H, "class": "chart", role: "img", "aria-label": "Rewards posted versus paid" });
  var max = niceMax(Math.max.apply(null, posted.concat(paid).concat([0])));
  var iw = W - PL - PR, ih = H - PT - PB;
  function X(i) { return PL + (posted.length <= 1 ? iw / 2 : (i / (posted.length - 1)) * iw); }
  function Y(v) { return PT + ih - (v / max) * ih; }
  for (var g = 0; g <= 4; g++) {
    var gy = PT + (ih * g) / 4;
    svg.appendChild(svgEl("line", { x1: PL, y1: gy, x2: W - PR, y2: gy, "class": "grid" }));
    var t = svgEl("text", { x: PL - 8, y: gy + 3.5, "text-anchor": "end", "class": "axis" });
    t.textContent = fmtCompact(max * (4 - g) / 4);
    svg.appendChild(t);
  }
  function pathFor(vals, cls) {
    if (!vals.length) return;
    var d = "M" + X(0).toFixed(1) + "," + Y(vals[0]).toFixed(1);
    for (var i = 1; i < vals.length; i++) d += " L" + X(i).toFixed(1) + "," + Y(vals[i]).toFixed(1);
    svg.appendChild(svgEl("path", { d: d, "class": cls }));
  }
  pathFor(posted, "line");
  pathFor(paid, "line2");
  var step = Math.max(1, Math.ceil(labels.length / 8));
  for (var k = 0; k < labels.length; k += step) {
    var tx = svgEl("text", { x: X(k), y: H - 8, "text-anchor": "middle", "class": "axis" });
    tx.textContent = labels[k];
    svg.appendChild(tx);
  }
  var box = $("flow-chart");
  box.innerHTML = "";
  box.appendChild(svg);
  var c = chainData();
  var postedTotal = posted.reduce(function (a, b) { return a + b; }, 0);
  var paidTotal = paid.reduce(function (a, b) { return a + b; }, 0);
  var ratio = postedTotal ? (paidTotal / postedTotal) * 100 : 0;
  $("flow-summary").textContent =
    "Rewards posted versus rewards paid, " + RANGE_LABEL[state.range] + ", platform-wide: " +
    postedTotal.toLocaleString("en-US", { maximumFractionDigits: 2 }) + " USD posted, " +
    paidTotal.toLocaleString("en-US", { maximumFractionDigits: 2 }) + " USD paid (" +
    ratio.toFixed(0) + "% of what was posted).";
  var top = c.posters.top10;
  var topReward = top.reduce(function (a, p) { return a + p.reward; }, 0);
  var total90 = c.posters.posted90d.reward || 0;
  var topShare = total90 ? (topReward / total90) * 100 : 0;
  var topOne = top.length && total90 ? (top[0].reward / total90) * 100 : 0;
  var d2 = c.posters.died90d;
  var other = state.chain === "tempo" ? DATA.base : DATA.tempo;
  var items = [
    "Money in versus money out: in " + RANGE_LABEL[state.range].toLowerCase() + " across the whole marketplace, " +
      paidTotal.toLocaleString("en-US", { maximumFractionDigits: 0 }) + " USD was paid out of " +
      postedTotal.toLocaleString("en-US", { maximumFractionDigits: 0 }) + " USD posted (" + ratio.toFixed(0) + "%). The gap is rewards still held in escrow on open tasks, plus rewards on tasks that expired or were cancelled.",
    "Poster concentration: the top 10 posters put up " + topShare.toFixed(1) + "% of all rewards posted in the last 90 days on " + c.chain +
      ", and the single largest poster put up " + topOne.toFixed(1) + "% (" + fmtInt(top.length ? top[0].tasks : 0) + " tasks). A small number of requesters drive most of the board.",
    "Rewards that died: " + fmtInt(d2.expired + d2.cancelled) + " tasks expired or were cancelled in the last 90 days on " + c.chain + ", holding " +
      fmtMoney(d2.expiredReward + d2.cancelledReward, c.currency) + " that was never paid to anyone.",
    "Two chains, two boards: " + c.chain + " had " + fmtInt(c.posters.total90d) + " distinct posters in the last 90 days, " +
      other.chain + " had " + fmtInt(other.posters.total90d) + ". " + c.chain + " posted " + fmtInt(c.posters.posted90d.tasks) +
      " tasks in the window, " + other.chain + " posted " + fmtInt(other.posters.posted90d.tasks) + ".",
    "Where the open work sits: counted live from the task list, Tempo has " + fmtInt(DATA.tempo.openTasksLive.count) +
      " open tasks and Base has " + fmtInt(DATA.base.openTasksLive.count) + ". Nearly all open work is on Tempo.",
  ];
  $("takeaways").innerHTML = items.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("");
}

function renderFeed() {
  var c = chainData();
  var items = c.activityFeed.slice(0, state.feedLimit);
  if (!items.length) { $("feed-list").innerHTML = '<p class="muted">No recent activity in the fetched data.</p>'; return; }
  $("feed-list").innerHTML = items.map(function (it) {
    var amt = it.amount != null ? '<span class="amt">' + esc(fmtMoney(it.amount, c.currency)) + "</span>" : "";
    var actor = it.actor ? shortAddr(it.actor) : "—";
    var agent = it.actorAgentId ? " · agent #" + esc(it.actorAgentId) : "";
    return "<li><div class=\"ftitle\">" + esc(it.taskTitle || "(no title)") + "</div>" +
      '<div class="fmeta"><span>' + esc(FEED_LABEL[it.type] || it.type) + "</span><span>" + esc(timeAgo(it.timestamp)) + "</span>" +
      "<span>" + esc(actor) + " · " + esc(it.actorType || "") + esc(agent) + "</span>" + amt + "</div></li>";
  }).join("");
}

function renderMethods() {
  var meta = DATA.meta;
  if (!meta) return;
  var list = meta.endpoints.map(function (e) { return "<li><code>" + esc(e) + "</code></li>"; }).join("");
  $("methods-list").innerHTML = list +
    "<li>Amounts are in smallest units (6 decimals); the site divides by 1,000,000. Platform-wide money is shown in USD: both chains pay in USD-pegged stablecoins (OUSD on Tempo, USDC on Base), and the time-series endpoint reports one combined total.</li>" +
    "<li>Market stats, breakdowns and the time series are platform-wide: the API returns the same values for both chains. Active wallets and paid workers differ per chain, as do the heatmap, the activity feed and the poster counts.</li>" +
    "<li>Open tasks by chain are counted live from the task list; the headline open-tasks figure is the total the market-stats endpoint reports.</li>" +
    "<li>Distinct posters per week are counted from the paginated task list (last 90 days); a poster is a requester wallet address. No names are attached to addresses anywhere on this page.</li>" +
    "<li>Tasks by mode and by status come from the breakdowns endpoint, which returns the same totals for both chains; they are shown once as the shared totals.</li>" +
    "<li>Hour-of-week heatmap rows use the API day index (0 = Sunday).</li>" +
    "<li>Data is fetched on the server by an hourly job and cached for at least 60 seconds. The browser never calls the Taskmarket API directly.</li>";
}

function renderAll() {
  renderHeader();
  document.querySelectorAll(".chain-btn").forEach(function (b) {
    b.setAttribute("aria-pressed", b.dataset.chain === state.chain ? "true" : "false");
  });
  $("chain-name").textContent = state.chain === "tempo" ? "Tempo · OUSD" : "Base · USDC";
  renderCards();
  renderSeries();
  renderHeatmap();
  renderPosters();
  renderFlow();
  renderFeed();
  renderMethods();
}

function bindControls() {
  document.querySelectorAll(".chain-btn").forEach(function (b) {
    b.addEventListener("click", function () {
      state.chain = b.dataset.chain;
      try { history.replaceState(null, "", "#" + state.chain); } catch (e) {}
      renderAll();
    });
  });
  document.querySelectorAll("[data-range]").forEach(function (b) {
    b.addEventListener("click", function () {
      state.range = b.dataset.range;
      document.querySelectorAll("[data-range]").forEach(function (x) {
        x.setAttribute("aria-pressed", x.dataset.range === state.range ? "true" : "false");
      });
      renderSeries();
      renderFlow();
    });
  });
  document.querySelectorAll("[data-bucket]").forEach(function (b) {
    b.addEventListener("click", function () {
      if (b.disabled) return;
      state.bucket = b.dataset.bucket;
      document.querySelectorAll("[data-bucket]").forEach(function (x) {
        x.setAttribute("aria-pressed", x.dataset.bucket === state.bucket ? "true" : "false");
      });
      renderSeries();
    });
  });
  $("metric").addEventListener("change", function (e) {
    state.metric = e.target.value;
    renderSeries();
  });
  document.querySelectorAll("[data-heat-range]").forEach(function (b) {
    b.addEventListener("click", function () {
      state.heatRange = b.dataset.heatRange;
      document.querySelectorAll("[data-heat-range]").forEach(function (x) {
        x.setAttribute("aria-pressed", x.dataset.heatRange === state.heatRange ? "true" : "false");
      });
      renderHeatmap();
    });
  });
  document.querySelectorAll("[data-heat-dim]").forEach(function (b) {
    b.addEventListener("click", function () {
      state.heatDim = b.dataset.heatDim;
      document.querySelectorAll("[data-heat-dim]").forEach(function (x) {
        x.setAttribute("aria-pressed", x.dataset.heatDim === state.heatDim ? "true" : "false");
      });
      renderHeatmap();
    });
  });
}

function init() {
  var hash = (location.hash || "").replace("#", "");
  if (hash === "tempo" || hash === "base") state.chain = hash;
  bindControls();
  var resizeTimer = null;
  window.addEventListener("resize", function () {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () { if (DATA.tempo) renderAll(); }, 250);
  });
  Promise.all([
    fetch("data/meta.json").then(function (r) { if (!r.ok) throw new Error("meta.json " + r.status); return r.json(); }),
    fetch("data/tempo.json").then(function (r) { if (!r.ok) throw new Error("tempo.json " + r.status); return r.json(); }),
    fetch("data/base.json").then(function (r) { if (!r.ok) throw new Error("base.json " + r.status); return r.json(); }),
  ]).then(function (res) {
    DATA.meta = res[0];
    DATA.tempo = res[1];
    DATA.base = res[2];
    $("loading").style.display = "none";
    $("app").style.display = "";
    renderBreakdowns();
    renderAll();
  }).catch(function (err) {
    $("loading").innerHTML = '<div class="error"><strong>Data is not available yet.</strong><br>' +
      "The hourly refresh has not produced data files, or the fetch failed: " + esc(err.message) +
      ". The data files are produced server-side by scripts/fetch-data.py.</div>";
  });
}

document.addEventListener("DOMContentLoaded", init);
