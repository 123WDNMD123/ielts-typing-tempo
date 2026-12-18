/* 素材馆 · the library: graded courses, IELTS expressions, topic glossary. */
import { el, icon, storageGet, storageSet } from "../util.js";
import { state, isLoggedIn } from "../store.js";
import { roomHead, emptyState } from "../parts.js";
import * as content from "../content.js";
import { openSession } from "./session.js";
import { showDialog, openAuth, toast } from "../ui.js";
import { speak } from "../audio.js";

const READ_KEY = "tempo.read.v1";
function readSet() {
  const list = storageGet(READ_KEY, []);
  return new Set(Array.isArray(list) ? list : []);
}
function markRead(id) {
  const set = readSet();
  set.add(id);
  storageSet(READ_KEY, Array.from(set).slice(-500));
}

function practicedSets() {
  const batches = new Set();
  const expressions = new Set();
  for (const record of state.records || []) {
    const meta = record.meta || {};
    if (meta.batchId) batches.add(meta.batchId);
    if (meta.expressionId) expressions.add(meta.expressionId);
  }
  return { batches, expressions };
}

function start(config, ctx, opts) {
  if (!isLoggedIn()) {
    toast("登录后才能开始练习", "err");
    openAuth("login");
    return;
  }
  openSession(config, opts).then(() => { ctx.refresh(); stampPracticed(config); });
}

/* v1.3 return continuity: the just-practised row's done dot lands like a seal
   (220ms scale 0.6 -> 1 + opacity, CSS .stamp-in).  Runs after ctx.refresh(). */
function stampPracticed(config) {
  const id = (config.batch && config.batch.id) || (config.expression && config.expression.id);
  if (!id) return;
  const row = document.querySelector('[data-work-id="' + id + '"]');
  if (!row) return;
  const dot = row.querySelector(".status-dot.done");
  if (!dot) return;
  dot.classList.add("stamp-in");
  dot.addEventListener("animationend", () => dot.classList.remove("stamp-in"), { once: true });
}

export function renderLibrary(ctx) {
  const room = el("div", { class: "room" });
  room.appendChild(roomHead({
    eyebrow: "素材馆 · Library",
    title: "素材不是列表，是路径。",
    lede: "按分级课程推进，或用关键词找到一条能立刻迁移到考场上的表达。",
    folio: "03",
    folioLabel: "素材",
  }));

  const params = new URLSearchParams((ctx.query || "").toString());
  let tab = params.get("tab") || "courses";
  if (["courses", "corpus", "words"].indexOf(tab) < 0) tab = "courses";
  const tabs = el("div", { class: "seg", role: "tablist", "aria-label": "素材类型" });
  const tabButtons = {};
  [["courses", "分级课程"], ["corpus", "雅思语料"], ["words", "主题词汇"]].forEach(([key, label]) => {
    const btn = el("button", { type: "button", role: "tab", text: label, "aria-selected": key === tab ? "true" : "false" });
    btn.addEventListener("click", () => setTab(key));
    tabButtons[key] = btn;
    tabs.appendChild(btn);
  });
  const host = el("div");
  room.append(tabs, host);

  function setTab(next) {
    tab = next;
    Object.keys(tabButtons).forEach((key) => {
      tabButtons[key].setAttribute("aria-selected", key === next ? "true" : "false");
    });
    try {
      history.replaceState(null, "", "#/library?tab=" + next);
    } catch (err) {
      /* hash may be unavailable in tests */
    }
    renderTab();
  }

  function renderTab() {
    host.replaceChildren();
    if (tab === "courses") host.appendChild(renderCourses(ctx));
    else if (tab === "corpus") host.appendChild(renderCorpus(ctx));
    else host.appendChild(renderWords(ctx));
  }

  renderTab();
  return room;
}

