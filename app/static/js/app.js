/* Tempo — app shell: boot, masthead, hash router + command palette. */
import { el, icon, clear, announce, isTypingTarget } from "./util.js";
import {
  state, subscribe, setRoute, setUser, setPrefs, loadLocalPrefsAgain,
  applyPrefs, effectiveMotion, onReducedMotionChange, isStaff, updatePrefs,
} from "./store.js";
import motion from "./motion.js";
import { toast, pushBackLayer, lockAppInert, unlockAppInert } from "./ui.js";
import { openSettings } from "./views/settings.js";
import { openAuth } from "./views/auth.js";
import { openSession } from "./views/session.js";
import { renderToday } from "./views/today.js";
import { renderPractice } from "./views/practice.js";
import { renderLibrary } from "./views/library.js";
import { renderReview } from "./views/review.js";
import { renderStats } from "./views/stats.js";
import { renderClassroom } from "./views/classroom.js";
import * as data from "./data.js";
import * as content from "./content.js";
import * as api from "./api.js";
import { audio } from "./audio.js";

const ROUTES = {
  today: { label: "今日", title: "今日", render: renderToday, staff: false },
  practice: { label: "训练", title: "训练场", render: renderPractice, staff: false },
  library: { label: "素材", title: "素材馆", render: renderLibrary, staff: false },
  review: { label: "回想", title: "回想", render: renderReview, staff: false },
  stats: { label: "手记", title: "手记", render: renderStats, staff: false },
  classroom: { label: "教室", title: "教室", render: renderClassroom, staff: true },
};

const ROOM_ICONS = { today: "home", practice: "keyboard", library: "book", review: "star", stats: "chart", classroom: "users" };
const ROUTE_ORDER = ["today", "practice", "library", "review", "stats", "classroom"];

let currentRoute = "today";
let currentQuery = "";
let rendering = false;
let paletteState = null;

function bootError(error) {
  const boot = document.getElementById("boot");
  if (!boot) return;
  clear(boot);
  boot.append(
    el("div", { class: "boot-mark" }, el("span", { class: "boot-dot" }), el("span", { class: "boot-bar" }), el("span", { class: "boot-dot" })),
    el("p", { class: "boot-name", text: "Tempo" }),
    el("p", { class: "boot-line", text: "无法连接到打字台" }),
    el("div", { class: "error-box", style: { maxWidth: "360px", margin: "18px auto 0", textAlign: "left" }, text: error.message || "网络连接失败" }),
    el("button", {
      class: "btn", type: "button", text: "重试", style: { margin: "16px auto 0" },
      on: { click: () => window.location.reload() },
    })
  );
}

/* v1.2 A2: visualViewport -> --vvh/--kb + html[data-keyboard].  iOS keeps the
   layout viewport full-height when the soft keyboard opens, so fixed layers
   yield via var(--kb); Android (interactive-widget=resizes-content) shrinks
   the layout itself and --kb stays ~0 there. */
function initViewport() {
  const rootEl = document.documentElement;
  const vv = window.visualViewport;
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const orientKey = () => (window.innerWidth >= window.innerHeight ? "landscape" : "portrait");
  let maxInner = window.innerHeight;
  const maxByOrient = { portrait: 0, landscape: 0 };
  maxByOrient[orientKey()] = maxInner;
  let raf = 0;
  const update = () => {
    raf = 0;
    const inner = window.innerHeight;
    const height = vv ? vv.height : inner;
    const offset = vv ? vv.offsetTop : 0;
    const kb = Math.max(0, Math.round(inner - height - offset));
    const open = kb > 80 || (coarse && inner < maxInner * 0.75);
    if (!open) {
      maxInner = Math.max(maxInner, inner);
      const key = orientKey();
      maxByOrient[key] = Math.max(maxByOrient[key], inner);
    }
    rootEl.style.setProperty("--vvh", Math.round(height) + "px");
    rootEl.style.setProperty("--kb", (open ? kb : 0) + "px");
    rootEl.dataset.keyboard = open ? "open" : "closed";
  };
  const schedule = () => { if (!raf) raf = requestAnimationFrame(update); };
  update();
  window.addEventListener("resize", schedule);
  /* The keyboard shrink itself can cross the square aspect (768x1024 ->
     768x594) and fire orientationchange: never lower the baseline while the
     keyboard is open; on a real rotation adopt the new orientation's own
     baseline so landscape does not inherit the portrait height. */
  window.addEventListener("orientationchange", () => {
    setTimeout(() => {
      if (rootEl.dataset.keyboard !== "open") {
        maxInner = Math.max(maxByOrient[orientKey()], window.innerHeight);
      }
      schedule();
    }, 120);
  });
  if (vv) {
    vv.addEventListener("resize", schedule);
    vv.addEventListener("scroll", schedule);
  }
}

