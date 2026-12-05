/* Tempo — small DOM, format and storage helpers shared by every view. */

const SVG_NS = "http://www.w3.org/2000/svg";

const ICONS = {
  search: ["M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Z", "m16.2 16.2 4.3 4.3"],
  arrowRight: ["M4 12h15", "m13 6 6 6-6 6"],
  arrowUpRight: ["M7 17 17 7", "M8 7h9v9"],
  chevronRight: ["m9 5 7 7-7 7"],
  chevronLeft: ["m15 5-7 7 7 7"],
  chevronDown: ["m6 9 6 6 6-6"],
  sliders: ["M4 7h9", "M17 7h3", "M4 12h3", "M11 12h9", "M4 17h9", "M17 17h3", "M13 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0", "M9 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0", "M15 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0"],
  sun: ["M12 4V2", "M12 22v-2", "M4 12H2", "M22 12h-2", "M5.6 5.6 4.2 4.2", "M19.8 19.8l-1.4-1.4", "M18.4 5.6l1.4-1.4", "M4.2 19.8l1.4-1.4", "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"],
  moon: ["M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5Z"],
  play: ["M8 5.5v13l11-6.5-11-6.5Z"],
  pause: ["M9 5v14", "M15 5v14"],
  volume: ["M4 10v4h3l4 4V6l-4 4H4Z", "M14.5 9.5a3.5 3.5 0 0 1 0 5", "M17 7a7 7 0 0 1 0 10"],
  volumeOff: ["M4 10v4h3l4 4V6l-4 4H4Z", "m15 10 4 4", "m19 10-4 4"],
  x: ["M6 6l12 12", "M18 6 6 18"],
  check: ["m5 12.5 4.5 4.5L19 5.5"],
  plus: ["M12 5v14", "M5 12h14"],
  trash: ["M4 7h16", "M9 7V4h6v3", "m6.5 7 1 13h9l1-13", "M10 11v5", "M14 11v5"],
  refresh: ["M20 11a8 8 0 1 0-2.3 6.3", "M20 5v6h-6"],
  flame: ["M12 3c3 3.5 1.5 5.5 3 7.5 1 .9 2 .2 2-.9 0-1-.4-2-1-2.6 3 1.7 4.5 4.4 4.5 7.1A8.5 8.5 0 0 1 12 22a8.5 8.5 0 0 1-8.5-8.5c0-4 2.4-7.3 6-9.5-.3 3 1 4.8 1 6 0 1.2 1.2 1.8 2 .8.9-1.2 1-3.2.5-4.8Z"],
  keyboard: ["M3 6h18v12H3z", "M6 10h.01", "M9.5 10h.01", "M13 10h.01", "M16.5 10h.01", "M6 13.5h.01", "M9.5 13.5h.01", "M13 13.5h.01", "M16.5 13.5h.01", "M8 16.5h8"],
  book: ["M4 5.5A2.5 2.5 0 0 1 6.5 3H20v18H6.5A2.5 2.5 0 0 1 4 18.5v-13Z", "M4 17.5A2.5 2.5 0 0 1 6.5 15H20"],
  chart: ["M4 20V4", "M4 20h16", "M8 16v-5", "M12.5 16V7", "M17 16v-8"],
  users: ["M8 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z", "M2 21c0-3.3 2.7-6 6-6s6 2.7 6 6", "M16 4.5a3.5 3.5 0 0 1 0 7", "M17.5 15.5c2.6.5 4.5 2.7 4.5 5.5"],
  home: ["M3 11 12 3l9 8", "M5.5 9.5V21h13V9.5"],
  clock: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z", "M12 7v5l3.5 2"],
  download: ["M12 3v12", "m7 10 5 5 5-5", "M4 20h16"],
  copy: ["M9 9h11v11H9z", "M5 15H4V4h11v1"],
  edit: ["M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3Z", "m13.5 6.5 3 3"],
  logout: ["M10 4H5v16h5", "M14 8l4 4-4 4", "M18 12H9"],
  lock: ["M6 10h12v10H6z", "M8.5 10V7a3.5 3.5 0 0 1 7 0v3"],
  spark: ["M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z", "M19 16l.7 2.3L22 19l-2.3.7L19 22l-.7-2.3L16 19l2.3-.7L19 16Z"],
  shuffle: ["M4 7h3l10 10h3", "M4 17h3l3-3", "M14 7h6v6", "M17 4l3 3-3 3"],
  star: ["M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9L12 3.5Z"],
  calendar: ["M4 6h16v15H4z", "M4 10h16", "M8 3v4", "M16 3v4"],
  target: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z", "M12 16.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Z", "M12 13.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z"],
  eye: ["M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z", "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"],
  info: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z", "M12 11v6", "M12 7.5h.01"],
  menu: ["M4 7h16", "M4 12h16", "M4 17h16"],
  more: ["M5 12h.01", "M12 12h.01", "M19 12h.01"],
  flag: ["M5 21V4", "M5 4h12l-2 4 2 4H5"],
  leaf: ["M4 20c0-8 5-13 16-14 0 9-5 14-13 14", "M4 20c4-4 7-7 12-9"],
  pen: ["M12 19l7-7 2 2-7 7-4 1 1-4Z", "M5 21V5a2 2 0 0 1 2-2h6"],
  headphones: ["M4 14v-2a8 8 0 0 1 16 0v2", "M4 14h3v6H5a1 1 0 0 1-1-1v-5Z", "M20 14h-3v6h2a1 1 0 0 0 1-1v-5Z"],
  zap: ["M13 2 4 14h6l-1 8 9-12h-6l1-8Z"],
  filter: ["M3 5h18", "M6 12h12", "M10 19h4"],
  access: ["M12 3 4 7v5c0 4.5 3.2 7.7 8 9 4.8-1.3 8-4.5 8-9V7l-8-4Z", "m9 12 2 2 4-4"],
};

