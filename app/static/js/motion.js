/* The only motion engine in Tempo.
   - one source of tokens (read from CSS, never hard-coded in features)
   - one rAF ticker for every loop
   - view transitions, list staggering, sheet flight, focus
   - interruptible by generation; every finished animation is settled and its
     inline styles removed so rapid A→B→A cannot leave ghosts behind. */

class MotionEngine {
  constructor() {
    this.level = "full";
    this.factor = 1;
    this.gen = 0;
    this.base = { tap: 90, micro: 160, base: 280, macro: 460, stagger: 28 };
    this.ease = "cubic-bezier(0.2, 0.7, 0.2, 1)";
    this.easeOut = "cubic-bezier(0.16, 1, 0.3, 1)";
    this.loops = new Map();
    this.counters = new Set();
    this.textAnims = [];
    this.raf = 0;
    this.hidden = false;
    this.mobile = false;
    this.ready = false;
    this._viewAnims = [];
    this._morphGen = 0;
    this._morphShell = null;
    this._morphAnim = null;
  }

  init(level) {
    const cs = getComputedStyle(document.documentElement);
    const read = (name, fallback) => {
      const raw = (cs.getPropertyValue(name) || "").trim();
      const n = parseFloat(raw);
      return Number.isFinite(n) ? n : fallback;
    };
    this.base = {
      tap: read("--motion-base-tap", 90),
      micro: read("--motion-base-micro", 160),
      base: read("--motion-base-base", 280),
      macro: read("--motion-base-macro", 460),
      stagger: read("--motion-base-stagger", 28),
    };
    const ease = (cs.getPropertyValue("--ease") || "").trim();
    if (ease) this.ease = ease;
    const easeOut = (cs.getPropertyValue("--ease-out") || "").trim();
    if (easeOut) this.easeOut = easeOut;
    this.mobile = window.matchMedia("(max-width: 900px)").matches;
    this.ready = true;
    this.setLevel(level);
    document.addEventListener("visibilitychange", () => {
      this.hidden = document.hidden;
      if (!this.hidden) this.startRaf();
    });
    window.addEventListener("resize", () => {
      this.mobile = window.matchMedia("(max-width: 900px)").matches;
    });
  }

  get on() {
    return this.factor > 0.01;
  }

  setLevel(level) {
    this.level = level === "lite" || level === "off" ? level : "full";
    this.factor = this.level === "full" ? 1 : this.level === "lite" ? 0.55 : 0;
    const root = document.documentElement;
    root.dataset.motion = this.level;
    const f = this.factor;
    root.style.setProperty("--t-tap", Math.round(this.base.tap * f) + "ms");
    root.style.setProperty("--t-micro", Math.round(this.base.micro * f) + "ms");
    root.style.setProperty("--t-base", Math.round(this.base.base * f) + "ms");
    root.style.setProperty("--t-macro", Math.round(this.base.macro * f) + "ms");
    root.style.setProperty("--stagger", Math.round(this.base.stagger * f) + "ms");
    if (!this.on) {
      this.settleViews();
      this.finishCounters();
      this.finishTextReveals();
      this.cancelMorph();
    }
  }

  ms(value) {
    return Math.max(0, Math.round(value * this.factor));
  }

  stagger(index, layer) {
    if (!this.on) return 0;
    const layerRatio = layer === 2 ? 0.34 : layer === 1 ? 0.18 : 0;
    return Math.round(index * this.base.stagger * this.factor + layerRatio * this.base.base * this.factor);
  }

  /** Mark all [data-stagger] groups inside a freshly rendered view as entering. */
  enterStagger(root) {
    if (!root) return;
    const groups = root.querySelectorAll("[data-stagger]");
    for (const group of groups) {
      const layer = Number(group.dataset.layer || 0);
      const kids = Array.from(group.children);
      kids.forEach((kid, index) => {
        kid.style.setProperty("--i", String(index));
        kid.style.setProperty("--d", this.stagger(0, layer) + "ms");
      });
      if (!this.on) {
        group.classList.add("is-in");
      } else {
        void group.offsetWidth;
        requestAnimationFrame(() => group.classList.add("is-in"));
      }
    }
  }