async function boot() {
  initViewport();
  applyPrefs();
  motion.init(effectiveMotion());
  onReducedMotionChange(() => {
    motion.setLevel(effectiveMotion());
  });

  let payload;
  try {
    payload = await data.boot();
  } catch (error) {
    bootError(error);
    return;
  }
  content.setContent(payload.content);
  applyPrefs();
  motion.setLevel(effectiveMotion());

  const app = document.getElementById("app");
  if (!window.location.hash) history.replaceState(null, "", "#/today");
  app.hidden = false;
  renderMasthead();
  renderDock();
  buildRouter();
  const initial = parseHash();
  setRoute(initial.route);
  await renderRoute({ animate: false, scroll: false });
  const bootScreen = document.getElementById("boot");
  if (bootScreen) {
    bootScreen.classList.add("is-gone");
    setTimeout(() => bootScreen.remove(), motion.ms(350));
  }
  announce("Tempo 已就绪");
}

function parseHash() {
  const raw = (window.location.hash || "").replace(/^#\/?/, "");
  const [path, qs] = raw.split("?");
  let route = path || "today";
  if (!ROUTES[route]) route = "today";
  if (ROUTES[route].staff && !isStaff()) route = "today";
  return { route, query: qs || "" };
}

function buildRouter() {
  window.addEventListener("hashchange", () => {
    const next = parseHash();
    if (!window.location.hash) {
      history.replaceState(null, "", "#/today");
    }
    renderRoute({ animate: true, scroll: true, route: next.route, query: next.query });
  });
  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented) return;
    if (document.querySelector(".stage")) return;
    const key = (event.key || "").toLowerCase();
    if ((event.metaKey || event.ctrlKey) && key === "k") {
      event.preventDefault();
      openPalette();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key === ",") {
      event.preventDefault();
      openSettings({ triggerRect: null });
      return;
    }
    if (event.key === "/" && !isTypingTarget(event.target) && !document.querySelector(".dialog.open, .sheet.open, .palette.open")) {
      event.preventDefault();
      openPalette();
    }
  });
  document.addEventListener("tempo:login", () => {
    data.refreshAll().then(() => {
      renderMasthead();
      renderRoute({ animate: false, scroll: false, force: true });
    });
  });
  document.addEventListener("tempo:logout", doLogout);
  document.addEventListener("tempo:refresh", () => {
    renderRoute({ animate: false, scroll: false, force: true });
  });
  subscribe((reason) => {
    if (reason === "summary" || reason === "user" || reason === "prefs") {
      renderMasthead();
    }
    if (reason === "prefs") {
      motion.setLevel(effectiveMotion());
    }
    if (reason === "route") {
      renderDock();
    }
  });
}

async function doLogout() {
  try {
    await api.logout();
  } catch (error) {
    /* the local session is cleared anyway */
  }
  setUser(null);
  loadLocalPrefsAgain();
  motion.setLevel(effectiveMotion());
  await data.refreshAll();
  setRoute("today");
  if (window.location.hash !== "#/today") window.location.hash = "#/today";
  toast("已退出登录，本机偏好保留", "ok");
  renderMasthead();
  renderDock();
  renderRoute({ animate: false, scroll: true, force: true });
}

