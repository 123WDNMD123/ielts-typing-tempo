/* The practice stage: one full-screen, keyboard-first surface for every typing
   mode.  The engine is UI-agnostic; this module paints, pauses and persists.
   Implements the contract: timer starts on first valid key, results never get
   lost on a failed save, and focus mode enters on the first key / exits with Esc. */
import {
  el, icon, fmtWpm, fmtDuration, fmtClock, formatAccuracy, fingerFor, keyCharLabel,
  announce, clamp, beijingDateLabel,
} from "../util.js";
import { state, isLoggedIn } from "../store.js";
import motion from "../motion.js";
import { TypingEngine } from "../typing.js";
import { audio, speak, speechAvailable } from "../audio.js";
import { openSettings } from "./settings.js";
import { openShare } from "../share.js";
import { showDialog, toast, copyText, confirmAction, openAuth, pushBackLayer, lockAppInert, unlockAppInert } from "../ui.js";
import { keyboardView, fingerName } from "../parts.js";
import * as api from "../api.js";
import * as content from "../content.js";
import { reportKeyStats, reportMistakeWords, saveResult, refreshSummary, refreshKeyErrors, refreshReviewState, flushQueues } from "../data.js";

/* Native controls keep their own Enter/Space activation; the typing surface
   only takes over those keys when the event comes from anywhere else. */
function isActivatableTarget(target) {
  if (!target || typeof target.closest !== "function") return false;
  return Boolean(target.closest([
    "button", "a[href]", "summary", "select",
    "[role='button']", "[role='link']", "[role='tab']", "[role='option']",
    "[role='menuitem']", "[role='switch']", "[role='checkbox']",
  ].join(",")));
}

function buildModel(config) {
  const kind = config.kind;
  if (kind === "daily") {
    const topic = content.topicByKey(config.topicKey);
    const tokens = content.topicPool(config.topicKey, config.size || 10);
    return {
      kind,
      title: "词汇练习",
      label: (topic ? topic.label : "词汇") + " · " + tokens.length + " 词",
      material: topic ? topic.key : "daily",
      mode: "daily",
      engine: { mode: "words", tokens, cards: true },
      meta: { topic: config.topicKey, topicLabel: topic ? topic.label : "", size: tokens.length },
      instruction: "逐词输入，完成一个词后出现释义卡。Space / Enter 继续。",
      canSkip: true,
      autoSpeak: true,
    };
  }
  if (kind === "sentence") {
    const expression = config.expression || content.dailySentence(0);
    return {
      kind,
      title: "每日一句",
      label: "每日一句 · " + (expression.topic || "表达"),
      material: expression.en,
      mode: "sentence",
      engine: { mode: "text", text: expression.en },
      meta: { expressionId: expression.id, category: expression.cat },
      instruction: "输入整句。第一个按键开始计时，标点可自动跳过。",
      canSkip: false,
      expression,
    };
  }
  if (kind === "speed") {
    const article = config.article || content.findArticle(config.source === "random" ? "all" : config.source);
    return {
      kind,
      title: "速度测试",
      label: fmtClock(config.duration) + " · " + (article.kind === "reading" ? "阅读文章" : "听力原文"),
      material: article.title,
      mode: "speed",
      engine: { mode: "text", text: article.text, durationSec: config.duration },
      meta: { articleId: article.id, kind: article.kind, duration: config.duration, source: config.source || "random" },
      instruction: "按下第一个有效按键才开始计时，时间到自动结算。",
      canSkip: false,
      article,
    };
  }
  if (kind === "course") {
    const batch = config.batch;
    if (batch.level === "advanced") {
      return {
        kind,
        title: "分级课程 · 高级篇章",
        label: "高级篇章 · " + batch.title,
        material: batch.article.kind === "reading" ? "阅读原文" : "听力原文",
        mode: "course",
        engine: { mode: "text", text: batch.article.text },
        meta: { batchId: batch.id, level: batch.level, articleId: batch.article.id },
        instruction: "按原文顺序输入，标点自动跳过。完成后计入课程记录。",
        canSkip: false,
      };
    }
    const tokens = batch.items.map((item) => ({ w: item.w, p: item.p, d: item.d }));
    return {
      kind,
      title: "分级课程 · " + (batch.level === "basic" ? "初级单字" : "中级词组"),
      label: batch.title,
      material: batch.meta,
      mode: "course",
      engine: { mode: "words", tokens, cards: false },
      meta: { batchId: batch.id, level: batch.level, count: tokens.length },
      instruction: batch.level === "basic" ? "逐词输入，空格或 Enter 进入下一个。" : "逐个词组输入，空格或 Enter 进入下一个。",
      canSkip: true,
    };
  }
  if (kind === "corpus") {
    const expression = config.expression;
    return {
      kind,
      title: "雅思语料 · 一键开练",
      label: (expression.catLabel || "语料") + " · " + (expression.topic || "表达"),
      material: expression.en,
      mode: "corpus",
      engine: { mode: "text", text: expression.en },
      meta: { expressionId: expression.id, category: expression.cat },
      instruction: "输入整条表达；完成后会记入成绩与语料练习状态。",
      canSkip: false,
      expression,
    };
  }
  throw new Error("unknown session kind: " + kind);
}