  async transitionView(outEl, inEl, direction) {
    const gen = ++this.gen;
    this.cancelViewAnims();
    if (!this.on) {
      if (outEl && outEl.parentNode) outEl.parentNode.removeChild(outEl);
      if (inEl) {
        inEl.classList.remove("is-entering");
        inEl.style.removeProperty("position");
        inEl.style.removeProperty("top");
        inEl.style.removeProperty("opacity");
        inEl.style.removeProperty("transform");
      }
      return;
    }
    if (!inEl) return;
    inEl.classList.add("is-entering");
    const inAnim = inEl.animate(
      [
        { opacity: 0, transform: "translateY(10px)" },
        { opacity: 1, transform: "translateY(0)" },
      ],
      { duration: this.ms(this.base.base), easing: this.easeOut, fill: "both" }
    );
    this._viewAnims.push(inAnim);
    const jobs = [inAnim.finished.catch(() => {})];
    if (outEl) {
      const outAnim = outEl.animate(
        [
          { opacity: 1, transform: "translateY(0)" },
          { opacity: 0, transform: "translateY(-6px)" },
        ],
        { duration: this.ms(this.base.base * 0.72), easing: this.ease, fill: "both" }
      );
      this._viewAnims.push(outAnim);
      jobs.push(outAnim.finished.catch(() => {}));
    }
    await Promise.all(jobs);
    if (gen !== this.gen) return;
    if (outEl && outEl.parentNode) outEl.parentNode.removeChild(outEl);
    inAnim.cancel();
    inEl.classList.remove("is-entering");
    inEl.style.removeProperty("position");
    inEl.style.removeProperty("top");
    inEl.style.removeProperty("left");
    inEl.style.removeProperty("width");
    inEl.style.removeProperty("opacity");
    inEl.style.removeProperty("transform");
    this._viewAnims = [];
  }

  cancelViewAnims() {
    for (const anim of this._viewAnims) {
      try {
        anim.cancel();
      } catch (err) {
        /* already settled */
      }
    }
    this._viewAnims = [];
  }

  settleViews() {
    for (const node of document.querySelectorAll(".view-layer")) {
      node.classList.remove("is-entering");
      node.style.removeProperty("position");
      node.style.removeProperty("top");
      node.style.removeProperty("left");
      node.style.removeProperty("width");
      node.style.removeProperty("opacity");
      node.style.removeProperty("transform");
    }
  }

  /** A paper shell flies from a trigger rect to the final panel rect.  Only the
      shell carries geometry; the real panel only fades so text is never
      stretched.  Returns a promise resolving when the panel has landed. */
  async flyTo(fromRect, toRect, duration, options) {
    if (!this.on) return;
    const opts = options || {};
    const shell = document.createElement("div");
    shell.className = "flight" + (opts.className ? " " + opts.className : "");
    shell.setAttribute("aria-hidden", "true");
    shell.inert = true;
    shell.style.left = fromRect.left + "px";
    shell.style.top = fromRect.top + "px";
    shell.style.width = fromRect.width + "px";
    shell.style.height = fromRect.height + "px";
    document.body.appendChild(shell);
    if (opts.onShell) opts.onShell(shell);
    const sx = toRect.width / Math.max(1, fromRect.width);
    const sy = toRect.height / Math.max(1, fromRect.height);
    const tx = toRect.left - fromRect.left;
    const ty = toRect.top - fromRect.top;
    const end = `translate(${tx}px, ${ty}px) scale(${sx}, ${sy})`;
    const frames = opts.fadeOut
      ? [
        { transform: "translate(0, 0) scale(1, 1)", opacity: 1, offset: 0 },
        { transform: end, opacity: 1, offset: 0.72 },
        { transform: end, opacity: 0, offset: 1 },
      ]
      : [
        { transform: "translate(0, 0) scale(1, 1)", opacity: 0.9, offset: 0 },
        { transform: end, opacity: 1, offset: 1 },
      ];
    const anim = shell.animate(frames, {
      duration: this.ms(duration || this.base.base),
      easing: this.easeOut,
      fill: "forwards",
    });
    try {
      await anim.finished;
    } catch (err) {
      /* cancelled by a close or a newer transition */
    }
    if (shell.isConnected) shell.remove();
  }

