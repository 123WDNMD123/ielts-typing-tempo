/* Content index built once from /data/content.json (migrated reference corpus).
   Data is immutable here; every view reads from these indexes. */
import { sample, shuffle } from "./util.js";

let DATA = null;
let WORDS = [];
let WORD_MAP = new Map();
let TOPICS = [];
let TOPIC_MAP = new Map();
let ACADEMIC = [];
let PHRASES = [];
let ARTICLES = [];
let EXPRESSIONS = [];
let SENTENCES = [];
let COURSES = { basic: [], intermediate: [], advanced: [] };

const PUNCT_SET = ".,;:!?'\"()[]—–";

export function setContent(json) {
  DATA = json;
  WORDS = (json.words || []).map((w) => ({ ...w, key: w.w.toLowerCase() }));
  WORD_MAP = new Map(WORDS.map((w) => [w.key, w]));
  TOPICS = (json.topics || []).map((t) => {
    const pool = WORDS.filter((w) => (w.topics || []).includes(t.key) && w.p && w.d);
    return { ...t, pool };
  });
  TOPIC_MAP = new Map(TOPICS.map((t) => [t.key, t]));
  ACADEMIC = (json.academic || []).map((w) => {
    const hit = WORD_MAP.get(w.w.toLowerCase());
    return { w: w.w, p: w.p || (hit ? hit.p : ""), d: w.d || (hit ? hit.d : "") };
  });
  PHRASES = (json.phrases || []).slice();
  ARTICLES = (json.articles || []).slice();
  EXPRESSIONS = (json.expressions || []).slice();
  SENTENCES = EXPRESSIONS.filter((e) => e.cat === "writing" || e.cat === "speaking");
  COURSES = buildCourses();
}

function buildCourses() {
  const basic = [];
  const words = ACADEMIC.slice();
  for (let i = 0; i < words.length; i += 20) {
    const chunk = words.slice(i, i + 20);
    const first = chunk[0].w[0].toUpperCase();
    const last = chunk[chunk.length - 1].w[0].toUpperCase();
    basic.push({
      id: "basic-" + String(basic.length + 1).padStart(2, "0"),
      level: "basic",
      title: `初级单字 · ${String(basic.length + 1).padStart(2, "0")}`,
      range: `${first} 开头`,
      items: chunk,
      count: chunk.length,
      meta: "学术高频词",
    });
  }
  const intermediate = [];
  const phrases = PHRASES.slice();
  for (let i = 0; i < phrases.length; i += 10) {
    const chunk = phrases.slice(i, i + 10);
    intermediate.push({
      id: "phrase-" + String(intermediate.length + 1).padStart(2, "0"),
      level: "intermediate",
      title: `中级词组 · ${String(intermediate.length + 1).padStart(2, "0")}`,
      range: `第 ${i + 1}–${i + chunk.length} 个`,
      items: chunk.map((w) => ({ w, p: "", d: "" })),
      count: chunk.length,
      meta: "固定搭配",
    });
  }
  const advanced = ARTICLES.map((a, i) => ({
    id: a.id,
    level: "advanced",
    title: a.title,
    range: a.kind === "reading" ? "阅读原文" : "听力原文",
    article: a,
    count: a.words,
    meta: a.kind === "reading" ? "阅读" : "听力",
    index: i + 1,
  }));
  return { basic, intermediate, advanced };
}

export function hasContent() {
  return Boolean(DATA);
}

export function data() {
  return DATA;
}

export function topics() {
  return TOPICS;
}

export function topicByKey(key) {
  return TOPIC_MAP.get(key) || null;
}

export function words() {
  return WORDS;
}

export function wordInfo(word) {
  return WORD_MAP.get(String(word || "").toLowerCase()) || null;
}

export function phrases() {
  return PHRASES;
}

export function articles(kind) {
  if (!kind || kind === "all") return ARTICLES.slice();
  return ARTICLES.filter((a) => a.kind === kind);
}

export function expressions(category) {
  if (!category || category === "all") return EXPRESSIONS.slice();
  return EXPRESSIONS.filter((e) => e.cat === category);
}

export function categories() {
  return (DATA && DATA.categories) || {};
}

export function sentences() {
  return SENTENCES;
}

export function courseBatches(level) {
  return COURSES[level] || [];
}

export function allCourses() {
  return COURSES;
}

/** Topic pool for a round.  Core topic words first; if 50 are requested we top
    up with academic words so every advertised round size is playable. */
export function topicPool(key, size) {
  const topic = TOPIC_MAP.get(key);
  if (!topic) return [];
  const core = shuffle(topic.pool).slice(0, Math.min(size, topic.pool.length));
  const chosen = new Set(core.map((w) => w.key));
  if (core.length < size) {
    const extras = sample(ACADEMIC.filter((w) => !chosen.has(w.w.toLowerCase()) && w.p && w.d), Math.max(0, size - core.length));
    for (const w of extras) core.push({ ...w, key: w.w.toLowerCase(), extra: true });
  }
  return core;
}

export function pickSentence(offset) {
  if (!SENTENCES.length) return null;
  const now = new Date(Date.now() + 8 * 3600000);
  const day = Math.floor(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) / 86400000);
  const index = ((day + (offset || 0)) % SENTENCES.length + SENTENCES.length) % SENTENCES.length;
  return SENTENCES[index];
}

export function sentenceAt(expressionId) {
  return SENTENCES.find((e) => e.id === expressionId) || null;
}

export function findArticle(kind) {
  const pool = kind && kind !== "all" ? articles(kind) : ARTICLES;
  return pool[Math.floor(Math.random() * pool.length)] || null;
}

export function searchExpressions(query, category) {
  const q = String(query || "").trim().toLowerCase();
  return EXPRESSIONS.filter((e) => {
    if (category && category !== "all" && e.cat !== category) return false;
    if (!q) return true;
    return (e.en + " " + e.zh + " " + e.topic + " " + e.note).toLowerCase().includes(q);
  });
}

export function courseItemsForSession(batch) {
  if (!batch) return [];
  if (batch.level === "advanced") {
    return [{ text: batch.article.text, article: batch.article }];
  }
  return batch.items;
}

export function homeStats() {
  const counts = (DATA && DATA.meta && DATA.meta.counts) || {};
  return {
    words: counts.words || WORDS.length,
    academic: counts.academic || ACADEMIC.length,
    phrases: counts.phrases || PHRASES.length,
    articles: counts.articles || ARTICLES.length,
    expressions: counts.expressions || EXPRESSIONS.length,
    sentences: counts.sentences || SENTENCES.length,
  };
}

export function isPunct(ch) {
  return PUNCT_SET.includes(ch);
}

export function randomTopic() {
  return TOPICS[Math.floor(Math.random() * TOPICS.length)];
}

export function poolForTopicLabel(label) {
  return TOPICS.find((t) => t.label === label) || null;
}

/* deterministic daily pick used by "今日一句" to be stable through the day */
export function dailySentence(offset) {
  return pickSentence(offset || 0);
}

export { sample, shuffle };
