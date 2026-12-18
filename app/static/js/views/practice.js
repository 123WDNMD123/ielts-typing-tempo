/* 训练场 · pick a mode, tune it in a sheet, start on the stage. */
import { el, icon, fmtWpm } from "../util.js";
import { state, isLoggedIn } from "../store.js";
import { roomHead } from "../parts.js";
import * as content from "../content.js";
import { openSession } from "./session.js";
import { showDialog, openAuth, toast } from "../ui.js";

function guard(ctx, config) {
  if (!isLoggedIn()) {
    toast("登录后才能开始练习并保存成绩", "err");
    openAuth("login");
    return;
  }
  openSession(config).then(() => ctx.refresh());
}

function choiceGroup(options, current, onChange) {
  const group = el("div", { class: "seg", role: "group" });
  let value = current;
  for (const [key, label] of options) {
    const btn = el("button", {
      type: "button", text: label, "aria-pressed": key === value ? "true" : "false",
    });
    btn.addEventListener("click", () => {
      value = key;
      Array.from(group.children).forEach((child) => child.setAttribute("aria-pressed", "false"));
      btn.setAttribute("aria-pressed", "true");
      onChange(key);
    });
    group.appendChild(btn);
  }
  group.getValue = () => value;
  return group;
}

export function renderPractice(ctx) {
  const room = el("div", { class: "room" });
  room.appendChild(roomHead({
    eyebrow: "训练 · Practice",
    title: "选一种手感，然后开始。",
    lede: "四种材料，一套计分：词汇、速度、分级课程与雅思语料。练完都会进入同一本手记。",
    folio: "02",
    folioLabel: "训练",
  }));

  const best = state.summary && state.summary.total ? state.summary.total.bestWpm : 0;
  const sessions = state.summary && state.summary.total ? state.summary.total.sessions : 0;
  const streak = state.summary && state.summary.streak ? state.summary.streak.current : 0;
  const due = state.reviewState ? state.reviewState.due : 0;
  room.appendChild(el("div", { class: "today-strip", "data-stagger": "" },
    el("div", { class: "strip-cell" }, el("b", { text: fmtWpm(best) }), el("span", { text: "个人最佳 WPM" })),
    el("div", { class: "strip-cell" }, el("b", { text: String(sessions) }), el("span", { text: "累计练习轮次" })),
    el("div", { class: "strip-cell" }, el("b", { text: String(streak) + " 天" }), el("span", { text: "当前连续打卡" })),
    el("div", { class: "strip-cell strip-cell--accent" }, el("b", { text: String(due) }), el("span", { text: "到期复习词" }))));

  const modes = [
    {
      n: "01", title: "词汇练习", desc: "8 个雅思主题，逐词输入。每个词完成后出现音标与释义，可以朗读、收藏，也可以直接跳过。",
      chips: ["10 / 20 / 30 / 50 词", "错词回流生词本", "自动发音可选"],
      open: () => openVocabulary(ctx),
    },
    {
      n: "02", title: "速度测试", desc: "30 秒到 3 分钟，读完一段真实雅思文章或听力原文。第一个有效按键才开始计时。",
      chips: ["30s / 1 / 2 / 3 min", "阅读 · 听力 · 随机", "实时 WPM 曲线"],
      open: () => openSpeed(ctx),
    },
    {
      n: "03", title: "分级课程", desc: "从 547 个学术高频词，到 176 个固定搭配，再到 32 篇真题篇章。按分级批次推进。",
      chips: ["初级单字", "中级词组", "高级篇章"],
      open: () => openCourse(ctx),
    },
    {
      n: "04", title: "雅思语料库", desc: "64 条可迁移表达：写作观点、口语表达、同义替换与听力细节。搜索后一键开练。",
      chips: ["64 条表达", "四类筛选", "整句练习"],
      open: () => ctx.navigate("#/library?tab=corpus"),
    },
  ];

  const list = el("div", { class: "mode-list", "data-stagger": "" });
  for (const mode of modes) {
    const row = el("button", { class: "mode-row", type: "button", on: { click: mode.open } },
      el("span", { class: "mode-index", text: mode.n }),
      el("span", null,
        el("span", { class: "mode-title", text: mode.title }),
        el("span", { class: "mode-desc", text: mode.desc }),
        el("span", { class: "mode-meta" }, mode.chips.map((chip) => el("span", { class: "chip", text: chip })))),
      el("span", { class: "mode-go" }, icon("arrowRight")));
    list.appendChild(row);
  }
  room.appendChild(list);

  room.appendChild(el("div", { class: "notice", style: { marginTop: "22px", display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" } },
    el("span", { text: "每日一句在「今日」页；生词复习在「回想」页。两者与训练共用同一套计分。" }),
    el("button", { class: "btn btn--sm", type: "button", on: { click: () => ctx.navigate("#/today") } }, "去今日", icon("arrowRight"))));

  room.appendChild(el("div", { class: "section-head" }, el("h2", { text: "练前须知" })));
  room.appendChild(el("div", { class: "panel panel--flat", style: { padding: "18px 20px", display: "grid", gap: "10px" } },
    el("p", { class: "muted", style: { fontSize: "12.5px" }, text: "· 计时从第一个有效按键开始；设置、分享等浮层打开时自动暂停。" }),
    el("p", { class: "muted", style: { fontSize: "12.5px" }, text: "· 正确字符按净输入计算，退格会撤回它加上的字符，不会重复计数。" }),
    el("p", { class: "muted", style: { fontSize: "12.5px" }, text: "· 错键统计按「应该打的字符」累计，只保存单个键位，不保存任何文本内容。" }),
    el("p", { class: "muted", style: { fontSize: "12.5px" }, text: "· 半专注在第一个按键时进入；Esc 或右上角按钮一步退出。" })));
  return room;
}

function openVocabulary(ctx) {
  const topics = content.topics();
  let topicKey = (topics[0] && topics[0].key) || "education";
  let size = 10;
  const topicRow = el("div", { class: "chip-row" });
  topics.forEach((topic) => {
    const chip = el("button", {
      class: "chip" + (topic.key === topicKey ? " chip--accent" : ""),
      type: "button",
      "aria-pressed": topic.key === topicKey ? "true" : "false",
      text: topic.label,
    });
    chip.addEventListener("click", () => {
      topicKey = topic.key;
      Array.from(topicRow.children).forEach((node) => {
        node.classList.remove("chip--accent");
        node.setAttribute("aria-pressed", "false");
      });
      chip.classList.add("chip--accent");
      chip.setAttribute("aria-pressed", "true");
      summary.textContent = describe(topic, size);
    });
    topicRow.appendChild(chip);
  });
  const summary = el("p", { class: "muted", style: { fontSize: "12px" } });
  const sizeGroup = choiceGroup([["10", "10 词"], ["20", "20 词"], ["30", "30 词"], ["50", "50 词"]], "10", (value) => {
    size = Number(value);
    summary.textContent = describe(content.topicByKey(topicKey), size);
  });
  function describe(topic, count) {
    if (!topic) return "";
    const core = topic.pool.length;
    return count > core
      ? `${topic.label}：${core} 个主题词 + ${count - core} 个学术拓展词。`
      : `${topic.label}：从 ${core} 个主题词中抽取 ${count} 个。`;
  }
  summary.textContent = describe(content.topicByKey(topicKey), size);
  const startBtn = el("button", { class: "btn btn--primary", type: "button" }, icon("play"), "开始这一轮");
  const dialog = showDialog({
    title: "词汇练习",
    subtitle: "主题词 · 逐词释义 · 错词自动回流",
    body: el("div", { style: { display: "grid", gap: "18px" } },
      el("div", { class: "field" }, el("label", { text: "主题" }), topicRow),
      el("div", { class: "field" }, el("label", { text: "每轮词数" }), sizeGroup),
      summary,
      el("div", { class: "notice", text: "完成后出现释义卡；Space / Enter 继续。打错的词在本轮结算时自动收进生词本。" })),
    foot: startBtn,
  });
  startBtn.addEventListener("click", () => {
    dialog.close(true);
    guard(ctx, { kind: "daily", topicKey, size });
  });
}

function openSpeed(ctx) {
  let duration = 60;
  let source = "random";
  const durationGroup = choiceGroup([["30", "30 秒"], ["60", "1 分钟"], ["120", "2 分钟"], ["180", "3 分钟"]], "60", (value) => {
    duration = Number(value);
  });
  const sourceGroup = choiceGroup([["random", "随机"], ["reading", "阅读文章"], ["listening", "听力原文"]], "random", (value) => {
    source = value;
  });
  const startBtn = el("button", { class: "btn btn--primary", type: "button" }, icon("play"), "开始测试");
  const dialog = showDialog({
    title: "速度测试",
    subtitle: "真实雅思文章 · 第一个按键起算",
    body: el("div", { style: { display: "grid", gap: "18px" } },
      el("div", { class: "field" }, el("label", { text: "时长" }), durationGroup),
      el("div", { class: "field" }, el("label", { text: "素材" }), sourceGroup),
      el("p", { class: "muted", style: { fontSize: "12px" }, text: "素材来自剑 13 / 剑 17 真题原文，共 23 篇阅读与 9 篇听力原文。" }),
      el("div", { class: "notice", text: "测试中实时展示 WPM、准确率与剩余时间；结束生成报告，可生成分享卡。" })),
    foot: startBtn,
  });
  startBtn.addEventListener("click", () => {
    dialog.close(true);
    guard(ctx, { kind: "speed", duration, source });
  });
}

function openCourse(ctx) {
  let level = "basic";
  let selectedId = null;
  const listHost = el("div", { style: { display: "grid", gap: "6px", maxHeight: "290px", overflow: "auto", padding: "4px" } });
  const levelGroup = choiceGroup([["basic", "初级单字"], ["intermediate", "中级词组"], ["advanced", "高级篇章"]], "basic", (value) => {
    level = value;
    renderList();
  });
  function renderList() {
    const batches = content.courseBatches(level);
    selectedId = batches.length ? batches[0].id : null;
    listHost.replaceChildren();
    if (!batches.length) {
      listHost.appendChild(el("div", { class: "empty-inline", text: "这个级别还没有素材。" }));
      return;
    }
    batches.forEach((batch) => {
      const btn = el("button", {
        type: "button",
        class: "work-row",
        style: {
          border: "1px solid " + (batch.id === selectedId ? "var(--accent)" : "var(--line)"),
          borderRadius: "6px", background: batch.id === selectedId ? "var(--accent-soft)" : "var(--sheet)",
          padding: "10px 12px",
        },
      },
        el("span", null,
          el("span", { class: "work-title", style: { fontSize: "13px" }, text: batch.title }),
          el("span", { class: "work-sub" }, batch.range, " · ", String(batch.count) + (level === "advanced" ? " 词" : " 项"))),
        el("span", { class: "chip chip--ghost", text: batch.meta }));
      btn.addEventListener("click", () => {
        selectedId = batch.id;
        Array.from(listHost.children).forEach((node) => {
          node.style.border = "1px solid var(--line)";
          node.style.background = "var(--sheet)";
        });
        btn.style.border = "1px solid var(--accent)";
        btn.style.background = "var(--accent-soft)";
      });
      listHost.appendChild(btn);
    });
  }
  renderList();
  const startBtn = el("button", { class: "btn btn--primary", type: "button" }, icon("play"), "开练");
  const dialog = showDialog({
    title: "分级课程",
    subtitle: "初级 547 词 · 中级 176 词组 · 高级 32 篇",
    wide: true,
    body: el("div", { style: { display: "grid", gap: "16px" } },
      levelGroup,
      el("div", { class: "muted", style: { fontSize: "12px" }, text: "选择一个批次；高级篇章可直接选择阅读或听力原文。" }),
      listHost),
    foot: startBtn,
  });
  startBtn.addEventListener("click", () => {
    const batch = content.courseBatches(level).find((b) => b.id === selectedId);
    if (!batch) return;
    dialog.close(true);
    guard(ctx, { kind: "course", batch });
  });
}
