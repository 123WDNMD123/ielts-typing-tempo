/* 回想 · the notebook and the spaced-repetition ritual. */
import { el, icon, fmtInterval, announce } from "../util.js";
import { state, isLoggedIn } from "../store.js";
import { roomHead, emptyState } from "../parts.js";
import * as api from "../api.js";
import * as content from "../content.js";
import { openAuth, confirmAction, toast as uiToast } from "../ui.js";
import { audio, speak } from "../audio.js";
import { refreshReviewState } from "../data.js";

const SOURCES = [["all", "全部"], ["mistyped", "打错的"], ["manual", "手动收藏"]];

function dueLabel(card) {
  const now = Math.floor(Date.now() / 1000);
  const diff = Number(card.dueAt || 0) - now;
  if (diff <= 0) return { text: "到期", due: true };
  if (diff < 86400) return { text: "今天稍后", due: false };
  const days = Math.ceil(diff / 86400);
  return { text: days + " 天后", due: false };
}

export function renderReview(ctx) {
  const room = el("div", { class: "room" });
  room.appendChild(roomHead({
    eyebrow: "回想 · Recall",
    title: "记不住，是因为出现得太少。",
    lede: "生词本按简化 SM-2 排程。到期的词才出现，四档自评决定它下次何时回来。",
    folio: "04",
    folioLabel: "回想",
  }));

  let source = "all";
  let query = "";
  const stateInfo = state.reviewState || { total: 0, due: 0, learned: 0 };

  const duePanel = el("section", { class: "panel due-card", style: { marginBottom: "24px" } },
    el("div", { class: "flex items-center gap-4", style: { flexWrap: "wrap" } },
      el("div", { class: "grow" },
        el("div", { class: "label", text: "到期复习" }),
        el("div", { class: "due-number", text: String(stateInfo.due) }),
        el("p", { class: "muted", style: { fontSize: "12.5px" }, text: stateInfo.due ? "个词在等你。翻面后按 1–4 自评。" : "今天没有到期的词。可以去练新词，或浏览生词本。" })),
      el("div", { style: { display: "grid", gap: "8px", minWidth: "190px" } },
        el("button", { class: "btn btn--primary", type: "button", id: "start-review", "data-magnet": "" }, icon("play"), stateInfo.due ? "开始到期复习" : "暂无到期词"),
        el("button", { class: "btn", type: "button", id: "start-browse" }, icon("book"), "浏览背诵（不改排程）"))),
    el("div", { class: "review-stats" },
      el("span", null, "收藏 ", el("b", { text: String(stateInfo.total) })),
      el("span", null, "已学 ", el("b", { text: String(stateInfo.learned) })),
      el("span", null, "到期 ", el("b", { text: String(stateInfo.due) })),
      el("span", null, "来源 ", el("b", { text: "打错 / 手动" }))));
  room.appendChild(duePanel);

  const bar = el("div", { class: "library-bar" },
    el("label", { class: "search" }, icon("search"),
      el("input", {
        class: "input",
        placeholder: "搜索生词本",
        "aria-label": "搜索生词本",
        on: { input: (event) => { query = event.target.value.trim().toLowerCase(); draw(); } },
      })),
    el("div", { class: "seg", role: "group", "aria-label": "来源筛选" }));
  const seg = bar.querySelector(".seg");
  SOURCES.forEach(([key, label]) => {
    const btn = el("button", { type: "button", text: label, "aria-pressed": key === source ? "true" : "false" });
    btn.addEventListener("click", () => {
      source = key;
      Array.from(seg.children).forEach((node) => node.setAttribute("aria-pressed", "false"));
      btn.setAttribute("aria-pressed", "true");
      draw();
    });
    seg.appendChild(btn);
  });
  const actions = el("div", { class: "flex gap-2", style: { marginLeft: "auto" } },
    el("button", { class: "btn btn--sm btn--danger", type: "button" }, icon("trash"), "清空生词本"),
    el("button", { class: "btn btn--sm", type: "button" }, icon("refresh"), "重置全部进度"));
  bar.appendChild(actions);
  room.appendChild(bar);

  const listHost = el("div", { class: "review-list" });
  room.appendChild(listHost);

  const clearBtn = actions.children[0];
  const resetBtn = actions.children[1];
  clearBtn.addEventListener("click", async () => {
    if (!isLoggedIn()) return requireLogin();
    const ok = await confirmAction({
      title: "清空生词本？",
      message: "所有收藏、打错回流与复习排程都会被删除，且无法恢复。成绩记录不受影响。",
      confirmText: "清空",
      danger: true,
    });
    if (!ok) return;
    try {
      await api.clearFavorites();
      await refreshReviewState();
      uiToast("生词本已清空", "ok");
      ctx.refresh();
    } catch (err) {
      uiToast(err.message, "err");
    }
  });
  resetBtn.addEventListener("click", async () => {
    if (!isLoggedIn()) return requireLogin();
    const ok = await confirmAction({
      title: "重置全部复习进度？",
      message: "所有词会立即到期，ease / interval / reps 归零。收藏与来源不会删除。",
      confirmText: "重置",
    });
    if (!ok) return;
    try {
      await api.resetSrs();
      await refreshReviewState();
      uiToast("复习进度已重置", "ok");
      ctx.refresh();
    } catch (err) {
      uiToast(err.message, "err");
    }
  });

  function requireLogin() {
    uiToast("登录后才能使用生词本", "err");
    openAuth("login");
  }

  function draw() {
    const favorites = (state.favorites || []).filter((card) => {
      if (source !== "all" && card.origin !== source) return false;
      const info = content.wordInfo(card.word);
      const text = (card.word + " " + (info ? info.d : "")).toLowerCase();
      return !query || text.includes(query);
    });
    listHost.replaceChildren();
    if (!favorites.length) {
      listHost.appendChild(emptyState("生词本里还没有记录",
        "练习中打错的词会自动进来；也可以在词卡上点星标收藏。",
        el("button", { class: "btn btn--primary", type: "button", on: { click: () => ctx.navigate("#/practice") } }, "去练习")));
      return;
    }
    const header = el("div", { class: "flex items-center justify-between", style: { padding: "0 8px 10px", borderBottom: "1px solid var(--line)", color: "var(--muted)", fontSize: "11px", letterSpacing: ".08em" } },
      el("span", { text: `${favorites.length} 个词` }),
      el("span", { text: "到期时间 / 来源" }));
    listHost.appendChild(header);
    for (const card of favorites.slice(0, 300)) {
      const info = content.wordInfo(card.word);
      const due = dueLabel(card);
      const row = el("div", { class: "vocab-row" },
        el("div", null,
          el("div", { class: "vocab-word" }, card.word,
            info && info.p ? el("span", { class: "vocab-meta", style: { fontFamily: "var(--font-phonetic)", marginLeft: "10px" }, text: info.p }) : null),
          el("div", { class: "vocab-meta", text: (info && info.d) || "释义待补" })),
        el("div", { style: { display: "flex", alignItems: "center", gap: "8px" } },
          card.origin === "mistyped" ? el("span", { class: "chip chip--err", text: "打错 ×" + card.mistypes }) : el("span", { class: "chip chip--ghost", text: "手动" }),
          el("span", { class: "vocab-due" + (due.due ? " due" : ""), text: due.text })),
        el("div", { style: { display: "flex", gap: "2px" } },
          el("button", { class: "icon-mini", type: "button", "aria-label": "朗读 " + card.word, on: { click: () => {
            if (!speak(card.word)) uiToast("当前浏览器不支持英语语音", "err");
          } } }, icon("volume")),
          el("button", { class: "icon-mini", type: "button", "aria-label": "重置 " + card.word + " 的复习进度", on: { click: async () => {
            try {
              await api.resetSrs(card.word);
              await refreshReviewState();
              uiToast("已重置 " + card.word, "ok");
              ctx.refresh();
            } catch (err) {
              uiToast(err.message, "err");
            }
          } } }, icon("refresh")),
          el("button", { class: "icon-mini", type: "button", "aria-label": "从生词本移除 " + card.word, on: { click: async () => {
            try {
              await api.removeFavorite(card.word);
              await refreshReviewState();
              uiToast("已移除 " + card.word, "ok");
              ctx.refresh();
            } catch (err) {
              uiToast(err.message, "err");
            }
          } } }, icon("trash"))));
      listHost.appendChild(row);
    }
  }

  draw();

  const startBtn = duePanel.querySelector("#start-review");
  const browseBtn = duePanel.querySelector("#start-browse");
  if (!stateInfo.due) startBtn.disabled = true;
  startBtn.addEventListener("click", async () => {
    if (!isLoggedIn()) return requireLogin();
    if (!stateInfo.due) {
      uiToast("今天没有到期的词，可先浏览背诵", "ok");
      return;
    }
    try {
      const data = await api.fetchDue(50);
      if (!data.cards.length) {
        uiToast("刚刚已被清空，刷新看看", "ok");
        await refreshReviewState();
        ctx.refresh();
        return;
      }
      openReviewStage(data.cards, "srs", ctx);
    } catch (err) {
      uiToast(err.message, "err");
    }
  });
  browseBtn.addEventListener("click", () => {
    if (!isLoggedIn()) return requireLogin();
    const cards = (state.favorites || []).map((card) => {
      const info = content.wordInfo(card.word);
      return { ...card, word: card.word, p: info ? info.p : "", d: info ? info.d : "" };
    });
    if (!cards.length) {
      uiToast("生词本还是空的", "err");
      return;
    }
    openReviewStage(cards, "browse", ctx);
  });

  function openReviewStage(cards, mode, viewCtx) {
    let index = 0;
    let flipped = false;
    let counts = { again: 0, hard: 0, good: 0, easy: 0, know: 0, unknown: 0 };
    const app = document.getElementById("app");
    if (app) {
      app.inert = true;
      app.setAttribute("aria-hidden", "true");
    }
    const stage = el("section", { class: "review-stage", role: "dialog", "aria-modal": "true", "aria-label": mode === "srs" ? "到期复习" : "浏览背诵" });
    const progress = el("i");
    const top = el("header", { class: "review-top" },
      el("button", { class: "icon-btn", type: "button", "aria-label": "退出复习" }, icon("x")),
      el("div", { style: { minWidth: "110px" } },
        el("div", { style: { fontSize: "12px", fontWeight: "600" }, text: mode === "srs" ? "到期复习" : "浏览背诵" }),
        el("div", { class: "muted", style: { fontSize: "11px" }, text: "Esc 退出" })),
      el("div", { class: "review-progress" }, progress),
      el("span", { class: "chip chip--ghost", id: "review-count" }),
      el("button", { class: "icon-btn", type: "button", "aria-label": "朗读当前单词" }, icon("volume")));
    const body = el("div", { class: "review-body" });
    stage.append(top, body);
    document.body.appendChild(stage);
    document.body.style.overflow = "hidden";
    top.children[0].addEventListener("click", close);
    top.children[4].addEventListener("click", () => {
      const card = cards[index];
      if (card && !speak(card.word)) uiToast("当前浏览器不支持英语语音", "err");
    });

    function updateProgress() {
      progress.style.transform = "scaleX(" + (index / Math.max(1, cards.length)).toFixed(3) + ")";
      top.querySelector("#review-count").textContent = `${Math.min(index + 1, cards.length)} / ${cards.length}`;
    }

    function drawCard() {
      const card = cards[index];
      if (!card) return summarize();
      flipped = false;
      updateProgress();
      const info = content.wordInfo(card.word);
      const ipa = card.p || (info && info.p) || "";
      const def = card.d || (info && info.d) || "释义待补";
      const flipBtn = el("button", { class: "btn btn--primary btn--sm mt-3", type: "button", text: "翻面看释义" });
      const front = el("div", { class: "flash-face" },
        el("div", { class: "flash-word", text: card.word }),
        ipa ? el("div", { class: "flash-ipa", text: ipa }) : null,
        el("div", { class: "flash-hint", text: "空格 / 点击卡片翻面" }),
        flipBtn);
      const preview = card.preview || {};
      const back = el("div", { class: "flash-face flash-face--back" },
        el("div", { class: "flash-meaning", text: def }),
        el("div", { class: "flash-ipa", text: card.word + (ipa ? "  " + ipa : "") }),
        el("div", { class: "flash-origin" },
          card.origin === "mistyped" ? el("span", { class: "chip chip--err", text: "打错 ×" + card.mistypes }) : el("span", { class: "chip chip--ghost", text: "手动收藏" }),
          el("span", { class: "chip chip--ghost", text: mode === "srs" ? "到期词" : "浏览模式 · 不改排程" })),
        el("div", { class: "flash-count", text: `${index + 1} / ${cards.length}` }));
      const cardEl = el("div", { class: "flash-card" }, front, back);
      const flipHint = el("p", { class: "muted", style: { textAlign: "center", marginTop: "12px", fontSize: "12px" }, text: "空格翻面 · 1–4 自评 · Esc 退出" });
      flipBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        if (!flipped) cardEl.click();
      });
      cardEl.addEventListener("click", () => {
        if (flipped) return;
        flipped = true;
        cardEl.classList.add("flipped");
        audio.flip();
        announce("已翻面：" + def);
        renderGradeBar();
        setTimeout(() => {
          const first = gradeHost.querySelector("button");
          if (first) first.focus({ preventScroll: true });
        }, 80);
      });
      const gradeHost = el("div");
      const wrap = el("div", { class: "flash-wrap" }, cardEl, flipHint, gradeHost);
      body.replaceChildren(wrap);
      function renderGradeBar() {
        if (mode === "browse") {
          const know = el("button", { class: "btn", type: "button" }, icon("check"), "认识");
          const unknown = el("button", { class: "btn", type: "button" }, icon("refresh"), "不认识");
          know.addEventListener("click", (event) => { event.stopPropagation(); counts.know += 1; next(); });
          unknown.addEventListener("click", (event) => { event.stopPropagation(); counts.unknown += 1; next(); });
          gradeHost.replaceChildren(el("div", { class: "grade-row", style: { gridTemplateColumns: "1fr 1fr" } }, unknown, know));
        } else {
          const grades = [
            ["again", "重来", preview.again],
            ["hard", "困难", preview.hard],
            ["good", "良好", preview.good],
            ["easy", "简单", preview.easy],
          ];
          const row = el("div", { class: "grade-row" });
          grades.forEach(([gradeKey, label, seconds]) => {
            const btn = el("button", { class: "grade-btn", type: "button", "data-grade": gradeKey },
              el("b", { text: label }),
              el("span", { text: seconds ? fmtInterval(seconds) : "" }));
            btn.addEventListener("click", (event) => {
              event.stopPropagation();
              grade(gradeKey);
            });
            row.appendChild(btn);
          });
          gradeHost.replaceChildren(row);
        }
      }
      cardEl._flip = () => {
        if (!flipped) cardEl.click();
      };
      cardEl._renderGrades = renderGradeBar;
    }

    async function grade(value) {
      const card = cards[index];
      if (!card) return;
      counts[value] = (counts[value] || 0) + 1;
      try {
        await api.gradeSrs(card.word, value);
      } catch (err) {
        uiToast(err.message, "err");
      }
      next();
    }

    function next() {
      index += 1;
      if (index >= cards.length) {
        summarize();
        return;
      }
      drawCard();
    }

    function summarize() {
      progress.style.transform = "scaleX(1)";
      const total = mode === "srs"
        ? counts.again + counts.hard + counts.good + counts.easy
        : counts.know + counts.unknown;
      const again = mode === "srs" ? counts.again : counts.unknown;
      const summary = el("div", { class: "review-summary" },
        el("div", { class: "label", text: mode === "srs" ? "复习结束" : "浏览结束" }),
        el("h2", { text: `完成 ${total} 个词` }),
        el("p", { text: mode === "srs"
          ? `重来 ${counts.again} · 困难 ${counts.hard} · 良好 ${counts.good} · 简单 ${counts.easy}。${again ? "重来的词 10 分钟后会再次出现。" : "今天的到期词清空了。"}`
          : `认识 ${counts.know} · 不认识 ${counts.unknown}。浏览模式不改动任何复习排程。` }),
        el("div", { class: "flex gap-2", style: { justifyContent: "center", marginTop: "18px", flexWrap: "wrap" } },
          el("button", { class: "btn btn--primary", type: "button", on: { click: () => {
            close();
            setTimeout(() => {
              if (mode === "srs") {
                api.fetchDue(50).then((data) => {
                  if (!data.cards.length) {
                    uiToast("到期词已清空", "ok");
                    refreshReviewState().then(() => viewCtx.refresh());
                    return;
                  }
                  openReviewStage(data.cards, "srs", viewCtx);
                });
              } else {
                openReviewStage(cards, "browse", viewCtx);
              }
            }, 60);
          } } }, icon("refresh"), mode === "srs" ? "再来一轮" : "再看一遍"),
          el("button", { class: "btn", type: "button", text: "返回生词本", on: { click: close } })));
      body.replaceChildren(summary);
      top.querySelector("#review-count").textContent = `${total} / ${cards.length}`;
      audio.complete();
    }

    function close() {
      document.removeEventListener("keydown", onKey, true);
      stage.remove();
      document.body.style.overflow = "";
      if (app) {
        app.inert = false;
        app.removeAttribute("aria-hidden");
      }
      refreshReviewState().then(() => viewCtx.refresh());
    }

    function onKey(event) {
      if (document.querySelector(".dialog.open, .sheet.open, .palette.open")) return;
      const target = event.target;
      const onControl = target && typeof target.closest === "function"
        && Boolean(target.closest("button, a[href], input, textarea, select, [role='button'], [role='link'], [role='tab']"));
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        return;
      }
      if (event.key === " ") {
        /* A focused button/link must keep its native Space activation; only
           the stage background maps Space to "flip the card". */
        if (onControl) return;
        event.preventDefault();
        const cardEl = stage.querySelector(".flash-card");
        if (cardEl && cardEl._flip) cardEl._flip();
        return;
      }
      if (mode === "srs" && ["1", "2", "3", "4"].indexOf(event.key) >= 0) {
        const map = { "1": "again", "2": "hard", "3": "good", "4": "easy" };
        const cardEl = stage.querySelector(".flash-card");
        if (cardEl && !cardEl.classList.contains("flipped")) {
          event.preventDefault();
          cardEl.click();
          return;
        }
        const btn = stage.querySelector('.grade-btn[data-grade="' + map[event.key] + '"]');
        if (btn) {
          event.preventDefault();
          btn.click();
        }
      }
    }

    document.addEventListener("keydown", onKey, true);
    drawCard();
  }

  return room;
}
