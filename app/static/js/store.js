/* App state, preferences and theme.  Views subscribe; no view owns global data. */
import { storageGet, storageSet, hexToRgb, mixHex, rgba } from "./util.js";

export const DEFAULT_PREFS = {
  theme: "light",
  accent: "#bf4a2b",
  motion: "full",
  sound: true,
  soundStyle: "soft",
  soundVolume: 0.32,
  autoSpeak: false,
  ignoreCase: true,
  skipPunct: true,
  halfFocus: true,
  keyboardHint: true,
  keyView: "fingers",
};

const PREFS_KEY = "tempo.prefs.v1";
const reduceQuery = typeof window.matchMedia === "function"
  ? window.matchMedia("(prefers-reduced-motion: reduce)")
  : { matches: false, addEventListener: () => {} };

const listeners = new Set();

export const state = {
  user: null,
  prefs: loadLocalPrefs(),
  route: "today",
  contentReady: false,
  records: [],
  summary: null,
  favorites: [],
  reviewState: { total: 0, due: 0, learned: 0 },
  dueCards: [],
  keyErrors: {},
  booted: false,
};

function loadLocalPrefs() {
  const stored = storageGet(PREFS_KEY, null);
  return { ...DEFAULT_PREFS, ...(stored && typeof stored === "object" ? stored : {}) };
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function emit(reason) {
  for (const fn of Array.from(listeners)) {
    try {
      fn(reason, state);
    } catch (err) {
      console.error("listener failed", err);
    }
  }
}

export function set(patch, reason) {
  Object.assign(state, patch);
  emit(reason || "state");
}

export function setRoute(route) {
  state.route = route;
  emit("route");
}

export function setUser(user) {
  state.user = user;
  emit("user");
}

export function isLoggedIn() {
  return Boolean(state.user);
}

export function isStaff() {
  return Boolean(state.user && (state.user.role === "teacher" || state.user.role === "admin"));
}

export function isAdmin() {
  return Boolean(state.user && state.user.role === "admin");
}

export function effectiveMotion() {
  if (reduceQuery.matches) return "off";
  return state.prefs.motion || "full";
}

export function onReducedMotionChange(fn) {
  if (reduceQuery.addEventListener) reduceQuery.addEventListener("change", fn);
  else if (reduceQuery.addListener) reduceQuery.addListener(fn);
}

export function applyPrefs() {
  const root = document.documentElement;
  const prefs = state.prefs;
  root.dataset.theme = prefs.theme === "dark" ? "dark" : "light";
  const accent = prefs.accent || DEFAULT_PREFS.accent;
  const dark = prefs.theme === "dark";
  const lum = luminance(accent);
  /* Dark accent-ink is a *text* tone on dark paper/sheet: 32% white kept the
     prussian preset at ~4.0:1, so 45% gives every preset AA margin while the
     light theme ink stays unchanged. */
  const ink = dark ? mixHex(accent, "#ffffff", 0.45) : mixHex(accent, "#000000", 0.34);
  const contrast = lum > 0.55 ? "#1c140f" : "#fff8f2";
  root.style.setProperty("--accent", accent);
  root.style.setProperty("--accent-ink", ink);
  root.style.setProperty("--accent-soft", rgba(accent, dark ? 0.2 : 0.14));
  root.style.setProperty("--accent-contrast", contrast);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", dark ? "#16171b" : "#f4efe4");
}

function luminance(hex) {
  const { r, g, b } = hexToRgb(hex);
  const channel = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function setPrefs(prefs, options) {
  const opts = options || {};
  state.prefs = { ...DEFAULT_PREFS, ...(prefs || {}) };
  applyPrefs();
  if (!opts.silent) storageSet(PREFS_KEY, state.prefs);
  emit("prefs");
}

export function updatePrefs(patch, options) {
  const opts = options || {};
  state.prefs = { ...state.prefs, ...patch };
  applyPrefs();
  storageSet(PREFS_KEY, state.prefs);
  emit("prefs");
  if (!opts.localOnly) scheduleServerSave();
}

let prefsTimer = 0;
function scheduleServerSave() {
  if (!state.user) return;
  clearTimeout(prefsTimer);
  prefsTimer = setTimeout(() => {
    import("./api.js").then(({ savePrefs }) => savePrefs(state.prefs)).catch(() => {
      /* preferences also live locally; a failed sync is repaired next change/login */
    });
  }, 500);
}

export function loadLocalPrefsAgain() {
  setPrefs(loadLocalPrefs(), { silent: true, localOnly: true });
}

export function resetLocalPrefs() {
  setPrefs({ ...DEFAULT_PREFS }, { localOnly: true });
}