function renderCourses(ctx) {
  const { batches: done } = practicedSets();
  const read = readSet();
  let level = "all";
  let query = "";
  const wrap = el("div");
  const bar = el("div", { class: "library-bar" },
    el("label", { class: "search" }, icon("search"),
      el("input", {
        class: "input",
        placeholder: "搜课程标题或字母范围",
        "aria-label": "搜索课程",
        on: { input: (event) => { query = event.target.value.trim().toLowerCase(); draw(); } },
      })),
    el("div", { class: "seg", role: "group", "aria-label": "难度" }));
  [["all", "全部"], ["basic", "初级"], ["intermediate", "中级"], ["advanced", "高级"]].forEach(([key, label]) => {
    const btn = el("button", { type: "button", text: label, "aria-pressed": key === level ? "true" : "false" });
    btn.addEventListener("click", () => {
      level = key;
      Array.from(btn.parentNode.children).forEach((node) => node.setAttribute("aria-pressed", "false"));
      btn.setAttribute("aria-pressed", "true");
      draw();
    });
    bar.querySelector(".seg").appendChild(btn);
  });
  const summary = el("p", { class: "muted", style: { fontSize: "12px", margin: "4px 0 18px" } });
  const list = el("div", { class: "work-list" });
  wrap.append(bar, summary, list);

  function allBatches() {
    return [
      ...content.courseBatches("basic"),
      ...content.courseBatches("intermediate"),
      ...content.courseBatches("advanced"),
    ];
  }

  function draw() {
    const items = allBatches().filter((batch) => {
      if (level !== "all" && batch.level !== level) return false;
      if (!query) return true;
      return (batch.title + " " + batch.range + " " + batch.meta).toLowerCase().includes(query);
    });
    summary.textContent = `${items.length} 个批次 · 初级 ${content.courseBatches("basic").length} · 中级 ${content.courseBatches("intermediate").length} · 高级 ${content.courseBatches("advanced").length}`;
    list.replaceChildren();
    if (!items.length) {
      list.appendChild(emptyState("没有匹配的课程", "换一个关键词或难度试试。"));
      return;
    }
    for (const batch of items.slice(0, 80)) {
      const finished = done.has(batch.id);
      const wasRead = read.has(batch.id);
      const row = el("button", { class: "work-row", type: "button" },
        el("span", null,
          el("span", { class: "work-kicker" },
            el("span", { class: "status-dot" + (finished ? " done" : wasRead ? " practiced" : "") }),
            el("span", { text: batch.meta }),
            el("span", { text: "·" }),
            el("span", { text: batch.level === "basic" ? "初级" : batch.level === "intermediate" ? "中级" : "高级" })),
          el("span", { class: "work-title", text: batch.title }),
          el("span", { class: "work-sub" },
            el("span", { text: batch.range + " · " + String(batch.count) + (batch.level === "advanced" ? " 词" : batch.level === "basic" ? " 词" : " 组") }),
            finished ? el("span", { style: { color: "var(--ok)" }, text: "已练过" }) : wasRead ? el("span", { style: { color: "var(--gold)" }, text: "已读" }) : null)),
        el("span", { class: "work-actions" },
          el("span", { class: "chip chip--ghost", text: finished ? "再练一次" : "开练" }),
          el("span", { class: "mode-go" }, icon("arrowRight"))));
      row.setAttribute("data-work-id", batch.id);
      row.addEventListener("click", () => openBatch(batch, ctx, row.getBoundingClientRect()));
      list.appendChild(row);
    }
  }
  draw();
  return wrap;
}

function openBatch(batch, ctx, fromRect) {
  const body = el("div", { class: "detail-sheet" });
  body.appendChild(el("div", { class: "detail-meta" },
    el("span", { class: "chip", text: batch.meta }),
    el("span", { class: "chip chip--ghost", text: batch.level === "basic" ? "初级" : batch.level === "intermediate" ? "中级" : "高级" }),
    el("span", { class: "chip chip--ghost", text: String(batch.count) + (batch.level === "advanced" ? " 词" : " 项") })));
  if (batch.level === "advanced") {
    markRead(batch.id);
    body.appendChild(el("div", { class: "detail-text", text: batch.article.text.slice(0, 1200) + (batch.article.text.length > 1200 ? "…" : "") }));
  } else {
    body.appendChild(el("div", { class: "detail-text", style: { maxHeight: "260px" }, text: batch.items.map((item) => item.w).join(" · ") }));
  }
  const startBtn = el("button", { class: "btn btn--primary", type: "button" }, icon("play"), "开始这一批");
  const dialog = showDialog({
    title: batch.title,
    subtitle: batch.level === "advanced" ? "高级篇章 · " + batch.article.kind : "分级课程 · " + batch.range,
    wide: true,
    body,
    foot: startBtn,
  });
  startBtn.addEventListener("click", () => {
    dialog.close(true);
    start({ kind: "course", batch }, ctx, { fromRect });
  });
}