  /* v1.3 shared-element morph: a paper shell grows from a source rect (an
     element or a plain DOMRect) into a target element's rect.  The shell carries
     only colour/border — never text — so glyphs are never stretched.  The real
     target stays hidden until the shell lands, then fades in.  Interruptible by
     generation; cancelMorph() pins the end state and removes the shell.  The off
     level skips all geometry.  Reuses the flyTo geometry algorithm. */
  morph(from, toEl, options) {
    const opts = options || {};
    if (!this.on || !from || !toEl) return Promise.resolve();
    const fromRect = from.getBoundingClientRect ? from.getBoundingClientRect() : from;
    const toRect = toEl.getBoundingClientRect();
    if (!fromRect || fromRect.width < 2 || fromRect.height < 2 || toRect.width < 2) {
      return Promise.resolve();
    }
    this.cancelMorph();
    const gen = ++this._morphGen;
    const shell = document.createElement("div");
    shell.className = "flight flight--morph";
    shell.setAttribute("aria-hidden", "true");
    shell.inert = true;
    shell.style.left = fromRect.left + "px";
    shell.style.top = fromRect.top + "px";
    shell.style.width = fromRect.width + "px";
    shell.style.height = fromRect.height + "px";
    document.body.appendChild(shell);
    this._morphShell = shell;
    toEl.style.opacity = "0";
    const sx = toRect.width / Math.max(1, fromRect.width);
    const sy = toRect.height / Math.max(1, fromRect.height);
    const tx = toRect.left - fromRect.left;
    const ty = toRect.top - fromRect.top;
    const end = `translate(${tx}px, ${ty}px) scale(${sx}, ${sy})`;
    const anim = shell.animate(
      [
        { transform: "translate(0, 0) scale(1, 1)", opacity: 1, offset: 0 },
        { transform: end, opacity: 1, offset: 0.72 },
        { transform: end, opacity: 0, offset: 1 },
      ],
      { duration: this.ms(opts.duration || this.base.macro), easing: this.easeOut, fill: "forwards" }
    );
    this._morphAnim = anim;
    return anim.finished.catch(() => {}).then(() => {
      if (shell.isConnected) shell.remove();
      if (this._morphShell === shell) this._morphShell = null;
      if (this._morphAnim === anim) this._morphAnim = null;
      toEl.style.removeProperty("opacity");
      if (gen === this._morphGen && opts.onLand) opts.onLand();
    });
  }

  cancelMorph() {
    this._morphGen += 1;
    if (this._morphAnim) {
      try { this._morphAnim.cancel(); } catch (err) { /* settled */ }
      this._morphAnim = null;
    }
    if (this._morphShell) {
      if (this._morphShell.isConnected) this._morphShell.remove();
      this._morphShell = null;
    }
  }

  /* ---------------------------------------------------------------- text */
  _segments(text) {
    const punct = /^[，。！？、；：""''（）《》〈〉…—·,.!?;:\\"'’‘“”()\[\]{}<>-]+$/;
    const raw = [];
    if (/[\u4e00-\u9fff]/.test(text) && typeof Intl !== "undefined" && Intl.Segmenter) {
      const segmenter = new Intl.Segmenter("zh", { granularity: "word" });
      for (const part of segmenter.segment(text)) raw.push(part.segment);
    } else {
      raw.push(...text.split(/(\s+)/));
    }
    const tokens = [];
    for (const part of raw) {
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        if (tokens.length) tokens[tokens.length - 1].space = true;
        continue;
      }
      if (punct.test(part) && tokens.length) {
        tokens[tokens.length - 1].text += part;
        continue;
      }
      tokens.push({ text: part, space: false });
    }
    return tokens;
  }

