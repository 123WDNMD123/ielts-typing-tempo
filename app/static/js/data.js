/* Data loading + offline-safe reporting queues.  All server state funnels
   through here so views stay declarative.

   v1.3 local-first: a per-user in-memory cache (mirrored to sessionStorage, never
   localStorage for record details) lets rooms render instantly from cache while
   a background refresh keeps them honest.  boot() no longer blocks the first
   paint on five serial requests; prefetch(route) warms a room before navigation. */
import * as api from "./api.js";
import { state, set, setUser, setPrefs, emit } from "./store.js";
import { storageGet, storageSet } from "./util.js";

/* ------------------------------------------------------------ local cache */
const memCache = new Map();           // `${uid}|${name}` -> { data, fetchedAt }
const lastPrefetch = new Map();       // route -> ts (10s dedupe)
const CACHE_PREFIX = "tempo.cache.v1.";
const STALE_MS = 10000;

const ROUTE_DATA = {
  today: ["records", "summary", "reviewState"],
  practice: ["summary", "reviewState"],
  library: [],
  review: ["reviewState"],
  stats: ["summary", "records", "keyErrors"],
  classroom: [],
};

function uid() { return state.user ? String(state.user.id) : "guest"; }
function ck(name) { return uid() + "|" + name; }

function persistCache(name, data) {
  if (!state.user) return;
  try {
    sessionStorage.setItem(CACHE_PREFIX + uid() + "." + name, JSON.stringify({ data, fetchedAt: Date.now() }));
  } catch (err) { /* quota / private mode: memory cache still works */ }
}

function putCache(name, data) {
  memCache.set(ck(name), { data, fetchedAt: Date.now() });
  persistCache(name, data);
}

export function getCached(name) {
  const entry = memCache.get(ck(name));
  return entry ? entry.data : null;
}

export function isStale(name, maxAgeMs) {
  const entry = memCache.get(ck(name));
  if (!entry) return true;
  return Date.now() - entry.fetchedAt > (maxAgeMs == null ? STALE_MS : maxAgeMs);
}

/* Restore the current user's cache into memory + state so the first render has
   data without waiting on the network.  Called at boot and on account switch. */
export function hydrateCache() {
  if (!state.user) return;
  const prefix = CACHE_PREFIX + uid() + ".";
  const apply = {
    records: (d) => set({ records: d.records || [], best: d.best || 0 }),
    summary: (d) => set({ summary: d, streak: d.streak }),
    reviewState: (d) => set({ favorites: d.favorites || [], reviewState: d.state || { total: 0, due: 0, learned: 0 } }),
    keyErrors: (d) => set({ keyErrors: d || {} }),
  };
  for (const name of Object.keys(apply)) {
    try {
      const raw = sessionStorage.getItem(prefix + name);
      if (!raw) continue;
      const entry = JSON.parse(raw);
      if (!entry || typeof entry !== "object") continue;
      memCache.set(ck(name), entry);
      apply[name](entry.data);
    } catch (err) { /* corrupt entry: ignore, refresh will repopulate */ }
  }
}

/* Logout / account switch must never leak one user's data into another. */
export function clearCache() {
  memCache.clear();
  lastPrefetch.clear();
  try {
    const drop = [];
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const k = sessionStorage.key(i);
      if (k && k.indexOf(CACHE_PREFIX) === 0) drop.push(k);
    }
    drop.forEach((k) => sessionStorage.removeItem(k));
  } catch (err) { /* ignore */ }
}

const REFRESHERS = {
  records: () => refreshRecords(),
  summary: () => refreshSummary(),
  reviewState: () => refreshReviewState(),
  keyErrors: () => refreshKeyErrors(),
};

/* Warm a room's data before the user lands on it.  Deduped per route for 10s so
   hover-then-click never fires a second request at navigation time. */
export function prefetch(route, force) {
  if (!state.user) return Promise.resolve();
  const names = ROUTE_DATA[route] || [];
  const now = Date.now();
  if (!force && now - (lastPrefetch.get(route) || 0) < STALE_MS) return Promise.resolve();
  lastPrefetch.set(route, now);
  const jobs = names
    .filter((n) => isStale(n, STALE_MS))
    .map((n) => REFRESHERS[n]().catch(() => {}));
  return Promise.all(jobs);
}

export function routeDataNames(route) { return ROUTE_DATA[route] || []; }

export async function boot() {
  const contentPromise = api.fetchContent();
  const me = await api.fetchMe();
  if (me.user) {
    setUser(me.user);
    setPrefs(me.prefs, { silent: true });
    hydrateCache();
  }
  const content = await contentPromise;
  set({ contentReady: true });
  if (me.user) {
    /* Background: the first paint already used the hydrated cache. */
    refreshAll().catch(() => {});
    flushQueues();
  }
  return { content, me };
}

