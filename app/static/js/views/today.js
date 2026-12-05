/* 今日 · the daily desk: one sentence, one short round, one review. */
import {
  el, icon, fmtInt, fmtWpm, fmtDuration, beijingDateLabel, beijingHour, beijingDayKey,
  relDay, modeLabel, announce,
} from "../util.js";
import { state, isLoggedIn } from "../store.js";
import motion from "../motion.js";
import { roomHead, emptyState } from "../parts.js";
import * as content from "../content.js";
import { openSession } from "./session.js";
import { openAuth, toast } from "../ui.js";
import { speak, speechAvailable } from "../audio.js";

function start(config, ctx) {
  if (!isLoggedIn()) {
    toast("登录后才能保存成绩与打卡", "err");
    openAuth("login");
    return;
  }
  openSession(config).then(() => ctx.refresh());
}

function todayRecords() {
  const day = beijingDayKey();
  return (state.records || []).filter((r) => beijingDayKey(r.ts * 1000) === day);
}

export function renderToday(ctx) {
  const user = state.user;
  const hour = beijingHour();
  const greeting = hour < 6 ? "夜深了" : hour < 11 ? "早上好" : hour < 14 ? "中午好" : hour < 18 ? "下午好" : "晚上好";
  const records = todayRecords();
  const todayChars = records.reduce((sum, r) => sum + (Number(r.chars) || 0), 0);
  const streak = (state.summary && state.summary.streak) || { current: 0, best: 0, today: 0, threshold: 100 };
  const due = (state.reviewState && state.reviewState.due) || 0;
  const topics = content.topics();
  const dayIndex = Math.floor(Date.now() / 86400000);
  let topicIndex = topics.length ? dayIndex % topics.length : 0;
  let sentenceOffset = 0;

  const room = el("div", { class: "room" });

  const head = roomHead({
    eyebrow: "今日 · The Desk",
    title: user ? `${greeting}，${user.name}。` : "把一句雅思，敲成今天的节奏。",
    lede: user
      ? "一天不必练很多。一句、十个词、一次到期复习，就足够让手感留在手上。"
      : "Tempo 是一张安静的打字书桌：真实雅思语料、可保存的成绩、按节奏复现的生词。",
    folio: beijingDateLabel(),
    folioLabel: "北京时间的今天",
  });
  room.appendChild(head);

  if (!user) {
    room.appendChild(el("div", { class: "notice notice--accent", style: { marginBottom: "22px", display: "flex", alignItems: "center", gap: "14px", flexWrap: "wrap" } },
      el("span", { text: "游客可以浏览全部素材；登录后才会保存成绩、错词与偏好。" }),
      el("button", { class: "btn btn--sm btn--primary", type: "button", on: { click: () => openAuth("login") } }, icon("lock"), "登录 / 注册")));
  }

  const grid = el("div", { class: "today-grid" });
  const main = el("div", { class: "today-main", "data-stagger": "" });
  const side = el("div", { class: "today-side", "data-stagger": "", "data-layer": "1" });

  /* ---------------------------------------------------------- sentence */
  const sentenceHost = el("div");
  const sentencePanel = el("section", { class: "panel sentence-sheet", "aria-labelledby": "sentence-title", "data-lamp": "" });
  function renderSentence() {
    const expr = content.dailySentence(sentenceOffset);
    const wordCount = expr.en.split(/\s+/).length;
    sentencePanel.replaceChildren(
      el("span", { class: "paper-lamp", "aria-hidden": "true" }),
      el("div", { class: "sheet-meta" },
        el("span", { class: "date-stamp" }, icon("calendar"), "每日一句 · " + (expr.topic || "IELTS")),
        el("span", { text: wordCount + " 词 · 约 20 秒" })),
      el("h2", { class: "sentence-en", id: "sentence-title", "data-reveal-text": "" },
        el("span", { class: "mark", text: "「" }),
        expr.en,
        el("span", { class: "mark", text: "」" })),
      el("p", { class: "sentence-zh", id: "sentence-zh", text: expr.zh }),
      el("div", { class: "sentence-actions" },
        el("button", {
          class: "btn btn--primary", type: "button", "data-magnet": "",
          on: { click: () => start({ kind: "sentence", expression: expr }, ctx) },
        }, icon("play"), "练这一句"),
        el("button", {
          class: "btn btn--quiet", type: "button",
          on: { click: () => {
            sentenceOffset += 1;
            renderSentence();
            if (sentencePanel.isConnected) {
              delete sentencePanel.dataset.lampBound;
              motion.revealText(sentencePanel);
              motion.bindMagnets(sentencePanel);
              motion.bindLamps(sentencePanel);
            }
            announce("已换一句");
          } },
        }, icon("shuffle"), "换一句"),
        el("button", {
          class: "btn btn--ghost", type: "button",
          on: { click: (event) => {
            if (!speak(expr.en)) toast("当前浏览器不支持英语语音，可先看音标与释义", "err");
            event.currentTarget.blur();
          } },
        }, icon("volume"), "朗读"),
        el("button", {
          class: "btn btn--ghost btn--sm", type: "button",
          on: { click: (event) => {
            const zh = sentencePanel.querySelector("#sentence-zh");
            const hidden = zh.style.display === "none";
            zh.style.display = hidden ? "" : "none";
            event.currentTarget.textContent = hidden ? "隐藏释义" : "显示释义";
          } },
        }, "显示释义"),
        el("span", { class: "spacer" }),
        el("span", { class: "chip chip--ghost", text: expr.catLabel || "" })));
  }
  renderSentence();
  sentenceHost.appendChild(sentencePanel);
  main.appendChild(sentenceHost);

  /* ---------------------------------------------------------- path */
  const dailyDone = records.some((r) => r.mode === "daily");
  const sentenceDone = records.some((r) => r.mode === "sentence");
  const speedDone = records.some((r) => r.mode === "speed");
  const steps = [
    {
      title: "词汇热身 · 10 词",
      sub: topics.length ? (topics[topicIndex] ? topics[topicIndex].label : "今日主题") : "8 个雅思主题",
      done: dailyDone,
      go: () => start({ kind: "daily", topicKey: topics[topicIndex].key, size: 10 }, ctx),
    },
    {
      title: "每日一句 · 迁移句型",
      sub: "整句输入 · 约 20 秒",
      done: sentenceDone,
      go: () => start({ kind: "sentence", expression: content.dailySentence(sentenceOffset) }, ctx),
    },
    {
      title: due ? `到期复习 · ${due} 个词` : "到期复习 · 已清空",
      sub: due ? "按 SM-2 排程，只复习到期词" : "今天没有到期的词，可以练新词",
      done: due === 0,
      go: () => ctx.navigate("#/review"),
    },
    {
      title: "速度测试 · 1 分钟",
      sub: "真实阅读文章 · 第一个按键开始计时",
      done: speedDone,
      go: () => start({ kind: "speed", duration: 60, source: "random" }, ctx),
    },
  ];
  const pathPanel = el("section", { class: "panel" },
    el("div", { class: "panel-head" },
      el("h2", { text: "今日路径" }),
      el("span", { class: "chip chip--ghost", text: "建议顺序" })),
    el("ol", { class: "path-list" },
      steps.map((step, index) => {
        const button = el("button", {
          class: "path-step" + (step.done ? " done" : ""),
          type: "button",
          style: { width: "100%", background: "none", border: "0", borderBottom: "1px solid var(--line)", textAlign: "left" },
          on: { click: step.go },
        },
          el("span", { class: "path-num" }, step.done ? icon("check") : String(index + 1)),
          el("span", null,
            el("span", { class: "path-title", text: step.title }),
            el("span", { class: "path-sub", text: step.sub })),
          el("span", { class: "go" }, icon("arrowRight")));
        if (index === steps.length - 1) button.style.borderBottom = "0";
        return el("li", { style: { borderBottom: "0" } }, button);
      })));
  main.appendChild(pathPanel);

  /* ---------------------------------------------------------- today feed */
  const feed = el("section", { class: "panel panel--flat" },
    el("div", { class: "panel-head" },
      el("h2", { text: "今日手记" }),
      el("span", { class: "chip chip--ghost", text: todayChars + " 字符" })),
    records.length
      ? el("div", { class: "today-feed" }, records.slice(0, 6).map((r) => el("div", { class: "feed-row" },
        el("time", { text: new Date((r.ts + 8 * 3600) * 1000).toISOString().slice(11, 16) }),
        el("span", { class: "mode", text: modeLabel(r.mode) }),
        el("span", { text: r.label || "—" }),
        el("span", { class: "score", text: fmtWpm(r.wpm) + " WPM" }))))
      : el("div", { class: "empty-inline", text: "今天还没有记录。完成一轮练习，这里会留下第一行。" }));
  main.appendChild(feed);

  /* ---------------------------------------------------------- side: streak */
  const percent = Math.min(1, todayChars / (streak.threshold || 100));
  const ringOffset = (1 - percent) * 2 * Math.PI * 41;
  const ring = el("div", { class: "ring", "aria-label": `今日 ${todayChars} / ${streak.threshold || 100} 个正确字符` });
  ring.innerHTML = `
    <svg viewBox="0 0 92 92" aria-hidden="true">
      <circle class="ring-bg" cx="46" cy="46" r="41"></circle>
      <circle class="ring-fill" cx="46" cy="46" r="41"
        stroke-dasharray="${(2 * Math.PI * 41).toFixed(1)}"
        stroke-dashoffset="${ringOffset.toFixed(1)}"></circle>
    </svg>
    <div class="ring-num"><b>${todayChars}</b><small>今日字符</small></div>`;
  const streakPanel = el("section", { class: "panel streak-panel" },
    el("div", { class: "streak-top" },
      ring,
      el("div", { class: "streak-copy" },
        el("h3", { text: streak.current ? `连续 ${streak.current} 天` : "今天开始第一天" }),
        el("p", { text: `每天 ${streak.threshold || 100} 个正确字符记作完成。${todayChars >= (streak.threshold || 100) ? "今天已完成。" : "还差 " + Math.max(0, (streak.threshold || 100) - todayChars) + " 个字符。"}` }))),
    el("div", { class: "streak-stats" },
      el("div", { class: "stat-mini" }, el("b", { text: String(streak.current) }), el("span", { text: "当前连续" })),
      el("div", { class: "stat-mini" }, el("b", { text: String(streak.best) }), el("span", { text: "最佳连续" })),
      el("div", { class: "stat-mini" }, el("b", { text: fmtWpm(state.summary && state.summary.total ? state.summary.total.bestWpm : 0) }), el("span", { text: "个人最佳 WPM" }))));
  side.appendChild(streakPanel);

  /* ---------------------------------------------------------- side: review */
  const reviewPanel = el("section", { class: "panel due-card" },
    el("div", { class: "label", text: "回想 · Spaced repetition" }),
    el("div", { class: "due-number", text: String(due) }),
    el("h3", { text: due ? "个词已经到期" : "复习队列已清空" }),
    el("p", { text: due ? "只出现到期的词；四档自评决定下一次间隔。" : "新收藏或打错的词会在这里按节奏出现。" }),
    el("div", { class: "due-actions" },
      el("button", {
        class: "btn btn--ink btn--block", type: "button",
        on: { click: () => ctx.navigate("#/review") },
      }, icon("arrowRight"), due ? "开始复习" : "打开生词本"),
      el("button", {
        class: "btn btn--ghost btn--block", type: "button",
        on: { click: () => ctx.navigate("#/stats") },
      }, icon("chart"), "查看手记")),
    el("div", { class: "review-stats" },
      el("span", null, "收藏 ", el("b", { text: String((state.reviewState && state.reviewState.total) || 0) })),
      el("span", null, "已学 ", el("b", { text: String((state.reviewState && state.reviewState.learned) || 0) })),
      el("span", null, "到期 ", el("b", { text: String(due) }))));
  side.appendChild(reviewPanel);

  /* ---------------------------------------------------------- side: quote */
  side.appendChild(el("section", { class: "panel", style: { padding: "20px" } },
    el("div", { class: "label", text: "今日提示" }),
    el("p", { style: { fontFamily: "var(--font-serif)", fontSize: "17px", lineHeight: "1.65", marginTop: "10px" }, text: "先求准，再求快。准确率掉到 92% 以下时，慢一点反而更快。" }),
    el("p", { class: "muted", style: { fontSize: "11.5px", marginTop: "10px" }, text: "Tempo 会记录净输入字符，退格不会重复计数。" })));

  grid.append(main, side);
  room.appendChild(grid);
  return room;
}