export function icon(name, cls) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.7");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  if (cls) svg.setAttribute("class", cls);
  const paths = ICONS[name] || ICONS.info;
  for (const d of paths) {
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  }
  return svg;
}

export function el(tag, props, ...children) {
  const node = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined || value === false) continue;
      if (key === "class" || key === "className") node.className = value;
      else if (key === "text") node.textContent = value;
      else if (key === "html") node.innerHTML = value;
      else if (key === "style" && typeof value === "object") Object.assign(node.style, value);
      else if (key === "dataset") Object.assign(node.dataset, value);
      else if (key === "on" && typeof value === "object") {
        for (const [evt, fn] of Object.entries(value)) node.addEventListener(evt, fn);
      } else if (key.startsWith("on") && typeof value === "function") {
        node.addEventListener(key.slice(2).toLowerCase(), value);
      } else if (key === "value") node.value = value;
      else if (key === "checked" || key === "disabled" || key === "selected") node[key] = Boolean(value);
      else node.setAttribute(key, value === true ? "" : String(value));
    }
  }
  append(node, children);
  return node;
}

export function append(node, children) {
  for (const child of children.flat(4)) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) append(node, child);
    else if (child instanceof Node) node.appendChild(child);
    else node.appendChild(document.createTextNode(String(child)));
  }
}

export const $ = (sel, root) => (root || document).querySelector(sel);
export const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

export function frag(...children) {
  const f = document.createDocumentFragment();
  append(f, children);
  return f;
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
  return node;
}

export function debounce(fn, wait) {
  let timer = 0;
  return function debounced(...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), wait);
  };
}

export function throttle(fn, wait) {
  let last = 0;
  let timer = 0;
  return function throttled(...args) {
    const now = Date.now();
    const left = wait - (now - last);
    if (left <= 0) {
      last = now;
      fn.apply(this, args);
    } else if (!timer) {
      timer = setTimeout(() => {
        timer = 0;
        last = Date.now();
        fn.apply(this, args);
      }, left);
    }
  };
}

export function clamp(n, lo, hi) {
  return Math.min(hi, Math.max(lo, n));
}

export function storageGet(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (err) {
    return fallback;
  }
}

export function storageSet(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (err) {
    return false;
  }
}

export function hexToRgb(hex) {
  const h = String(hex || "").replace("#", "");
  if (h.length !== 6) return { r: 191, g: 74, b: 43 };
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
  };
}

export function mixHex(a, b, t) {
  const A = hexToRgb(a);
  const B = hexToRgb(b);
  const m = (x, y) => Math.round(x + (y - x) * t);
  return "#" + [m(A.r, B.r), m(A.g, B.g), m(A.b, B.b)].map((v) => v.toString(16).padStart(2, "0")).join("");
}

