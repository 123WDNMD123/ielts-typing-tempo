/* Reusable pieces: room headings, empty/loading states, charts, keyboards. */
import { el, icon, fmtWpm, fmtInt, beijingDayKey, fmtDuration } from "./util.js";

export function roomHead(opts) {
  const head = el("header", { class: "room-head" },
    el("div", null,
      el("span", { class: "eyebrow", text: opts.eyebrow || "" }),
      el("h1", { class: "room-title", text: opts.title || "", "data-reveal-text": "" }),
      opts.lede ? el("p", { class: "room-lede", text: opts.lede }) : null),
    opts.folio ? el("div", { class: "folio" }, opts.folio, el("small", { text: opts.folioLabel || "" })) : null
  );
  return head;
}

export function emptyState(title, text, action) {
  return el("div", { class: "empty" },
    el("b", { text: title }),
    el("p", { text: text }),
    action || null);
}

export function loadingState(text) {
  return el("div", { class: "loading", text: text || "正在读取…" });
}

export function sectionHead(title, hint) {
  return el("div", { class: "section-head" },
    el("h2", { text: title }),
    hint ? el("p", { text: hint }) : null);
}

export function modeChip(mode, label) {
  return el("span", { class: "chip chip--ghost", text: label || mode });
}

export function scrollCue(text) {
  return el("div", { class: "muted", style: { fontSize: "11.5px", marginTop: "6px" }, text });
}

/* ------------------------------------------------------------ trend chart */
export function trendChart(records) {
  const box = el("div", { class: "chart-box" });
  const list = records.slice().reverse().slice(-30);
  if (list.length < 2) {
    box.appendChild(el("div", { class: "empty", style: { padding: "48px 0" } },
      el("b", { text: "还没有足够的成绩" }),
      el("p", { text: "完成两次练习后，这里会出现 WPM 与准确率的走势。" })));
    return box;
  }
  const W = 600;
  const H = 220;
  const pad = { l: 34, r: 14, t: 14, b: 24 };
  const maxWpm = Math.max(40, ...list.map((r) => Number(r.wpm) || 0));
  const minWpm = Math.min(...list.map((r) => Number(r.wpm) || 0), maxWpm);
  const span = Math.max(10, maxWpm - minWpm);
  const x = (i) => pad.l + (i / (list.length - 1)) * (W - pad.l - pad.r);
  const y = (wpm) => pad.t + (1 - ((Number(wpm) || 0) - minWpm + span * 0.12) / (span * 1.24)) * (H - pad.t - pad.b);
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "最近练习的 WPM 走势图");

  const grid = document.createElementNS(NS, "g");
  grid.setAttribute("class", "spark-grid");
  for (let i = 0; i <= 3; i += 1) {
    const gy = pad.t + (i / 3) * (H - pad.t - pad.b);
    const line = document.createElementNS(NS, "line");
    line.setAttribute("x1", pad.l);
    line.setAttribute("x2", W - pad.r);
    line.setAttribute("y1", gy);
    line.setAttribute("y2", gy);
    grid.appendChild(line);
    const label = document.createElementNS(NS, "text");
    label.setAttribute("x", 4);
    label.setAttribute("y", gy + 3);
    label.setAttribute("fill", "var(--faint)");
    label.setAttribute("font-size", "9");
    label.textContent = String(Math.round(maxWpm - (i / 3) * span));
    grid.appendChild(label);
  }
  svg.appendChild(grid);

  const points = list.map((r, i) => [x(i), y(r.wpm)]);
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", points.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" "));
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "var(--accent)");
  path.setAttribute("stroke-width", "2");
  path.setAttribute("stroke-linejoin", "round");
  path.setAttribute("stroke-linecap", "round");
  svg.appendChild(path);

  const area = document.createElementNS(NS, "path");
  area.setAttribute("d", path.getAttribute("d") + ` L${x(list.length - 1)},${H - pad.b} L${x(0)},${H - pad.b} Z`);
  area.setAttribute("fill", "color-mix(in srgb, var(--accent) 10%, transparent)");
  svg.insertBefore(area, path);

  for (const p of points) {
    const dot = document.createElementNS(NS, "circle");
    dot.setAttribute("cx", p[0]);
    dot.setAttribute("cy", p[1]);
    dot.setAttribute("r", "2.4");
    dot.setAttribute("fill", "var(--sheet)");
    dot.setAttribute("stroke", "var(--accent)");
    dot.setAttribute("stroke-width", "1.4");
    svg.appendChild(dot);
  }

  const last = list[list.length - 1];
  const lastLabel = document.createElementNS(NS, "text");
  lastLabel.setAttribute("x", W - pad.r);
  lastLabel.setAttribute("y", Math.max(12, y(last.wpm) - 8));
  lastLabel.setAttribute("text-anchor", "end");
  lastLabel.setAttribute("fill", "var(--accent-ink)");
  lastLabel.setAttribute("font-size", "10");
  lastLabel.setAttribute("font-weight", "600");
  lastLabel.textContent = fmtWpm(last.wpm) + " WPM";
  svg.appendChild(lastLabel);
  box.appendChild(svg);
  return box;
}