function renderCorpus(ctx) {
  const { expressions: done } = practicedSets();
  let category = "all";
  let query = "";
  const wrap = el("div");
  const bar = el("div", { class: "library-bar" },
    el("label", { class: "search" }, icon("search"),
      el("input", {
        class: "input",
        placeholder: "搜关键词、中文释义或话题",
        "aria-label": "搜索语料",
        on: { input: (event) => { query = event.target.value.trim(); draw(); } },
      })));
  const seg = el("div", { class: "seg", role: "group", "aria-label": "语料分类" });
  const cats = content.categories();
  const catOptions = [["all", "全部"], ["writing", "写作观点"], ["speaking", "口语表达"], ["paraphrase", "同义替换"], ["listening", "听力细节"]];
  catOptions.forEach(([key, label]) => {
    const btn = el("button", { type: "button", text: label, "aria-pressed": key === category ? "true" : "false" });
    btn.addEventListener("click", () => {
      category = key;
      Array.from(seg.children).forEach((node) => node.setAttribute("aria-pressed", "false"));
      btn.setAttribute("aria-pressed", "true");
      draw();
    });
    seg.appendChild(btn);
  });
  bar.appendChild(seg);
  const summary = el("p", { class: "muted", style: { fontSize: "12px", margin: "4px 0 18px" } });
  const list = el("div", { class: "work-list" });
  wrap.append(bar, summary, list);

  function draw() {
    const items = content.searchExpressions(query, category);
    summary.textContent = `${items.length} 条可迁移表达 · 类别 ${Object.keys(cats).length} 类`;
    list.replaceChildren();
    if (!items.length) {
      list.appendChild(emptyState("没有匹配的表达", "试试更宽的词，或切换到「全部」类别。"));
      return;
    }
    items.forEach((expr) => {
      const finished = done.has(expr.id);
      const row = el("button", { class: "work-row", type: "button" },
        el("span", null,
          el("span", { class: "work-kicker" },
            el("span", { class: "status-dot" + (finished ? " done" : "") }),
            el("span", { text: expr.catLabel }),
            el("span", { text: "·" }),
            el("span", { text: expr.topic || "综合" }),
            finished ? el("span", { style: { color: "var(--ok)" }, text: "已练过" }) : null),
          el("span", { class: "work-title", style: { fontFamily: "var(--font-serif)", fontSize: "17px" }, text: expr.en }),
          el("span", { class: "work-sub" },
            el("span", { text: expr.zh }),
            expr.note ? el("span", { text: expr.note }) : null)),
        el("span", { class: "work-actions" },
          el("span", { class: "chip chip--ghost", text: "开练" }),
          el("span", { class: "mode-go" }, icon("arrowRight"))));
      row.setAttribute("data-work-id", expr.id);
      row.addEventListener("click", () => start({ kind: "corpus", expression: expr }, ctx, { fromRect: row.getBoundingClientRect() }));
      list.appendChild(row);
    });
  }
  draw();
  return wrap;
}

function renderWords(ctx) {
  let query = "";
  let topic = "all";
  let limit = 60;
  const wrap = el("div");
  const bar = el("div", { class: "library-bar" },
    el("label", { class: "search" }, icon("search"),
      el("input", {
        class: "input",
        placeholder: "搜单词或中文释义",
        "aria-label": "搜索单词",
        on: { input: (event) => { query = event.target.value.trim().toLowerCase(); limit = 60; draw(); } },
      })));
  const topicSeg = el("div", { class: "seg", role: "group", "aria-label": "主题" });
  [["all", "全部"]].concat(content.topics().map((t) => [t.key, t.label])).forEach(([key, label]) => {
    const btn = el("button", { type: "button", text: label, "aria-pressed": key === topic ? "true" : "false" });
    btn.addEventListener("click", () => {
      topic = key;
      limit = 60;
      Array.from(topicSeg.children).forEach((node) => node.setAttribute("aria-pressed", "false"));
      btn.setAttribute("aria-pressed", "true");
      draw();
    });
    topicSeg.appendChild(btn);
  });
  wrap.append(bar, topicSeg);
  const summary = el("p", { class: "muted", style: { fontSize: "12px", margin: "12px 0 14px" } });
  const list = el("div", { class: "work-list" });
  const more = el("button", { class: "btn btn--ghost", type: "button", text: "显示更多", style: { marginTop: "16px" } });
  more.addEventListener("click", () => {
    limit += 60;
    draw();
  });
  wrap.append(summary, list, more);

  function draw() {
    const all = content.words().filter((word) => {
      if (!word.d || !word.p) return false;
      if (topic !== "all" && (word.topics || []).indexOf(topic) < 0) return false;
      if (!query) return true;
      return (word.w + " " + word.d).toLowerCase().includes(query);
    });
    summary.textContent = `${all.length} 个词条 · 词表与音标来自参考站迁移，保留原始分类与数量`;
    list.replaceChildren();
    if (!all.length) {
      list.appendChild(emptyState("没有匹配的词", "换一个关键词或主题。"));
      more.style.display = "none";
      return;
    }
    all.slice(0, limit).forEach((word) => {
      const row = el("div", { class: "work-row", style: { gridTemplateColumns: "minmax(0,1fr) auto" } },
        el("div", null,
          el("div", { class: "work-title", style: { fontFamily: "var(--font-serif)", fontSize: "19px" }, text: word.w }),
          el("div", { class: "work-sub" },
            word.p ? el("span", { style: { fontFamily: "var(--font-phonetic)", fontSize: "13px" }, text: word.p }) : null,
            el("span", { text: word.d || "释义待补" }),
            el("span", { class: "chip chip--ghost", text: (word.topics || []).map((key) => {
              const t = content.topicByKey(key);
              return t ? t.label : "综合";
            }).join(" · ") }))),
        el("button", {
          class: "icon-btn", type: "button", "aria-label": "朗读 " + word.w,
          on: { click: (event) => {
            event.stopPropagation();
            if (!speak(word.w)) toast("当前浏览器不支持英语语音", "err");
          } },
        }, icon("volume")));
      list.appendChild(row);
    });
    more.style.display = all.length > limit ? "" : "none";
  }
  draw();
  return wrap;
}