export function rgba(hex, alpha) {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function fmtInt(n) {
  return Math.round(Number(n) || 0).toLocaleString("zh-CN");
}

export function fmtWpm(n) {
  const v = Number(n) || 0;
  return v >= 100 ? String(Math.round(v)) : v.toFixed(1).replace(/\.0$/, "");
}

export function fmtDuration(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, "0")}`;
}

export function fmtClock(seconds) {
  const s = Math.max(0, Math.ceil(Number(seconds) || 0));
  if (s >= 60) return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  return `${s}s`;
}

const DAY_MS = 86400000;
export function beijingNow(ts) {
  // Callers pass either epoch seconds (server payloads) or milliseconds
  // (Date.now / record math). Normalise once so dates never land in 1970.
  const raw = ts === undefined || ts === null || ts === 0 ? Date.now() : Number(ts);
  const ms = raw < 1e12 ? raw * 1000 : raw;
  return new Date(ms + 8 * 3600000);
}

export function beijingDayKey(ts) {
  const d = beijingNow(ts);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

export function beijingHour(ts) {
  return beijingNow(ts).getUTCHours();
}

export function beijingDateLabel(ts) {
  const d = beijingNow(ts);
  const week = "日一二三四五六"[d.getUTCDay()];
  return `${d.getUTCMonth() + 1} 月 ${d.getUTCDate()} 日 · 周${week}`;
}

export function beijingTime(ts) {
  const d = beijingNow(ts);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

export function fmtDate(ts) {
  const d = beijingNow(ts);
  return `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${String(d.getUTCDate()).padStart(2, "0")}`;
}

export function fmtDateTime(ts) {
  return `${fmtDate(ts)} ${beijingTime(ts)}`;
}

export function relDay(ts) {
  const today = beijingDayKey();
  const day = beijingDayKey(ts);
  if (day === today) return "今天";
  const yesterday = beijingDayKey(Date.now() - DAY_MS);
  if (day === yesterday) return "昨天";
  return fmtDate(ts);
}

export function fmtInterval(seconds) {
  const s = Math.max(0, Number(seconds) || 0);
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} 分钟`;
  const days = s / 86400;
  if (days < 2) return "1 天";
  if (days < 365) return `${Math.round(days)} 天`;
  return "1 年";
}

export function formatAccuracy(n) {
  return `${(Math.round((Number(n) || 0) * 10) / 10).toFixed(1)}%`;
}

export function modeLabel(mode) {
  return {
    daily: "词汇练习",
    sentence: "每日一句",
    speed: "速度测试",
    course: "分级课程",
    corpus: "雅思语料",
    review: "生词复习",
  }[mode] || mode;
}

export function modeTone(mode) {
  return {
    daily: "accent",
    sentence: "gold",
    speed: "err",
    course: "ok",
    corpus: "ghost",
  }[mode] || "ghost";
}

const FINGERS = {
  "`": "pinky", "1": "pinky", "2": "ring", "3": "middle", "4": "index", "5": "index",
  "6": "index-r", "7": "index-r", "8": "middle-r", "9": "ring-r", "0": "pinky-r", "-": "pinky-r", "=": "pinky-r",
  "q": "pinky", "w": "ring", "e": "middle", "r": "index", "t": "index", "y": "index-r", "u": "index-r",
  "i": "middle-r", "o": "ring-r", "p": "pinky-r", "[": "pinky-r", "]": "pinky-r", "\\": "pinky-r",
  "a": "pinky", "s": "ring", "d": "middle", "f": "index", "g": "index", "h": "index-r", "j": "index-r",
  "k": "middle-r", "l": "ring-r", ";": "pinky-r", "'": "pinky-r",
  "z": "pinky", "x": "ring", "c": "middle", "v": "index", "b": "index", "n": "index-r", "m": "index-r",
  ",": "middle-r", ".": "ring-r", "/": "pinky-r", " ": "thumb",
};
const FINGER_NAMES = {
  pinky: "左手小指", ring: "左手无名指", middle: "左手中指", index: "左手食指", thumb: "拇指",
  "index-r": "右手食指", "middle-r": "右手中指", "ring-r": "右手无名指", "pinky-r": "右手小指",
};
export function fingerFor(ch) {
  if (!ch) return null;
  const finger = FINGERS[ch.toLowerCase()];
  if (!finger) return null;
  return { key: finger, name: FINGER_NAMES[finger] || finger, hand: finger.endsWith("-r") ? "right" : "left" };
}

export function keyCharLabel(ch) {
  if (ch === " ") return "空格";
  return ch;
}

export function shuffle(list) {
  const arr = list.slice();
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

export function sample(list, count) {
  return shuffle(list).slice(0, count);
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

export function isTypingTarget(target) {
  if (!target) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable;
}

export function announce(text) {
  const node = document.getElementById("sr-status");
  if (node) node.textContent = text;
}