function mastheadRooms() {
  const nav = el("nav", { class: "rooms", "aria-label": "主栏目" });
  for (const key of ROUTE_ORDER) {
    const route = ROUTES[key];
    if (route.staff && !isStaff()) continue;
    const btn = el("button", {
      class: "room-tab",
      type: "button",
      "aria-current": currentRoute === key ? "page" : null,
      on: { click: () => navigate("#/" + key) },
    }, route.label);
    if (key === "review" && state.reviewState && state.reviewState.due > 0) {
      btn.appendChild(el("span", { class: "tab-dot", "aria-label": "有到期复习" }));
    }
    nav.appendChild(btn);
  }
  return nav;
}

function renderMasthead() {
  const host = document.getElementById("masthead");
  if (!host) return;
  clear(host);
  const brand = el("button", { class: "brand", type: "button", "aria-label": "回到今日", on: { click: () => navigate("#/today") } },
    el("span", { class: "brand-mark", "aria-hidden": "true" },
      el("i", { class: "m-dot" }), el("i", { class: "m-bar" })),
    el("span", null,
      el("span", { class: "brand-name", text: "Tempo" }),
      el("span", { class: "brand-sub", text: "雅思打字台" })));
  const rooms = mastheadRooms();
  const tools = el("div", { class: "mast-tools" });
  const streak = state.summary && state.summary.streak ? state.summary.streak.current : 0;
  if (streak > 0) {
    tools.appendChild(el("button", {
      class: "streak-chip", type: "button", on: { click: () => navigate("#/stats") },
      "aria-label": "当前连续打卡 " + streak + " 天",
    }, el("span", { class: "flame", text: "◆" }), "连续 ", el("b", { text: String(streak) }), " 天"));
  }
  tools.appendChild(el("button", {
    class: "icon-btn icon-btn--text", type: "button", "aria-label": "打开命令面板",
    on: { click: openPalette },
  }, icon("search"), el("span", { class: "hide-sm", text: "跳转" })));
  const settingsBtn = el("button", { class: "icon-btn", type: "button", "aria-label": "设置" }, icon("sliders"));
  settingsBtn.addEventListener("click", () => {
    openSettings({ triggerRect: settingsBtn.getBoundingClientRect() });
  });
  tools.appendChild(settingsBtn);
  if (state.user) {
    const avatar = el("button", {
      class: "avatar-btn", type: "button", "aria-label": "账户与设置",
      on: { click: () => openSettings({ triggerRect: null }) },
    },
      el("span", { class: "avatar avatar--accent", text: (state.user.name || "T").slice(0, 1) }),
      el("span", { class: "who", text: state.user.name },
        el("small", { text: state.user.role === "admin" ? "管理员" : state.user.role === "teacher" ? "教师" : "学生" })));
    tools.appendChild(avatar);
  } else {
    tools.appendChild(el("button", {
      class: "btn btn--sm btn--primary", type: "button", on: { click: () => openAuth("login") },
    }, "登录"));
  }
  host.append(brand, rooms, tools);
}

function renderDock() {
  const host = document.getElementById("dock");
  if (!host) return;
  clear(host);
  for (const key of ROUTE_ORDER) {
    const route = ROUTES[key];
    if (route.staff && !isStaff()) continue;
    const btn = el("button", {
      class: "dock-item", type: "button",
      "aria-current": currentRoute === key ? "page" : null,
      "aria-label": route.title,
      on: { click: () => navigate("#/" + key) },
    }, icon(ROOM_ICONS[key]), el("span", { text: route.label }));
    if (key === "review" && state.reviewState && state.reviewState.due > 0) {
      btn.appendChild(el("span", { class: "tab-dot", "aria-label": "有到期复习" }));
    }
    host.appendChild(btn);
  }
}

