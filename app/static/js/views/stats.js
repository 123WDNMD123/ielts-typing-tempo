/* 手记 · cumulative performance, trend, streak calendar and weak keys. */
import { el, icon, fmtInt, fmtWpm, formatAccuracy, beijingDateLabel } from "../util.js";
import { state, updatePrefs, isLoggedIn } from "../store.js";
import { roomHead, emptyState, loadingState, trendChart, recordRows, keyboardView, streakCalendar, fingerLegend } from "../parts.js";
import * as api from "../api.js";
import { refreshSummary, refreshRecords, refreshKeyErrors } from "../data.js";
import { confirmAction, toast as uiToast } from "../ui.js";
import { openShare } from "../share.js";

const MODE_LABELS = {
  daily: "词汇练习", sentence: "每日一句", speed: "速度测试", course: "分级课程", corpus: "语料练习", review: "生词复习",
};

export function renderStats(ctx) {
  const room = el("div", { class: "room" });
  room.appendChild(roomHead({
    eyebrow: "手记 · Ledger",
    title: "把进步，记成可以复查的账。",
    lede: "最近 60 次练习、WPM 走向、打卡日历与错键热力，都从同一套云端成绩计算。",
    folio: "05",
    folioLabel: "手记",
  }));

  if (!isLoggedIn()) {
    room.appendChild(emptyState("登录后才能查看手记", "成绩、趋势、打卡与错键统计都随账号保存在云端。",
      el("button", { class: "btn btn--primary", type: "button", on: { click: () => import("../ui.js").then(({ openAuth }) => openAuth("login")) } }, "登录 / 注册")));
    return room;
  }

  const summary = state.summary;
  const records = state.records || [];
  const streak = (summary && summary.streak) || { current: 0, best: 0, days: [], threshold: 100 };
  const keyErrors = state.keyErrors || {};

  if (!summary) {
    room.appendChild(loadingState("正在汇总成绩…"));
    return room;
  }

  const total = summary.total || {};
  const strip = el("div", { class: "summary-strip", "data-stagger": "" },
    el("div", { class: "summary-cell" }, el("b", { text: String(total.sessions || 0), "data-count": String(total.sessions || 0), "data-count-format": "int" }), el("span", { text: "累计练习轮次" })),
    el("div", { class: "summary-cell" }, el("b", { text: fmtInt(total.chars || 0), "data-count": String(total.chars || 0), "data-count-format": "int" }), el("span", { text: "累计正确字符" })),
    el("div", { class: "summary-cell" }, el("b", { text: fmtWpm(total.bestWpm || 0), "data-count": String(total.bestWpm || 0), "data-count-format": "wpm" }), el("span", { text: "个人最佳 WPM" })),
    el("div", { class: "summary-cell" }, el("b", { text: formatAccuracy(total.avgAcc || 0), "data-count": String(total.avgAcc || 0), "data-count-format": "acc" }), el("span", { text: "平均准确率" })));
  room.appendChild(strip);

  const grid = el("div", { class: "stats-grid", "data-stagger": "" });
  room.appendChild(el("h2", { class: "sr-only", text: "成绩概览" }));
  const chartPanel = el("section", { class: "panel chart-card" },
    el("div", { class: "chart-head" },
      el("div", null,
        el("h3", { text: "WPM 走势" }),
        el("div", { class: "muted", style: { fontSize: "11.5px" }, text: "最近 30 次 · 从旧到新" })),
      el("div", { class: "chart-legend" }, el("span", null, el("i"), "净输入 WPM"))),
    trendChart(records));
  const calendarPanel = el("section", { class: "panel panel--flat" },
    el("div", { style: { padding: "18px 20px 0", display: "flex", justifyContent: "space-between", alignItems: "baseline" } },
      el("div", { class: "label", text: "连续打卡" }),
      el("span", { class: "chip chip--gold", text: `当前 ${streak.current} 天` })),
    el("div", { style: { padding: "12px 20px 0", display: "flex", gap: "24px" } },
      el("div", null, el("div", { style: { fontFamily: "var(--font-serif)", fontSize: "32px", lineHeight: "1.1" }, text: String(streak.best) }), el("div", { class: "muted", style: { fontSize: "11px" }, text: "最佳连续天数" })),
      el("div", null, el("div", { style: { fontFamily: "var(--font-serif)", fontSize: "32px", lineHeight: "1.1" }, text: String(streak.today || 0) }), el("div", { class: "muted", style: { fontSize: "11px" }, text: "今日正确字符" }))),
    streakCalendar(streak.days, streak.threshold),
    el("p", { class: "muted", style: { fontSize: "11px", padding: "0 20px 18px" }, text: `按北京时间统计，单日正确字符 ≥ ${streak.threshold || 100} 记作完成一天。` }));
  grid.append(chartPanel, calendarPanel);
  room.appendChild(grid);

  /* ------------------------------------------------------------ keyboard */
  let view = state.prefs.keyView || "fingers";
  const kbdBody = el("div");
  const totalHits = Object.values(keyErrors).reduce((sum, pair) => sum + pair.hits, 0);
  const totalErrs = Object.values(keyErrors).reduce((sum, pair) => sum + pair.errs, 0);
  const rate = totalHits ? (totalErrs / totalHits) * 100 : 0;
  const weak = Object.entries(keyErrors)
    .filter(([, pair]) => pair.hits >= 5 && pair.errs > 0)
    .map(([ch, pair]) => ({ ch, rate: pair.errs / pair.hits, errs: pair.errs, hits: pair.hits }))
    .sort((a, b) => b.rate - a.rate)
    .slice(0, 5);
  const kbdPanel = el("section", { class: "panel", style: { marginBottom: "26px" } },
    el("div", { class: "panel-head", style: { flexWrap: "wrap" } },
      el("div", null,
        el("h2", { text: "错键分析" }),
        el("p", { class: "muted", style: { fontSize: "11.5px", marginTop: "2px" }, text: "按「应该打的字符」累计 · 只保存键位，不保存文本" })),
      el("div", { class: "flex items-center gap-2", style: { flexWrap: "wrap" } },
        el("span", { class: "chip", text: `总错误率 ${rate.toFixed(1)}%` }),
        el("span", { class: "chip chip--ghost", text: `${fmtInt(totalErrs)} / ${fmtInt(totalHits)} 次` }),
        el("div", { class: "seg" },
          el("button", { type: "button", text: "指法配色", "aria-pressed": view === "fingers" ? "true" : "false" }),
          el("button", { type: "button", text: "错键热力", "aria-pressed": view === "heat" ? "true" : "false" })),
        el("button", { class: "btn btn--sm btn--ghost", type: "button", id: "clear-keys" }, icon("trash"), "清空统计"))),
    el("div", { class: "panel-body" }, kbdBody));
  const segButtons = kbdPanel.querySelectorAll(".seg button");
  segButtons[0].addEventListener("click", () => setView("fingers"));
  segButtons[1].addEventListener("click", () => setView("heat"));
  function setView(next) {
    view = next;
    updatePrefs({ keyView: next });
    segButtons[0].setAttribute("aria-pressed", next === "fingers" ? "true" : "false");
    segButtons[1].setAttribute("aria-pressed", next === "heat" ? "true" : "false");
    drawKeyboard();
  }
  function drawKeyboard() {
    kbdBody.replaceChildren(
      keyboardView({ keyErrors, view, nextChar: "" }),
      view === "fingers"
        ? fingerLegend()
        : el("div", { class: "finger-legend" },
          el("span", null, "错误率 "),
          el("span", null, "≥8%", el("i", { style: { background: "color-mix(in srgb, var(--err) 25%, transparent)" } })),
          el("span", null, "≥15%", el("i", { style: { background: "color-mix(in srgb, var(--err) 45%, transparent)" } })),
          el("span", null, "≥25%", el("i", { style: { background: "color-mix(in srgb, var(--err) 65%, transparent)" } }))),
      el("p", { class: "kbd-note", text: "总敲击少于 5 次或零错误的键不着色，避免偶发误触被放大。" }),
      weak.length
        ? el("div", { class: "chip-row", style: { justifyContent: "center", marginTop: "12px" } },
          el("span", { class: "muted", style: { fontSize: "11.5px" }, text: "薄弱键：" }),
          weak.map((item) => el("span", { class: "chip chip--err", text: `${item.ch} · ${(item.rate * 100).toFixed(0)}%` })))
        : el("p", { class: "kbd-note", text: "还没有足够样本。完成几轮练习后，这里会标出需要留意的键。" }));
  }
  drawKeyboard();
  kbdPanel.querySelector("#clear-keys").addEventListener("click", async () => {
    const ok = await confirmAction({
      title: "清空错键统计？",
      message: "服务端与缓存中的键位样本都会清零，指法与热力视图会立即恢复空白。成绩记录不受影响。",
      confirmText: "清空",
      danger: true,
    });
    if (!ok) return;
    try {
      await api.clearKeyErrors();
      await refreshKeyErrors();
      uiToast("错键统计已清空", "ok");
      ctx.refresh();
    } catch (err) {
      uiToast(err.message, "err");
    }
  });
  room.appendChild(kbdPanel);

  /* ------------------------------------------------------------ records */
  const recordsPanel = el("section", { class: "panel", style: { marginBottom: "26px" } },
    el("div", { class: "panel-head" },
      el("div", null,
        el("h2", { text: "最近 60 次练习" }),
        el("p", { class: "muted", style: { fontSize: "11.5px", marginTop: "2px" }, text: "速度、词汇、课程与语料共用同一成绩口径" })),
      el("div", { class: "flex gap-2" },
        el("button", { class: "btn btn--sm", type: "button", id: "share-best" }, icon("download"), "分享最佳"),
        el("button", { class: "btn btn--sm btn--danger", type: "button", id: "clear-records" }, icon("trash"), "清空记录"))),
    el("div", { class: "panel-body", style: { padding: "0 20px 16px" } }, recordRows(records, { labelFn: (mode) => MODE_LABELS[mode] || mode })));
  room.appendChild(recordsPanel);

  recordsPanel.querySelector("#clear-records").addEventListener("click", async () => {
    const ok = await confirmAction({
      title: "清空全部成绩？",
      message: "最近 60 次与累计表现会被删除，打卡日历也会随之重置。生词本与错键统计不受影响。",
      confirmText: "清空成绩",
      danger: true,
    });
    if (!ok) return;
    try {
      await api.clearRecords();
      await Promise.all([refreshSummary(), refreshRecords()]);
      uiToast("成绩记录已清空", "ok");
      ctx.refresh();
    } catch (err) {
      uiToast(err.message, "err");
    }
  });
  recordsPanel.querySelector("#share-best").addEventListener("click", () => {
    const best = records.slice().sort((a, b) => (Number(b.wpm) || 0) - (Number(a.wpm) || 0))[0];
    if (!best) {
      uiToast("还没有可分享的成绩", "err");
      return;
    }
    openShare({
      name: state.user ? state.user.name : "练习者",
      wpm: best.wpm,
      accuracy: best.acc,
      secs: best.secs,
      chars: best.chars,
      streak: streak.current,
      isBest: true,
      modeLabel: MODE_LABELS[best.mode] || best.mode,
      label: best.label || "",
      date: beijingDateLabel(),
    });
  });

  if (!records.length) {
    room.appendChild(emptyState("这本手记还是空的", "完成一轮练习后，成绩、趋势与打卡会自动出现在这里。",
      el("button", { class: "btn btn--primary", type: "button", on: { click: () => ctx.navigate("#/practice") } }, "去训练")));
  } else {
    room.appendChild(el("p", { class: "muted", style: { fontSize: "11.5px", textAlign: "center" }, text: "成绩保存在云端 SQLite；刷新或换设备登录后仍然一致。" }));
  }
  return room;
}