export async function refreshRecords() {
  if (!state.user) {
    set({ records: [] });
    return [];
  }
  const data = await api.fetchRecords();
  putCache("records", { records: data.records || [], best: data.best || 0 });
  set({ records: data.records || [], best: data.best || 0 });
  return data.records || [];
}

export async function refreshSummary() {
  if (!state.user) {
    set({ summary: null });
    return null;
  }
  const summary = await api.fetchSummary();
  putCache("summary", summary);
  set({ summary, streak: summary.streak });
  return summary;
}

export async function refreshReviewState() {
  if (!state.user) {
    set({ reviewState: { total: 0, due: 0, learned: 0 } });
    return;
  }
  const data = await api.fetchFavorites("all", "");
  putCache("reviewState", { favorites: data.favorites || [], state: data.state || { total: 0, due: 0, learned: 0 } });
  set({ favorites: data.favorites || [], reviewState: data.state || { total: 0, due: 0, learned: 0 } });
  return data;
}

export async function refreshFavorites(source, query) {
  const data = await api.fetchFavorites(source || "all", query || "");
  set({ favorites: data.favorites || [], reviewState: data.state || state.reviewState });
  return data;
}

export async function refreshDue() {
  if (!state.user) {
    set({ dueCards: [] });
    return { cards: [], due: 0 };
  }
  const data = await api.fetchDue(30);
  set({ dueCards: data.cards || [] });
  return data;
}

export async function refreshKeyErrors() {
  if (!state.user) {
    set({ keyErrors: {} });
    return {};
  }
  const data = await api.fetchKeyErrors();
  putCache("keyErrors", data.keys || {});
  set({ keyErrors: data.keys || {} });
  return data.keys || {};
}

export async function refreshAll() {
  if (!state.user) {
    set({ records: [], summary: null, favorites: [], reviewState: { total: 0, due: 0, learned: 0 } });
    return;
  }
  await Promise.all([
    refreshRecords().catch(() => {}),
    refreshSummary().catch(() => {}),
    refreshReviewState().catch(() => {}),
    refreshKeyErrors().catch(() => {}),
  ]);
  flushQueues();
}

export async function saveResult(payload) {
  const result = await api.saveRecord(payload);
  await Promise.all([refreshSummary().catch(() => {}), refreshRecords().catch(() => {})]);
  emit("record-saved");
  return result;
}

/* ------------------------------------------------------------ offline queues */
const KEYS_KEY = "tempo.pending.keys";
const MISTAKES_KEY = "tempo.pending.mistakes";

function mergeStats(target, incoming) {
  for (const [ch, pair] of Object.entries(incoming || {})) {
    if (!Array.isArray(pair)) continue;
    const errs = Number(pair[0]) || 0;
    const hits = Number(pair[1]) || 0;
    if (!target[ch]) target[ch] = [0, 0];
    target[ch][0] += errs;
    target[ch][1] += hits;
  }
  return target;
}

export function reportKeyStats(stats) {
  if (!state.user || !stats || !Object.keys(stats).length) return;
  const pending = storageGet(KEYS_KEY, {});
  mergeStats(pending, stats);
  storageSet(KEYS_KEY, pending);
  flushQueues();
}

export function reportMistakeWords(words) {
  if (!state.user || !words || !words.length) return;
  const pending = storageGet(MISTAKES_KEY, []);
  const merged = Array.from(new Set([...pending, ...words]));
  storageSet(MISTAKES_KEY, merged);
  flushQueues();
}

let flushInFlight = null;

export function flushQueues() {
  /* One settlement must report at most once: concurrent callers (finish →
     reportKeyStats / reportMistakeWords / flushQueues) share one attempt.
     The lock clears when the attempt settles so failures stay retryable. */
  if (flushInFlight) return flushInFlight;
  flushInFlight = runFlush().finally(() => {
    flushInFlight = null;
  });
  return flushInFlight;
}

async function runFlush() {
  if (!state.user) return;
  const keys = storageGet(KEYS_KEY, {});
  if (keys && Object.keys(keys).length) {
    try {
      await api.mergeKeyErrors(keys);
      storageSet(KEYS_KEY, {});
    } catch (err) {
      return;
    }
  }
  const words = storageGet(MISTAKES_KEY, []);
  if (Array.isArray(words) && words.length) {
    try {
      await api.reportMistakes(words);
      storageSet(MISTAKES_KEY, []);
    } catch (err) {
      /* keep for the next boot */
    }
  }
}

export function localDayChars(records) {
  const day = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  return (records || [])
    .filter((r) => new Date((r.ts + 8 * 3600) * 1000).toISOString().slice(0, 10) === day)
    .reduce((sum, r) => sum + (Number(r.chars) || 0), 0);
}

export { api };