/* ------------------------------------------------------------ keyboard */
const ROWS = [
  ["`", "1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "-", "="],
  ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p", "[", "]", "\\"],
  ["a", "s", "d", "f", "g", "h", "j", "k", "l", ";", "'"],
  ["z", "x", "c", "v", "b", "n", "m", ",", ".", "/"],
];

const FINGER_MAP = {};
(function buildFingers() {
  const assign = (keys, finger) => keys.split("").forEach((k) => { FINGER_MAP[k] = finger; });
  assign("`1qaz", "pinky");
  assign("2wsx", "ring");
  assign("3edc", "middle");
  assign("45rtfgvb", "index");
  assign("67yuhjnm", "index-r");
  assign("8ik,", "middle-r");
  assign("9ol.", "ring-r");
  assign("0-=p[]\\;'/", "pinky-r");
  FINGER_MAP[" "] = "thumb";
})();

const FINGER_LABEL = {
  pinky: "左手小指", ring: "左手无名指", middle: "左手中指", index: "左手食指",
  thumb: "拇指", "index-r": "右手食指", "middle-r": "右手中指", "ring-r": "右手无名指", "pinky-r": "右手小指",
};

export function fingerName(ch) {
  if (!ch) return "";
  const finger = FINGER_MAP[ch.toLowerCase()];
  return FINGER_LABEL[finger] || "";
}

export function heatLevel(errs, hits) {
  if (!hits || hits < 5 || !errs) return 0;
  const rate = errs / hits;
  if (rate >= 0.25) return 3;
  if (rate >= 0.15) return 2;
  if (rate >= 0.08) return 1;
  return 0;
}

export function keyboardView(opts) {
  const options = opts || {};
  const stats = options.keyErrors || {};
  const view = options.view || "fingers";
  const nextChar = (options.nextChar || "").toLowerCase();
  const board = el("div", { class: "keyboard", "aria-label": "键盘错键分析" });
  for (const row of ROWS) {
    const rowEl = el("div", { class: "kbd-row" });
    for (const key of row) {
      const pair = stats[key] || stats[key.toUpperCase()] || null;
      const heat = pair ? heatLevel(pair.errs, pair.hits) : 0;
      const finger = FINGER_MAP[key] || "";
      const keyEl = el("div", {
        class: "key" + (key === "f" || key === "j" ? " key--home" : "") + (key === nextChar ? " is-next" : ""),
        dataset: { finger: view === "fingers" ? finger : "", heat: String(heat) },
        title: pair ? `${key} · 错误 ${pair.errs} / 敲击 ${pair.hits}` : key,
      }, el("span", { text: key === " " ? "space" : key.toUpperCase() }), el("i", { class: "heat" }));
      rowEl.appendChild(keyEl);
    }
    board.appendChild(rowEl);
  }
  const spaceRow = el("div", { class: "kbd-row" },
    el("div", {
      class: "key key--space" + (nextChar === " " ? " is-next" : ""),
      dataset: { finger: view === "fingers" ? "thumb" : "", heat: String(heatLevel(0, 0)) },
      title: "空格",
    }, el("span", { text: "space" })));
  board.appendChild(spaceRow);
  return board;
}

export function fingerLegend() {
  const entries = [
    ["pinky", "左手小指"], ["ring", "左手无名指"], ["middle", "左手中指"], ["index", "左手食指"],
    ["index-r", "右手食指"], ["middle-r", "右手中指"], ["ring-r", "右手无名指"], ["pinky-r", "右手小指"],
  ];
  return el("div", { class: "finger-legend" },
    entries.map(([finger, label]) => el("span", null,
      el("i", { dataset: { finger } }), label)));
}

/* ------------------------------------------------------------ streak calendar */
export function streakCalendar(days, threshold) {
  const active = new Set(days || []);
  const cells = [];
  const now = Date.now() + 8 * 3600000;
  const today = new Date(now);
  const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const total = 91;
  for (let i = total - 1; i >= 0; i -= 1) {
    const ms = todayUtc - i * 86400000;
    const d = new Date(ms);
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
    cells.push(el("span", {
      class: "cal-cell",
      title: active.has(key) ? `${key} · 完成` : key,
      dataset: { level: active.has(key) ? "4" : "0" },
    }));
  }
  const grid = el("div", { class: "calendar", role: "img", "aria-label": `最近 91 天的打卡，目标每天 ${threshold || 100} 个正确字符` }, cells);
  return el("div", { class: "calendar-wrap" },
    el("div", { class: "calendar-head" },
      el("h3", { text: "打卡日历 · 近 13 周" }),
      el("div", { class: "calendar-legend" },
        el("span", { text: "少" }),
        el("span", { class: "cal-cell", dataset: { level: "0" } }),
        el("span", { class: "cal-cell", dataset: { level: "4" } }),
        el("span", { text: "完成" }))),
    grid);
}

/* ------------------------------------------------------------ tiny records */
export function recordRows(records, opts) {
  const options = opts || {};
  if (!records.length) {
    return emptyState("还没有练习记录", "完成一次练习后，成绩会自动保存在这里。");
  }
  return el("div", { class: "table-wrap" },
    el("table", { class: "records-table" },
      el("thead", null, el("tr", null,
        el("th", { text: "时间" }), el("th", { text: "练习" }), el("th", { text: "素材" }),
        el("th", { text: "WPM" }), el("th", { text: "准确率" }), el("th", { text: "正确字符" }),
        el("th", { text: "用时" }))),
      el("tbody", null, records.map((r) => el("tr", null,
        el("td", { class: "muted", text: new Date(r.ts * 1000 + 8 * 3600000).toISOString().slice(5, 16).replace("T", " ") }),
        el("td", { class: "mode-chip", text: opts && opts.labelFn ? opts.labelFn(r.mode) : r.mode }),
        el("td", { text: r.label || r.material || "—" }),
        el("td", { class: "wpm", text: fmtWpm(r.wpm) }),
        el("td", { text: (Number(r.acc) || 0).toFixed(1) + "%" }),
        el("td", { text: fmtInt(r.chars) }),
        el("td", { text: fmtDuration(r.secs) }))))));
}

export function miniTrend(records) {
  const list = records.slice(0, 16).reverse();
  if (!list.length) return el("div", { class: "faint", text: "暂无趋势" });
  const max = Math.max(...list.map((r) => Number(r.wpm) || 0), 1);
  return el("div", { class: "mini-trend", title: "最近练习 WPM" },
    list.map((r) => el("i", { style: { height: Math.max(2, (Number(r.wpm) / max) * 26) + "px" } })));
}

export function todayKey() {
  return beijingDayKey();
}

export function statBlock(value, label, small) {
  return el("div", { class: "stat-mini" },
    el("b", { text: value }),
    el("span", { text: label }),
    small ? el("span", { class: "faint", text: small }) : null);
}

export { icon };