export function openSession(config, opts) {
  return new Promise((resolve) => {
    const sessionOpts = opts || {};
    const returnScrollY = window.scrollY;
    const model = buildModel(config);
    const engine = new TypingEngine({
      mode: model.engine.mode,
      tokens: model.engine.tokens,
      text: model.engine.text,
      cards: Boolean(model.engine.cards),
      durationSec: model.engine.durationSec,
      label: model.label,
      ignoreCase: state.prefs.ignoreCase,
      skipPunct: state.prefs.skipPunct,
      onUpdate: () => refreshHud(),
      onWord: (token) => onWordDone(token),
      onKey: (ok) => {
        if (ok) audio.key();
        else audio.error();
      },
      onCharState: (info) => { pendingInk = info; },
      onFinish: (stats) => handleFinish(stats),
    });

    let closed = false;
    let focusActive = false;
    let pausedByModal = false;
    let pausedByHidden = false;
    let manualPaused = false;
    let pausedByBlur = false;
    let resultState = null;
    let savedRecord = null;
    let saveState = "idle";
    let samples = [];
    let sampleTimer = 0;
    let hudTimer = 0;
    let errorTimer = 0;
    let mode = model.kind;
    let lastTextPos = 0;
    let activeSpan = null;
    let finishedStats = null;
    let ignoreInputUntil = 0;
    let composing = false;
    let blockedNoticeAt = 0;
    const resultCleanups = [];
    /* v1.3 ink feedback + rhythm line state */
    let pendingInk = null;
    let inkTimes = [];
    let keyTimes = [];
    let rhythmLine = null;

    const stage = el("section", { class: "stage", role: "dialog", "aria-modal": "true", "aria-label": model.title });
    const progress = el("i", { style: { transform: "scaleX(0)" } });
    const progressWrap = el("div", { class: "review-progress", style: { maxWidth: "180px" } }, progress);
    const hudWpm = el("b", { text: "0" });
    const hudAcc = el("b", { text: "100%" });
    const hudTime = el("b", { text: model.engine.durationSec ? fmtClock(model.engine.durationSec) : "0:00" });
    const soundIcon = el("span");
    const soundBtn = el("button", { class: "icon-btn", type: "button", "aria-label": "按键音开关" }, soundIcon);
    const focusBtn = el("button", { class: "icon-btn", type: "button", "aria-label": "切换专注模式" }, icon("target"));
    /* v1.2 B1: explicit keyboard dismiss for touch devices; shown only while
       html[data-keyboard="open"] (see app.css .kb-close). */
    const kbCloseBtn = el("button", { class: "icon-btn kb-close", type: "button", "aria-label": "收起键盘", "data-kb-close": "" }, icon("chevronDown"));
    const settingsBtn = el("button", { class: "icon-btn", type: "button", "aria-label": "打开设置" }, icon("sliders"));
    const closeBtn = el("button", { class: "icon-btn", type: "button", "aria-label": "结束练习并返回" }, icon("chevronLeft"));

    const head = el("header", { class: "stage-head stage-chrome" },
      closeBtn,
      el("div", null,
        el("div", { class: "mode-name", text: model.title }),
        el("div", { style: { fontSize: "11.5px", color: "var(--muted)", marginTop: "-2px" }, text: model.label })),
      el("div", { class: "spacer" }),
      progressWrap,
      el("div", { class: "stage-hud" },
        el("div", { class: "hud-cell hud-cell--accent" }, hudWpm, el("span", { text: "WPM" })),
        el("div", { class: "hud-cell" }, hudAcc, el("span", { text: "准确率" })),
        el("div", { class: "hud-cell" }, hudTime, el("span", { text: model.engine.durationSec ? "剩余" : "用时" }))),
      el("div", { class: "stage-tools" }, kbCloseBtn, soundBtn, timeButton(model), focusBtn, settingsBtn)
    );

    const kicker = el("div", { class: "stage-kicker stage-chrome" },
      el("span", { text: model.meta.topicLabel || model.meta.category || model.title }),
      el("span", { class: "rule" }),
      el("b", { text: model.instruction }));
    const wordView = el("div", { class: "type-view type-view--words" });
    const textView = el("div", { class: "type-text" });
    const typeView = el("div", { class: "type-view" });
    const cardHost = el("div");
    const curveCanvas = el("canvas");
    const curve = el("div", { class: "live-curve" },
      el("div", { class: "curve-label", text: "实时 WPM" }), curveCanvas);
    const pauseVeil = el("div", { class: "pause-veil" },
      el("div", null,
        el("b", { text: "已暂停" }),
        el("p", { text: "计时已停止，继续后顺延。" }),
        el("button", { class: "btn btn--primary btn--sm mt-3", type: "button", text: "继续输入" })));
    const input = el("textarea", {
      class: "type-input",
      "aria-label": "打字输入区",
      lang: "en",
      autocomplete: "off",
      autocapitalize: "off",
      autocorrect: "off",
      spellcheck: "false",
      "data-gramm": "false",
      enterkeyhint: "done",
      inputmode: "text",
      rows: "1",
    });
    const typeArea = el("div", { class: "type-area" }, pauseVeil, input, typeView);
    const panel = el("div", { class: "stage-panel" });
    const hintText = el("span", { class: "hint" });
    const nextKey = el("span", { class: "key-hint" });
    const skipBtn = el("button", { class: "btn btn--quiet btn--sm", type: "button" }, icon("chevronRight"), "跳过");
    const kbdBtn = el("button", { class: "btn btn--ghost btn--sm", type: "button" }, icon("keyboard"), "键位");
    const foot = el("div", { class: "session-foot stage-foot" },
      hintText, el("span", { class: "spacer" }), nextKey, kbdBtn, skipBtn);
    const exitFocus = el("button", { class: "btn btn--sm stage-focus-exit", type: "button" }, icon("x"), "退出专注 · Esc");
    typeArea.appendChild(pauseVeil);
    rhythmLine = el("div", { class: "rhythm-line", "aria-hidden": "true" });
    panel.append(kicker, typeArea, rhythmLine, cardHost, curve);
    const body = el("main", { class: "stage-body" }, panel, foot);
    stage.append(head, body, exitFocus);
    document.body.appendChild(stage);
    document.body.style.overflow = "hidden";
    const appRoot = document.getElementById("app");
    lockAppInert();
    if (appRoot) appRoot.setAttribute("aria-hidden", "true");
    /* v1.2 D: Android back exits the stage through the same guarded path as
       the close button (mid-practice asks for confirmation). */
    const unregisterBack = pushBackLayer(requestClose);

    /* v1.3 shared-element entrance: the typing surface grows from the source
       card rect (passed by the library row); kicker / HUD / foot fade in
       staggered (0 / 80 / 140ms) once the shell lands.  Off level skips it. */
    if (sessionOpts.fromRect && motion.on) {
      const chrome = [kicker, head, foot];
      chrome.forEach((n) => { n.style.opacity = "0"; });
      requestAnimationFrame(() => {
        if (closed) return;
        motion.morph(sessionOpts.fromRect, typeArea, {
          duration: 420,
          onLand: () => {
            chrome.forEach((n, i) => {
              const delay = [0, 80, 140][i] || 0;
              const a = n.animate([{ opacity: 0 }, { opacity: 1 }],
                { duration: motion.ms(160), delay: motion.ms(delay), easing: motion.easeOut, fill: "both" });
              a.finished.catch(() => {}).then(() => {
                n.style.removeProperty("opacity");
                try { a.cancel(); } catch (err) { /* settled */ }
              });
            });
          },
        });
      });
    }

    /* v1.3 rhythm breathing line runs on the single motion rAF ticker. */
    if (motion.on) startRhythm();

    if (model.engine.mode === "words") {
      typeView.appendChild(wordView);
    } else {
      typeView.appendChild(textView);
      buildText();
    }
    renderWord();
    updateSoundIcon();
    buildFoot();
    refreshHud();
    focusInput();
    /* v1.2 D2: one-time English-keyboard guidance on touch devices.  The
       single-character policy stays; whole-word IME commits are rejected with
       visible feedback (warnBlockedInput). */
    if (window.matchMedia("(pointer: coarse)").matches) {
      try {
        if (!localStorage.getItem("tempo.kbGuide.v1")) {
          localStorage.setItem("tempo.kbGuide.v1", "1");
          toast("练习文本为英文：建议使用英文键盘逐字输入", null, { duration: 6000 });
        }
      } catch (err) { /* private mode: skip the one-time flag */ }
    }
    audio.configure(state.prefs);

    document.addEventListener("keydown", onDocKeydown, true);
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("tempo:modal-open", onModalOpen);
    document.addEventListener("tempo:modal-close", onModalClose);
    window.addEventListener("beforeunload", onBeforeUnload);
    stage.addEventListener("input", onInput);
    stage.addEventListener("compositionstart", onCompositionStart);
    stage.addEventListener("compositionend", onCompositionEnd);
    /* The textarea is only a keyboard capture surface: text may arrive one
       character at a time.  Paste / drag / autofill would otherwise be fed to
       the engine as if it were typing. */
    for (const type of ["paste", "drop"]) {
      input.addEventListener(type, blockTextInsertion);
      stage.addEventListener(type, blockTextInsertion);
    }
    stage.addEventListener("dragover", (event) => { event.preventDefault(); });
    input.addEventListener("beforeinput", onBeforeInput);
    /* v1.2 B1: no more 30ms focus steal-back.  When focus leaves the stage
       entirely (OS keyboard dismissed by tapping away, browser chrome, another
       app), the clock and sampling pause; tapping the input or the pause veil's
       continue button resumes.  A short grace window avoids pausing for taps on
       in-stage controls (word-card continue, toolbar), which refocus the input
       themselves.  The keyboard-dismiss button pauses explicitly. */
    let blurTimer = 0;
    input.addEventListener("blur", () => {
      if (closed || resultState) return;
      clearTimeout(blurTimer);
      blurTimer = setTimeout(() => {
        if (closed || resultState || document.activeElement === input) return;
        const active = document.activeElement;
        if (active && active !== document.body && stage.contains(active)) return;
        pausedByBlur = true;
        syncPause();
      }, 120);
    });
    input.addEventListener("focus", () => {
      clearTimeout(blurTimer);
      if (pausedByBlur) {
        pausedByBlur = false;
        syncPause();
      }
    });
    /* v1.2 B: keyboard open/close changes the visual viewport; keep the
       current character inside the yielding stage (one-time scroll on state
       change, not per-keystroke reflow). */
    const onViewportResize = () => {
      if (closed || resultState) return;
      const target = model.engine.mode === "words" ? wordView.querySelector(".focus-word") : activeSpan;
      if (target && target.scrollIntoView) target.scrollIntoView({ block: "nearest" });
    };
    window.addEventListener("resize", onViewportResize);
    if (window.visualViewport) window.visualViewport.addEventListener("resize", onViewportResize);
    typeArea.addEventListener("click", () => focusInput());
    pauseVeil.querySelector("button").addEventListener("click", () => {
      manualPaused = false;
      syncPause();
      focusInput();
    });
    closeBtn.addEventListener("click", requestClose);
    settingsBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      openSettings({ triggerRect: settingsBtn.getBoundingClientRect() });
    });
    focusBtn.addEventListener("click", toggleFocus);
    exitFocus.addEventListener("click", () => setFocus(false));
    skipBtn.addEventListener("click", doSkip);
    kbdBtn.addEventListener("click", showKeyboardHelp);
    kbCloseBtn.addEventListener("click", () => {
      pausedByBlur = true;
      syncPause();
      input.blur();
      /* Explicit dismiss: mark closed immediately.  The OS restores the
         viewport asynchronously (and emulated resizes-content may not restore
         it at all); the next real resize/focus recomputes the state. */
      document.documentElement.dataset.keyboard = "closed";
      document.documentElement.style.setProperty("--kb", "0px");
    });
    soundBtn.addEventListener("click", () => {
      import("../store.js").then(({ updatePrefs }) => {
        updatePrefs({ sound: !state.prefs.sound });
        audio.configure(state.prefs);
        updateSoundIcon();
        if (state.prefs.sound) audio.key();
        focusInput();
      });
    });
    function drawCurve() {
      const dpr = window.devicePixelRatio || 1;
      const width = curveCanvas.clientWidth || 600;
      const height = curveCanvas.clientHeight || 64;
      if (curveCanvas.width !== Math.round(width * dpr) || curveCanvas.height !== Math.round(height * dpr)) {
        curveCanvas.width = Math.round(width * dpr);
        curveCanvas.height = Math.round(height * dpr);
      }
      const ctx = curveCanvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue("--line").trim() || "#ded4c1";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, height - 0.5);
      ctx.lineTo(width, height - 0.5);
      ctx.stroke();
      if (samples.length < 2) return;
      const span = Math.max(1, samples[samples.length - 1].t);
      const max = Math.max(40, ...samples.map((sample) => sample.wpm));
      ctx.beginPath();
      samples.forEach((sample, i) => {
        const x = (sample.t / span) * (width - 2) + 1;
        const y = height - 4 - (sample.wpm / max) * (height - 12);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#bf4a2b";
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.6;
      ctx.lineJoin = "round";
      ctx.stroke();
      ctx.lineTo(width - 1, height - 2);
      ctx.lineTo(1, height - 2);
      ctx.closePath();
      ctx.fillStyle = accent + "22";
      ctx.fill();
    }

    motion.startLoop("session", loop);
    function loop() {
      if (closed || resultState) return;
      if (engine.state === "running") engine.tick();
      if (engine.finished) return;
      const now = Date.now();
      if (now - hudTimer > 120) {
        hudTimer = now;
        refreshHud();
      }
      if (now - sampleTimer > 500) {
        sampleTimer = now;
        if (engine.state === "running") {
          samples.push({ t: engine.elapsedMs / 1000, wpm: engine.wpm });
          if (samples.length > 240) samples.shift();
          drawCurve();
        }
      }
    }

    /* ------------------------------------------------------------ rendering */
    function buildFoot() {
      hintText.textContent = model.kind === "speed"
        ? "第一个按键开始计时 · 时间到自动结算"
        : model.engine.mode === "words"
          ? "Space / Enter 继续 · 退格修正不计错"
          : "标点自动跳过 · 退格修正不计错";
      skipBtn.style.display = model.canSkip ? "" : "none";
      nextKey.style.display = state.prefs.keyboardHint ? "" : "none";
    }

    function timeButton(modelRef) {
      const btn = el("button", { class: "icon-btn label-btn", type: "button", "aria-label": "暂停计时" }, icon("pause"));
      btn.addEventListener("click", () => {
        if (engine.finished) return;
        manualPaused = !manualPaused;
        syncPause();
        if (!manualPaused) focusInput();
      });
      return btn;
    }

    function updateSoundIcon() {
      const name = state.prefs.sound ? "volume" : "volumeOff";
      soundIcon.replaceChildren(icon(name));
      soundBtn.setAttribute("aria-pressed", state.prefs.sound ? "true" : "false");
    }

    function refreshHud() {
      if (closed) return;
      const snap = engine.snapshot();
      if (model.engine.mode === "words" && !resultState) {
        hintText.textContent = "第 " + Math.min(snap.index + 1, snap.total) + " / " + snap.total + " 词 · Space / Enter 继续 · 退格修正不计错";
      }
      hudWpm.textContent = fmtWpm(snap.wpm);
      hudAcc.textContent = formatAccuracy(snap.accuracy);
      hudTime.textContent = model.engine.durationSec
        ? fmtClock(snap.remaining)
        : fmtDuration(snap.elapsed);
      progress.style.transform = "scaleX(" + clamp(snap.progress, 0, 1).toFixed(4) + ")";
      if (model.engine.durationSec && snap.state === "running") {
        hudTime.classList.toggle("is-low", snap.remaining <= 10);
      }
      const ch = engine.targetChar;
      if (state.prefs.keyboardHint && !resultState && ch) {
        const finger = fingerFor(ch);
        nextKey.replaceChildren(
          el("span", { text: "下一键" }),
          el("kbd", { text: ch === " " ? "Space" : keyCharLabel(ch) }),
          el("span", { text: finger ? finger.name : "" }));
      } else {
        nextKey.replaceChildren();
      }
    }

    function renderWord() {
      if (model.engine.mode !== "words") return;
      const word = engine.currentWord;
      const pos = engine.pos;
      const focusWord = el("div", { class: "focus-word", "aria-label": "当前单词 " + word });
      for (let i = 0; i < word.length; i += 1) {
        let cls = "char";
        if (i < pos) cls += " done";
        else if (i === pos) cls += " active";
        focusWord.appendChild(el("span", { class: cls, text: word[i] }));
      }
      if (!word) focusWord.textContent = "完成";
      const stream = el("div", { class: "word-stream" });
      const ahead = engine.tokens.slice(engine.wordIndex + 1, engine.wordIndex + 9);
      ahead.forEach((token) => {
        const w = typeof token === "string" ? token : token.w;
        stream.appendChild(el("span", { text: w }));
      });
      wordView.replaceChildren(focusWord, stream);
      if (!engine.awaitingAdvance) cardHost.replaceChildren();
    }

    function buildText() {
      textView.textContent = "";
      activeSpan = null;
      for (let i = 0; i < engine.text.length; i += 1) {
        const ch = engine.text[i];
        const span = el("span", { text: ch === " " ? "\u00a0" : ch });
        if (i >= engine.pos) span.className = "pending";
        textView.appendChild(span);
      }
      updateText(0);
    }

    function updateText(prevPos) {
      if (!textView.childNodes.length) return;
      const start = Math.max(0, Math.min(prevPos, engine.pos));
      const end = Math.max(prevPos, engine.pos);
      for (let i = start; i < end && i < textView.childNodes.length; i += 1) {
        const span = textView.childNodes[i];
        span.className = engine.textStatus[i] ? (engine.textAuto[i] ? "auto" : "done") : "pending";
      }
      if (activeSpan) activeSpan.classList.remove("active");
      if (engine.pos < textView.childNodes.length) {
        activeSpan = textView.childNodes[engine.pos];
        activeSpan.classList.add("active");
      }
      lastTextPos = engine.pos;
      if (engine.pos > 0 && (engine.pos % 80 === 0 || engine.text[engine.pos - 1] === " ")) {
        if (activeSpan && activeSpan.scrollIntoView) {
          activeSpan.scrollIntoView({ block: "nearest" });
        }
      }
    }

    function flashError() {
      const ch = engine.targetChar;
      if (!ch) return;
      const target = model.engine.mode === "words" ? wordView.querySelector(".char.active") : activeSpan;
      if (!target) return;
      target.classList.add("err");
      clearTimeout(errorTimer);
      errorTimer = setTimeout(() => target.classList.remove("err"), 220);
      /* v1.3 error micro-shake: <=3 frames of horizontal translateX(+-2px),
         synced with audio.error(); off level keeps the colour only. */
      if (motion.on) {
        const shake = target.animate(
          [{ transform: "translateX(0)" }, { transform: "translateX(-2px)" }, { transform: "translateX(2px)" }, { transform: "translateX(0)" }],
          { duration: 80, easing: "ease-in-out" }
        );
        shake.finished.catch(() => {}).then(() => { try { shake.cancel(); } catch (err) { /* settled */ } });
      }
    }

    /* v1.3 ink drop: settle the single character just typed (CSS .is-inked,
       70ms scale 0.96 -> 1 + opacity).  Throttled to 12/s; over the limit the
       character simply stays at its painted terminal state.  At most one
       .is-inked exists at any instant. */
    function applyInk(info) {
      if (!info || !info.ok || !motion.on) return;
      const now = performance.now();
      inkTimes = inkTimes.filter((t) => now - t < 1000);
      if (inkTimes.length >= 12) return;
      inkTimes.push(now);
      let span = null;
      if (model.engine.mode === "words") {
        const fw = wordView.querySelector(".focus-word");
        span = fw ? fw.children[info.index] : null;
      } else {
        span = textView.childNodes[info.index];
      }
      if (!span || !span.classList) return;
      const prev = stage.querySelector(".is-inked");
      if (prev && prev !== span) prev.classList.remove("is-inked");
      span.classList.add("is-inked");
      span.addEventListener("animationend", () => span.classList.remove("is-inked"), { once: true });
    }

    /* v1.3 rhythm breathing line: opacity from the stability (variance) of the
       last 8 key intervals, scaleX breathing at the user's real average interval.
       Runs on motion's single rAF; fades out when not running; hidden page stops
       the ticker automatically. */
    function startRhythm() {
      motion.startLoop("rhythm", () => {
        if (closed || resultState || !rhythmLine) return;
        if (engine.state !== "running" || keyTimes.length < 2) {
          rhythmLine.style.opacity = "0";
          rhythmLine.style.transform = "scaleX(0)";
          return;
        }
        const intervals = [];
        for (let i = 1; i < keyTimes.length; i += 1) intervals.push(keyTimes[i] - keyTimes[i - 1]);
        const avg = intervals.reduce((a, b) => a + b, 0) / intervals.length;
        const variance = intervals.reduce((a, b) => a + (b - avg) * (b - avg), 0) / intervals.length;
        const cv = avg > 0 ? Math.sqrt(variance) / avg : 1;
        const opacity = Math.max(0.15, Math.min(0.45, 0.45 - cv * 0.3));
        const phase = avg > 0 ? ((performance.now() - keyTimes[keyTimes.length - 1]) % avg) / avg : 0;
        const scale = 0.5 - 0.5 * Math.cos(phase * 2 * Math.PI);
        rhythmLine.style.opacity = opacity.toFixed(3);
        rhythmLine.style.transform = "scaleX(" + scale.toFixed(3) + ")";
      });
    }

    function stopRhythm() {
      motion.stopLoop("rhythm");
      if (rhythmLine) {
        rhythmLine.style.opacity = "0";
        rhythmLine.style.transform = "scaleX(0)";
      }
    }

    /* ------------------------------------------------------------ typing */
    function onDocKeydown(event) {
      if (closed || resultState) return;
      if (event.isComposing) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (document.querySelector(".dialog.open, .sheet.open, .palette.open")) return;
      const target = event.target;
      if (target && target !== input && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      const key = event.key;
      if (key === "Escape") {
        event.preventDefault();
        if (focusActive) setFocus(false);
        else if (engine.state === "paused") syncPause();
        else requestClose();
        return;
      }
      if (key === "Tab") return;
      /* Buttons and links own Enter/Space: do not swallow their native click.
         The typing engine still handles letter keys regardless of focus, but
         Enter/Space activation must stay available for keyboard users. */
      if (isActivatableTarget(target) && (key === "Enter" || key === " ")) return;
      if (key === "Backspace") {
        event.preventDefault();
        const before = engine.pos;
        const res = engine.backspace();
        if (res === "back") {
          audio.backspace();
          if (model.engine.mode === "text") updateText(before);
          else renderWord();
          refreshHud();
        }
        ensureRunning();
        return;
      }
      if (key === "Enter") {
        event.preventDefault();
        if (engine.awaitingAdvance) {
          engine.advance();
          afterAdvance();
        }
        return;
      }
      if (key.length === 1) {
        event.preventDefault();
        if (engine.state === "paused") return;
        processChar(key);
        input.value = "";
        ignoreInputUntil = Date.now() + 60;
      }
    }

    function processChar(ch) {
      const wasRunning = engine.state === "running";
      const beforePos = engine.pos;
      const res = engine.press(ch);
      if (res === "ignored") return;
      ensureRunning();
      if (!wasRunning && !focusActive) {
        if (state.prefs.halfFocus) setFocus(true, true);
      }
      if (res === "error") flashError();
      if (res === "word") {
        renderWord();
      } else if (res === "advance" || res === "skip") {
        afterAdvance();
      } else if (res === "done") {
        return;
      } else if (model.engine.mode === "text") {
        updateText(beforePos);
      } else if (res === "correct") {
        renderWord();
      }
      applyInk(pendingInk);
      pendingInk = null;
      keyTimes.push(performance.now());
      if (keyTimes.length > 8) keyTimes.shift();
      refreshHud();
      if (engine.finished) handleFinishInternal();
    }

    function afterAdvance() {
      cardHost.replaceChildren();
      if (engine.finished) {
        handleFinishInternal();
        return;
      }
      if (model.engine.mode === "words") {
        renderWord();
      } else {
        updateText(engine.pos + 1);
      }
      refreshHud();
      focusInput();
    }

    function ensureRunning() {
      if (engine.state === "paused" && !manualPaused && !pausedByModal && !pausedByHidden) {
        engine.resume();
      }
    }

    function doSkip() {
      if (!model.canSkip || engine.finished) return;
      const res = engine.skip();
      if (res !== "ignored") {
        afterAdvance();
        refreshHud();
        if (res === "done") handleFinishInternal();
      }
      focusInput();
    }

    function showCard() {
      const token = engine.currentToken;
      if (!token) return;
      const word = typeof token === "string" ? { w: token, p: "", d: "" } : token;
      if (state.prefs.autoSpeak && model.autoSpeak && speechAvailable()) speak(word.w);
      const speakBtn = el("button", { class: "icon-btn", type: "button", "aria-label": "朗读 " + word.w }, icon("volume"));
      speakBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        if (!speak(word.w)) toast("当前浏览器不支持英语语音", "err");
        focusInput();
      });
      const favBtn = el("button", { class: "icon-btn", type: "button", "aria-label": "收藏 " + word.w }, icon("star"));
      favBtn.addEventListener("click", async (event) => {
        event.stopPropagation();
        if (!isLoggedIn()) {
          toast("登录后可收藏到生词本", "err");
          return;
        }
        try {
          await api.addFavorite(word.w, "manual");
          favBtn.classList.add("is-on");
          favBtn.replaceChildren(icon("check"));
          toast("已收进生词本", "ok");
          focusInput();
        } catch (err) {
          toast(err.message, "err");
        }
      });
      const cont = el("button", { class: "btn btn--sm btn--primary", type: "button", text: "继续" }, icon("arrowRight"));
      cont.addEventListener("click", (event) => {
        event.stopPropagation();
        engine.advance();
        afterAdvance();
      });
      const card = el("div", { class: "word-card", role: "status" },
        el("div", { class: "wc-main" },
          el("div", { class: "wc-word", text: word.w }),
          el("div", { class: "wc-ipa", text: word.p || "" }),
          el("div", { class: "wc-def", text: word.d || "释义暂缺" })),
        el("div", { class: "wc-actions" }, speakBtn, favBtn, cont));
      cardHost.replaceChildren(card);
      refreshHud();
    }

    function onWordDone() {
      if (model.engine.mode === "words" && engine.awaitingAdvance) showCard();
    }

    function onInput(event) {
      if (closed || resultState) return;
      if (composing || (event && event.isComposing)) return;
      if (Date.now() < ignoreInputUntil) {
        input.value = "";
        return;
      }
      const data = event && typeof event.data === "string" ? event.data : null;
      if (data && Array.from(data).length > 1) {
        input.value = "";
        warnBlockedInput();
        return;
      }
      processInputValue({ deletion: data === null });
    }

    function onCompositionStart() {
      composing = true;
    }

    function onCompositionEnd(event) {
      composing = false;
      const committed = (event && typeof event.data === "string" && event.data)
        || input.value
        || "";
      input.value = "";
      /* Some IMEs fire the final input event after compositionend; absorb it
         so the commit is not processed twice or mistaken for a deletion. */
      ignoreInputUntil = Date.now() + 100;
      if (committed) acceptValue(committed);
    }

    function onBeforeInput(event) {
      if (composing || event.isComposing) return;
      const type = event.inputType || "";
      if (type === "insertFromPaste" || type === "insertFromDrop" || type === "insertReplacementText") {
        event.preventDefault();
        input.value = "";
        warnBlockedInput();
      }
    }

    function blockTextInsertion(event) {
      if (event.defaultPrevented) return;
      event.preventDefault();
      input.value = "";
      warnBlockedInput();
    }

    function warnBlockedInput() {
      const now = Date.now();
      if (now - blockedNoticeAt < 1500) return;
      blockedNoticeAt = now;
      announce("只能逐字输入：粘贴、拖放与自动填充的内容已被忽略");
      /* v1.2 D2: visible feedback, not screen-reader-only — mobile whole-word
         commits / autocorrect replacements must be obviously rejected. */
      toast("移动端请逐字输入，或关闭键盘自动纠错", null, { duration: 2600 });
    }

    function acceptValue(value) {
      const chars = Array.from(value);
      if (chars.length !== 1) {
        warnBlockedInput();
        return;
      }
      const ch = chars[0];
      if (ch === "\n" || ch === "\r") return;
      processChar(ch);
    }

    function processInputValue(options) {
      const opts = options || {};
      const value = input.value;
      input.value = "";
      if (value) {
        acceptValue(value);
        return;
      }
      if (!opts.deletion) return;
      const before = engine.pos;
      const res = engine.backspace();
      if (res === "back") {
        audio.backspace();
        if (model.engine.mode === "text") updateText(before);
        else renderWord();
        refreshHud();
      }
    }

    /* ------------------------------------------------------------ pause */
    function anyPause() {
      return manualPaused || pausedByModal || pausedByHidden || pausedByBlur;
    }

    function syncPause() {
      if (engine.finished) return;
      if (anyPause()) {
        if (engine.state === "running") engine.pause();
        typeArea.classList.add("is-paused");
        pauseVeil.querySelector("p").textContent = manualPaused
          ? "计时已停止，继续后顺延。"
          : pausedByHidden ? "页面离开时自动暂停，回来后继续。"
          : pausedByBlur ? "输入区失焦已暂停，点击输入区或「继续输入」恢复。"
          : "设置面板关闭后自动继续。";
      } else {
        typeArea.classList.remove("is-paused");
        if (engine.started && engine.state === "paused") engine.resume();
        focusInput();
      }
    }

    function onVisibility() {
      if (document.hidden) {
        pausedByHidden = true;
      } else if (pausedByHidden) {
        pausedByHidden = false;
        setTimeout(() => {
          if (!closed) {
            syncPause();
            focusInput();
          }
        }, 40);
        return;
      }
      syncPause();
    }

    function onModalOpen() {
      pausedByModal = true;
      syncPause();
    }

    function onModalClose() {
      pausedByModal = false;
      syncPause();
    }

    /* ------------------------------------------------------------ focus */
    function toggleFocus() {
      setFocus(!focusActive);
    }

    function setFocus(active, byFirstKey) {
      if (active === focusActive) return;
      focusActive = active;
      setChromeInert(active);
      if (active) {
        motion.focusIn(stage);
        if (byFirstKey) announce("已进入专注模式，按 Esc 退出");
        focusInput();
      } else {
        motion.focusOut(stage);
        announce("已退出专注模式");
        focusInput();
      }
    }

    /* Focus mode fades the chrome out; inert takes those controls out of the
       Tab order so keyboard users cannot land on an invisible button. */
    function setChromeInert(hidden) {
      for (const node of [head, foot]) {
        if (hidden) node.setAttribute("inert", "");
        else node.removeAttribute("inert");
      }
    }

    /* ------------------------------------------------------------ finish */
    function handleFinishInternal() {
      if (finishedStats) return;
      const stats = {
        wpm: Math.round(engine.wpm * 10) / 10,
        accuracy: Math.round(engine.accuracy * 10) / 10,
        correct: engine.correct,
        errors: engine.errors,
        skipped: engine.skipped,
        secs: Math.max(1, Math.round(engine.elapsedMs / 1000)),
        keyStats: engine.getKeyStats(),
        mistakeWords: Array.from(engine.mistakeWords),
      };
      handleFinish(stats);
    }

    function handleFinish(stats) {
      if (finishedStats) return;
      finishedStats = stats;
      motion.stopLoop("session");
      stopRhythm();
      document.removeEventListener("keydown", onDocKeydown, true);
      if (focusActive) setFocus(false);
      setFocusButtonState(true);
      audio.complete();
      announce("本轮完成，WPM " + fmtWpm(stats.wpm) + "，准确率 " + formatAccuracy(stats.accuracy));
      if (model.kind === "daily") reportMistakeWords(stats.mistakeWords);
      reportKeyStats(stats.keyStats);
      flushQueues().then(() => refreshReviewState()).catch(() => {});
      resultState = { stats, saved: null };
      renderResult(stats);
      persist(stats);
    }

    function persist(stats) {
      if (!isLoggedIn()) {
        saveState = "guest";
        updateSaveStatus("登录后才会保存成绩。", false);
        return;
      }
      saveState = "saving";
      updateSaveStatus("正在保存成绩…", false);
      const payload = {
        mode: model.mode,
        label: model.label,
        material: model.material,
        wpm: stats.wpm,
        acc: stats.accuracy,
        chars: stats.correct,
        errs: stats.errors,
        skipped: stats.skipped,
        secs: stats.secs,
        meta: {
          kind: model.kind,
          ...model.meta,
          autoSkipped: engine.autoSkipped,
          accuracy: stats.accuracy,
        },
      };
      saveResult(payload).then((res) => {
        savedRecord = res;
        saveState = "saved";
        resultState.saved = res;
        updateSaveStatus(res.isBest ? "已保存 · 刷新个人最佳" : "已保存到我的成绩", true, res);
      }).catch((err) => {
        saveState = "failed";
        updateSaveStatus("成绩保存失败：" + err.message + "。本次结果仍保留在本页，可重试。", false);
        refreshSummary().catch(() => {});
      });
    }

    function updateSaveStatus(text, ok, res) {
      if (!resultState) return;
      const node = stage.querySelector("[data-save-status]");
      if (node) {
        node.textContent = text;
        node.className = ok ? "result-note" : "error-box";
      }
      if (res && res.isBest) {
        const wpmEl = stage.querySelector(".result-wpm");
        if (wpmEl) wpmEl.classList.add("record-flash");
        const badge = stage.querySelector("[data-best-badge]");
        if (badge) {
          badge.style.display = "";
          /* v1.3 stamp ceremony (best only): scale 1.25 -> 1 + a brief 220ms
             box-shadow bloom.  Non-best results keep the plain entrance. */
          if (motion.on) {
            const stamp = badge.animate(
              [{ transform: "scale(1.25)", boxShadow: "0 0 0 0 rgba(191, 74, 43, 0.35)" },
               { transform: "scale(1)", boxShadow: "0 0 0 8px rgba(191, 74, 43, 0)" }],
              { duration: 220, easing: motion.easeOut, fill: "both" }
            );
            stamp.finished.catch(() => {}).then(() => {
              badge.style.removeProperty("transform");
              badge.style.removeProperty("box-shadow");
              try { stamp.cancel(); } catch (err) { /* settled */ }
            });
          }
        }
      }
    }

    function renderResult(stats) {
      typeArea.style.display = "none";
      foot.style.display = "none";
      kicker.style.display = "none";
      curve.style.display = "none";
      cardHost.replaceChildren();
      const isSpeed = model.kind === "speed";
      const badge = el("div", { class: "chip chip--accent result-badge", "data-best-badge": "", style: { display: "none" }, text: "个人最佳" });
      const shareBtn = el("button", { class: "btn", type: "button" }, icon("download"), "生成分享卡");
      const retryBtn = el("button", { class: "btn btn--primary", type: "button" }, icon("refresh"), "重试保存");
      retryBtn.style.display = "none";
      const loginBtn = el("button", { class: "btn btn--primary", type: "button" }, icon("lock"), "登录并保存");
      loginBtn.style.display = isLoggedIn() ? "none" : "";
      const again = el("button", { class: "btn btn--primary", type: "button" }, icon("refresh"), "再来一轮");
      let nextSentence = null;
      if (model.kind === "sentence") {
        const list = content.sentences();
        const at = list.findIndex((item) => item.id === (model.expression ? model.expression.id : ""));
        nextSentence = list.length ? list[(at + 1 + list.length) % list.length] : null;
      }
      const nextBtn = nextSentence ? el("button", { class: "btn", type: "button" }, icon("arrowRight"), "下一句") : null;
      const back = el("button", { class: "btn", type: "button", text: "返回工作台" });
      const copyBtn = el("button", { class: "btn btn--ghost btn--sm", type: "button" }, icon("copy"), "复制结果");
      const status = el("div", { class: "result-note", "data-save-status": "", text: "正在保存成绩…" });

      const result = el("div", { class: "result" },
        el("div", { class: "result-kicker" },
          el("span", { text: (isSpeed ? "测试报告" : "本轮完成") + " · " + beijingDateLabel() }),
          el("span", { text: model.label })),
        el("div", { class: "result-main" },
          el("div", { class: "result-wpm", text: fmtWpm(stats.wpm), "data-count": String(stats.wpm), "data-count-format": "wpm" }, ),
          el("div", { class: "result-unit", text: "WPM · 净输入" }),
          badge),
        el("div", { class: "result-grid" },
          el("div", { class: "result-cell" }, el("b", { text: formatAccuracy(stats.accuracy), "data-count": String(stats.accuracy), "data-count-format": "acc" }), el("span", { text: "准确率" })),
          el("div", { class: "result-cell" }, el("b", { text: String(stats.correct), "data-count": String(stats.correct), "data-count-format": "int" }), el("span", { text: "正确字符" })),
          el("div", { class: "result-cell" }, el("b", { text: String(stats.errors), "data-count": String(stats.errors), "data-count-format": "int" }), el("span", { text: "错误敲击" })),
          el("div", { class: "result-cell" }, el("b", { text: fmtDuration(stats.secs) }), el("span", { text: "用时" }))),
        stats.skipped > 0 ? el("div", { class: "notice", text: "本轮跳过 " + stats.skipped + " 个词，不计入正确字符与错词回流。" }) : null,
        status,
        el("div", { class: "result-actions" },
          again,
          nextBtn,
          shareBtn,
          loginBtn,
          retryBtn,
          el("span", { class: "spacer" }),
          copyBtn,
          back));

      panel.replaceChildren(result);
      motion.countNumbers(result);
      /* v1.3: the WPM figure "grows out" of the typing surface — scale 0.9 -> 1
         with opacity, alongside the existing count-up (sr-only final unchanged). */
      if (motion.on) {
        const wpmEl = result.querySelector(".result-wpm");
        if (wpmEl) {
          const grow = wpmEl.animate(
            [{ opacity: 0, transform: "scale(0.9)" }, { opacity: 1, transform: "scale(1)" }],
            { duration: motion.ms(460), easing: motion.easeOut, fill: "both" }
          );
          grow.finished.catch(() => {}).then(() => {
            wpmEl.style.removeProperty("opacity");
            wpmEl.style.removeProperty("transform");
            try { grow.cancel(); } catch (err) { /* settled */ }
          });
        }
      }
      result.setAttribute("tabindex", "-1");
      body.scrollTop = 0;
      panel.scrollIntoView({ block: "start" });
      setTimeout(() => result.focus({ preventScroll: true }), 30);
      again.addEventListener("click", () => {
        restart();
      });
      if (nextBtn) {
        nextBtn.addEventListener("click", () => {
          finishClose(false, true);
          setTimeout(() => {
            openSession({ kind: "sentence", expression: nextSentence }).then(() => {
              document.dispatchEvent(new CustomEvent("tempo:refresh"));
            });
          }, 20);
        });
      }
      back.addEventListener("click", () => finishClose(true));
      shareBtn.addEventListener("click", () => {
        const streak = state.summary && state.summary.streak ? state.summary.streak.current : 0;
        openShare({
          name: state.user ? state.user.name : "练习者",
          wpm: stats.wpm,
          accuracy: stats.accuracy,
          secs: stats.secs,
          chars: stats.correct,
          streak,
          isBest: Boolean(savedRecord && savedRecord.isBest),
          modeLabel: model.title,
          label: model.label,
          date: beijingDateLabel(),
        });
      });
      copyBtn.addEventListener("click", async () => {
        const line = "Tempo · " + model.title + "｜WPM " + fmtWpm(stats.wpm) + "｜准确率 " + formatAccuracy(stats.accuracy) + "｜用时 " + fmtDuration(stats.secs);
        const ok = await copyText(line);
        toast(ok ? "结果文字已复制" : "复制失败", ok ? "ok" : "err");
      });
      retryBtn.addEventListener("click", () => {
        retryBtn.style.display = "none";
        persist(stats);
      });
      loginBtn.addEventListener("click", () => openAuth());
      const onLogin = () => {
        if (!closed && resultState && saveState !== "saved") persist(stats);
      };
      document.addEventListener("tempo:login", onLogin);
      resultCleanups.push(() => document.removeEventListener("tempo:login", onLogin));
      const patchSave = () => {
        if (saveState === "failed") retryBtn.style.display = "";
        if (saveState === "guest") {
          status.className = "notice";
          status.textContent = "未登录：本次成绩仅在本页显示。登录后会自动补存这一次。";
          loginBtn.style.display = "";
        }
      };
      const saveObserver = new MutationObserver(patchSave);
      saveObserver.observe(status, { childList: true, characterData: true, subtree: true });
      resultCleanups.push(() => saveObserver.disconnect());
      patchSave();
      announce("结算页已打开");
    }

    /* Result-panel observers and the global login listener must not survive a
       closed session, otherwise every round leaves another listener behind. */
    function cleanupResult() {
      while (resultCleanups.length) {
        const cleanup = resultCleanups.pop();
        try {
          cleanup();
        } catch (err) {
          /* the node or event source is already gone */
        }
      }
    }

    function setFocusButtonState(done) {
      if (done) {
        focusBtn.disabled = true;
        focusBtn.style.opacity = "0.4";
      }
    }

    function restart() {
      finishClose(false, true);
      setTimeout(() => {
        openSession(config).then(() => {
          document.dispatchEvent(new CustomEvent("tempo:refresh"));
        });
      }, 0);
    }

    /* ------------------------------------------------------------ keyboard help */
    function showKeyboardHelp() {
      const wasPaused = pausedByModal;
      pausedByModal = true;
      syncPause();
      const next = engine.targetChar;
      const view = el("div", null,
        el("p", { class: "muted", style: { fontSize: "12.5px", marginBottom: "12px" } },
          next ? "下一键：" + (next === " " ? "空格" : keyCharLabel(next)) + " · " + (fingerName(next) || "任意手指") : "本轮已结束"),
        keyboardView({ keyErrors: state.keyErrors, view: state.prefs.keyView, nextChar: next }),
        el("p", { class: "kbd-note", text: state.prefs.keyView === "heat"
          ? "热力视图按「应打字符」累计错误率，少于 5 次敲击不着色。"
          : "颜色表示标准指法分工；描边为下一个应敲的键。" }));
      showDialog({
        title: "键位提示",
        subtitle: "实时高亮下一键与对应手指",
        wide: true,
        body: view,
        onClose: () => {
          pausedByModal = wasPaused;
          syncPause();
          focusInput();
        },
      });
    }

    /* ------------------------------------------------------------ close */
    function focusInput() {
      if (closed || resultState) return;
      try {
        input.focus({ preventScroll: true });
      } catch (err) {
        input.focus();
      }
    }

    function requestClose() {
      if (resultState) {
        finishClose(true);
        return;
      }
      if (!engine.started || engine.correct + engine.errors === 0) {
        finishClose(false);
        return;
      }
      if (engine.state === "running") {
        manualPaused = true;
        syncPause();
      }
      confirmAction({
        title: "离开本轮练习？",
        message: "本轮尚未结算，离开后不会保存成绩。已完成的字符数不会计入打卡。",
        confirmText: "离开",
        danger: true,
      }).then((ok) => {
        if (ok) finishClose(false);
        else {
          manualPaused = false;
          syncPause();
        }
      });
    }

    function finishClose(saved, replaceHistory) {
      if (closed) return;
      closed = true;
      motion.cancelMorph();
      cleanupResult();
      motion.stopLoop("session");
      stopRhythm();
      document.removeEventListener("keydown", onDocKeydown, true);
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("tempo:modal-open", onModalOpen);
      document.removeEventListener("tempo:modal-close", onModalClose);
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("resize", onViewportResize);
      if (window.visualViewport) window.visualViewport.removeEventListener("resize", onViewportResize);
      clearTimeout(errorTimer);
      clearTimeout(blurTimer);
      input.value = "";
      stage.remove();
      document.body.style.overflow = "";
      unregisterBack(replaceHistory);
      unlockAppInert();
      if (appRoot) appRoot.removeAttribute("aria-hidden");
      refreshKeyErrors().catch(() => {});
      if (config.onClose) config.onClose(saved);
      /* v1.3 return continuity: land back at the exact scroll position the user
         left the room at (the room re-rendered via onClose just above). */
      window.scrollTo(0, returnScrollY);
      resolve({ saved, result: resultState });
    }

    function onBeforeUnload(event) {
      if (resultState || !engine.started || engine.finished) return;
      event.preventDefault();
      event.returnValue = "";
      return "";
    }
  });
}