function navigate(hash) {
  if (window.location.hash === hash) {
    const next = parseHash();
    renderRoute({ animate: false, scroll: true, route: next.route, query: next.query, force: true });
    return;
  }
  window.location.hash = hash;
}

function guardRoute(route) {
  if (ROUTES[route].staff && !isStaff()) return "today";
  return route;
}

async function renderRoute(options) {
  const opts = options || {};
  if (rendering) return;
  rendering = true;
  try {
    const previousRoute = currentRoute;
    const previousActive = document.activeElement;
    const hadFocus = Boolean(previousActive && previousActive !== document.body);
    let route = opts.route || currentRoute || "today";
    route = guardRoute(route);
    const query = typeof opts.query === "string" ? opts.query : currentQuery;
    currentRoute = route;
    currentQuery = query;
    setRoute(route);
    const viewInfo = ROUTES[route] || ROUTES.today;
    document.title = "Tempo · " + viewInfo.title;
    const main = document.getElementById("main");
    if (opts.scroll) window.scrollTo({ top: 0 });
    const params = new URLSearchParams(query);
    const ctx = {
      query: params,
      navigate,
      refresh: () => renderRoute({ animate: false, scroll: false, force: true }),
    };
    let view;
    try {
      view = viewInfo.render(ctx);
    } catch (error) {
      console.error(error);
      view = el("div", { class: "room" },
        el("div", { class: "error-box", text: "页面渲染失败：" + (error.message || error) }),
        el("button", { class: "btn mt-4", type: "button", text: "重试", on: { click: () => renderRoute({ animate: false, force: true }) } }));
    }
    const layer = el("div", { class: "view-layer" }, view);
    const layers = Array.from(main.querySelectorAll(".view-layer"));
    for (let i = 0; i < layers.length - 1; i += 1) layers[i].remove();
    const old = layers.length ? layers[layers.length - 1] : null;
    if (opts.animate && old && motion.on && !opts.force) {
      main.appendChild(layer);
      motion.enterStagger(view);
      motion.transitionView(old, layer, 1);
    } else {
      if (old) old.remove();
      main.appendChild(layer);
      motion.enterStagger(view);
    }
    enhanceView(view);
    renderMasthead();
    renderDock();
    focusRouteLanding(view, route !== previousRoute || hadFocus);
  } finally {
    rendering = false;
  }
}

/* Rebuilding the masthead/dock removes the node that owned focus.  Move the
   landing point to the new page heading so keyboard and screen-reader users do
   not fall back to <body>; never steal focus from an input or open overlay. */
function focusRouteLanding(view, shouldMove) {
  if (!shouldMove) return;
  if (document.querySelector(".dialog.open, .sheet.open, .palette.open, .stage")) return;
  const active = document.activeElement;
  if (active && active !== document.body && active !== document.documentElement) return;
  const heading = view.querySelector("h1, [data-route-heading]");
  const target = heading || document.getElementById("main");
  if (!target) return;
  if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
  target.focus({ preventScroll: true });
}

function enhanceView(view) {
  motion.revealText(view);
  motion.countNumbers(view);
  motion.bindMagnets(view);
  motion.bindLamps(view);
}