  revealText(root) {
    if (!this.on || !root) return;
    for (const el of root.querySelectorAll("[data-reveal-text]")) {
      if (el.dataset.revealed === "1") continue;
      const text = (el.textContent || "").trim();
      if (!text) continue;
      const tokens = this._segments(text);
      if (!tokens.length) continue;
      el.dataset.revealed = "1";
      el.setAttribute("aria-label", text);
      el.replaceChildren();
      const frag = document.createDocumentFragment();
      for (const token of tokens) {
        const mask = document.createElement("span");
        mask.className = "rv-mask";
        mask.setAttribute("aria-hidden", "true");
        const inner = document.createElement("span");
        inner.className = "rv-in";
        inner.textContent = token.text;
        mask.appendChild(inner);
        frag.appendChild(mask);
        if (token.space) frag.appendChild(document.createTextNode(" "));
      }
      el.appendChild(frag);
      const inners = Array.from(el.querySelectorAll(".rv-in"));
      inners.forEach((inner, index) => {
        const anim = inner.animate(
          [
            { transform: "translateY(115%)", opacity: 0 },
            { transform: "translateY(0)", opacity: 1 },
          ],
          {
            duration: this.ms(480),
            easing: this.easeOut,
            delay: this.stagger(index, 0) + this.ms(50),
            fill: "both",
          }
        );
        this.textAnims.push(anim);
        anim.finished.catch(() => {}).then(() => {
          inner.style.removeProperty("transform");
          inner.style.removeProperty("opacity");
          try { anim.cancel(); } catch (err) { /* settled */ }
          this.textAnims = this.textAnims.filter((item) => item !== anim);
        });
      });
    }
  }

  finishTextReveals() {
    for (const anim of this.textAnims) {
      try { anim.cancel(); } catch (err) { /* settled */ }
    }
    this.textAnims = [];
    for (const inner of document.querySelectorAll(".rv-in")) {
      inner.style.removeProperty("transform");
      inner.style.removeProperty("opacity");
    }
  }

  /* -------------------------------------------------------------- counters */
  countTo(el, to, options) {
    const opts = options || {};
    const format = opts.format || ((value) => String(Math.round(value)));
    const finalText = format(to);
    if (!el) return;
    // aria-label is prohibited on generic <b>/<div> roles; keep the visual
    // counter out of the accessibility tree and expose a stable final value.
    let sr = el.nextElementSibling;
    if (!sr || !sr.hasAttribute("data-count-sr")) {
      sr = document.createElement("span");
      sr.className = "sr-only";
      sr.setAttribute("data-count-sr", "");
      el.after(sr);
    }
    sr.textContent = finalText;
    el.setAttribute("aria-hidden", "true");
    if (!this.on || !Number.isFinite(to)) {
      el.textContent = finalText;
      return;
    }
    const from = Number.isFinite(opts.from) ? opts.from : 0;
    const duration = Math.max(120, this.ms(opts.duration || 720));
    const delay = this.ms(opts.delay || 0);
    el.textContent = format(from);
    this.counters.add({ el, from, to, format, start: performance.now() + delay, duration });
    this.startLoop("counters", () => this.tickCounters());
  }

  countNumbers(root) {
    if (!root) return;
    const formats = {
      int: (value) => Math.round(value).toLocaleString("zh-CN"),
      wpm: (value) => {
        const n = Math.round(value * 10) / 10;
        return n >= 100 ? String(Math.round(n)) : n.toFixed(1).replace(/\.0$/, "");
      },
      acc: (value) => (Math.round(value * 10) / 10).toFixed(1) + "%",
      raw: (value) => String(Math.round(value)),
    };
    const targets = Array.from(root.querySelectorAll("[data-count]"));
    targets.forEach((el, index) => {
      const value = Number(el.dataset.count);
      if (!Number.isFinite(value)) return;
      const format = formats[el.dataset.countFormat] || formats.raw;
      this.countTo(el, value, { format, delay: index * 45, duration: 700 });
    });
  }

  tickCounters() {
    const now = performance.now();
    for (const counter of Array.from(this.counters)) {
      if (now < counter.start) continue;
      const t = Math.min(1, (now - counter.start) / counter.duration);
      const eased = 1 - Math.pow(1 - t, 3);
      counter.el.textContent = counter.format(counter.from + (counter.to - counter.from) * eased);
      if (t >= 1) {
        counter.el.textContent = counter.format(counter.to);
        this.counters.delete(counter);
      }
    }
    if (!this.counters.size) this.stopLoop("counters");
  }

