/* Data loading + offline-safe reporting queues.  All server state funnels
   through here so views stay declarative. */
import * as api from "./api.js";
import { state, set, setUser, setPrefs, emit } from "./store.js";
import { storageGet, storageSet } from "./util.js";

export async function boot() {
  const contentPromise = api.fetchContent();
  const me = await api.fetchMe();
  if (me.user) {
    setUser(me.user);
    setPrefs(me.prefs, { silent: true });
  }
  const content = await contentPromise;
  set({ contentReady: true });
  if (me.user) {
    await Promise.all([
      refreshRecords(),
      refreshSummary(),
      refreshReviewState(),
      refreshKeyErrors(),
    ]);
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
  set({ records: data.records || [], best: data.best || 0 });
  return data.records || [];
}

export async function refreshSummary() {
  if (!state.user) {
    set({ summary: null });
    return null;
  }
  const summary = await api.fetchSummary();
  set({ summary, streak: summary.streak });
  return summary;
}

export async function refreshReviewState() {
  if (!state.user) {
    set({ reviewState: { total: 0, due: 0, learned: 0 } });
    return;
  }
  const data = await api.fetchFavorites("all", "");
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