/* ------------------------------------------------------------ palette */
function paletteItems() {
  const items = [];
  for (const key of ROUTE_ORDER) {
    if (ROUTES[key].staff && !isStaff()) continue;
    items.push({
      label: "去" + ROUTES[key].title,
      hint: "导航",
      icon: ROOM_ICONS[key],
      run: () => navigate("#/" + key),
    });
  }
  items.push({
    label: "开始一轮 10 词词汇练习",
    hint: "练习",
    icon: "play",
    run: () => {
      if (!state.user) {
        openAuth("login");
        return;
      }
      const topics = content.topics();
      if (!topics.length) return;
      const topic = topics[Math.floor(Math.random() * topics.length)];
      openSession({ kind: "daily", topicKey: topic.key, size: 10 }).then(() => {
        renderRoute({ animate: false, force: true });
      });
    },
  });
  items.push({
    label: state.prefs.theme === "dark" ? "切换到浅色" : "切换到深色",
    hint: "外观",
    icon: state.prefs.theme === "dark" ? "sun" : "moon",
    run: () => updatePrefs({ theme: state.prefs.theme === "dark" ? "light" : "dark" }),
  });
  items.push({
    label: "打开设置",
    hint: "调校",
    icon: "sliders",
    run: () => openSettings({ triggerRect: null }),
  });
  items.push({
    label: state.prefs.motion === "lite" ? "恢复完整动效" : "切到精简动效",
    hint: "动效",
    icon: "spark",
    run: () => {
      updatePrefs({ motion: state.prefs.motion === "lite" ? "full" : "lite" });
      motion.setLevel(effectiveMotion());
    },
  });
  if (state.user) {
    items.push({ label: "退出登录", hint: "账号", icon: "logout", run: doLogout });
  } else {
    items.push({ label: "登录 / 注册", hint: "账号", icon: "lock", run: () => openAuth("login") });
  }
  return items;
}

function openPalette() {
  if (paletteState) {
    paletteState.input.focus();
    return;
  }
  lockAppInert();
  const scrim = el("div", { class: "scrim" });
  const palette = el("div", { class: "palette", role: "dialog", "aria-modal": "true", "aria-label": "命令面板" });
  const input = el("input", { class: "palette-input", placeholder: "输入命令、栏目或动作…", "aria-label": "命令搜索" });
  const list = el("div", { class: "palette-list", role: "listbox" });
  const foot = el("div", { class: "palette-foot" },
    el("span", null, el("kbd", { text: "↑↓" }), " 选择"),
    el("span", null, el("kbd", { text: "↵" }), " 执行"),
    el("span", null, el("kbd", { text: "esc" }), " 关闭"));
  palette.append(input, list, foot);
  document.getElementById("overlay-root").append(scrim, palette);
  const previous = document.activeElement;
  let items = paletteItems();
  let filtered = items;
  let selected = 0;

  function draw() {
    list.replaceChildren();
    if (!filtered.length) {
      list.appendChild(el("div", { class: "palette-empty", text: "没有匹配的命令" }));
      return;
    }
    filtered.forEach((item, index) => {
      const row = el("button", {
        class: "palette-item", type: "button", role: "option",
        "aria-selected": index === selected ? "true" : "false",
        on: { click: () => runItem(item) },
      }, icon(item.icon), el("span", { text: item.label }), el("span", { class: "kind", text: item.hint }));
      list.appendChild(row);
    });
  }
  function filter(query) {
    const q = query.trim().toLowerCase();
    filtered = items.filter((item) => (item.label + " " + item.hint).toLowerCase().includes(q));
    selected = 0;
    draw();
  }
  function move(delta) {
    if (!filtered.length) return;
    selected = (selected + delta + filtered.length) % filtered.length;
    draw();
  }
  function runItem(item) {
    close(true);
    setTimeout(() => item.run(), 10);
  }
  function close(replace) {
    if (!paletteState) return;
    paletteState = null;
    document.removeEventListener("keydown", onKey, true);
    scrim.remove();
    palette.remove();
    unlockAppInert();
    unregisterBack(replace);
    if (previous && previous.focus) previous.focus();
  }
  function onKey(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      move(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      move(-1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (filtered[selected]) runItem(filtered[selected]);
    } else if (event.key === "Tab") {
      event.preventDefault();
    }
  }
  input.addEventListener("input", () => filter(input.value));
  scrim.addEventListener("click", close);
  document.addEventListener("keydown", onKey, true);
  requestAnimationFrame(() => {
    scrim.classList.add("open");
    palette.classList.add("open");
    input.focus();
  });
  paletteState = { close, input, palette };
  const unregisterBack = pushBackLayer(close);
  draw();
}

boot().catch((error) => {
  console.error(error);
  bootError(error);
});