  finishCounters() {
    for (const counter of Array.from(this.counters)) {
      counter.el.textContent = counter.format(counter.to);
    }
    this.counters.clear();
    this.stopLoop("counters");
  }

  /* --------------------------------------------------------------- magnets */
  bindMagnets(root) {
    if (!this.on || !root || !window.matchMedia("(pointer: fine)").matches) return;
    if (!window.CSS || !CSS.supports("translate", "1px 1px")) return;
    for (const el of root.querySelectorAll("[data-magnet]")) {
      if (el.dataset.magnetBound === "1") continue;
      el.dataset.magnetBound = "1";
      el.style.transition = "translate 180ms var(--ease-out)";
      const reset = () => { el.style.translate = "0px 0px"; };
      el.addEventListener("pointermove", (event) => {
        const rect = el.getBoundingClientRect();
        const dx = event.clientX - (rect.left + rect.width / 2);
        const dy = event.clientY - (rect.top + rect.height / 2);
        const x = Math.max(-4, Math.min(4, dx * 0.07));
        const y = Math.max(-4, Math.min(4, dy * 0.07));
        el.style.translate = x.toFixed(2) + "px " + y.toFixed(2) + "px";
      });
      el.addEventListener("pointerleave", reset);
      el.addEventListener("blur", reset);
    }
  }

  /* ------------------------------------------------------------ paper lamp */
  bindLamps(root) {
    if (!this.on || !root || !window.matchMedia("(pointer: fine)").matches) return;
    for (const host of root.querySelectorAll("[data-lamp]")) {
      const lamp = host.querySelector(".paper-lamp");
      if (!lamp || host.dataset.lampBound === "1") continue;
      host.dataset.lampBound = "1";
      let raf = 0;
      let x = host.clientWidth / 2;
      let y = host.clientHeight * 0.24;
      const paint = () => {
        raf = 0;
        lamp.style.transform = "translate3d(" + x.toFixed(1) + "px, " + y.toFixed(1) + "px, 0) translate(-50%, -50%)";
      };
      const move = (event) => {
        const rect = host.getBoundingClientRect();
        x = event.clientX - rect.left;
        y = event.clientY - rect.top;
        if (!raf) raf = requestAnimationFrame(paint);
      };
      host.addEventListener("pointermove", move);
      host.addEventListener("pointerleave", () => {
        x = host.clientWidth / 2;
        y = host.clientHeight * 0.24;
        if (!raf) raf = requestAnimationFrame(paint);
      });
      paint();
    }
  }

  async focusIn(stageEl) {
    // Chrome fades through the CSS transition tied to .is-focus.  Do not use a
    // fill:"both" WAAPI animation here: it would keep opacity 0 after focus
    // exits (that bug hid the result header).
    if (!stageEl) return;
    stageEl.classList.add("is-focus");
  }

  async focusOut(stageEl) {
    if (!stageEl) return;
    stageEl.classList.remove("is-focus");
  }

  /** Single rAF loop.  Callbacks receive (dt, now); pausing is automatic while
      the page is hidden so WPM sampling and timers stay honest. */
  startLoop(name, fn) {
    this.loops.set(name, fn);
    this.startRaf();
  }

  stopLoop(name) {
    this.loops.delete(name);
    if (!this.loops.size) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  }

  startRaf() {
    if (this.raf || this.hidden || !this.loops.size) return;
    let last = performance.now();
    const tick = (now) => {
      this.raf = 0;
      const dt = Math.min(80, now - last);
      last = now;
      for (const fn of Array.from(this.loops.values())) {
        try {
          fn(dt, now);
        } catch (err) {
          console.error("motion loop failed", err);
        }
      }
      if (this.loops.size && !this.hidden) this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  scrollTop() {
    window.scrollTo({ top: 0, behavior: this.on ? "smooth" : "auto" });
  }
}

export const motion = new MotionEngine();
export default motion;
