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
    this.raf = 0;
    this.hidden = false;
    this.mobile = false;
    this.ready = false;
    this._viewAnims = [];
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
    if (!this.on) this.settleViews();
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
  async flyTo(fromRect, toRect, duration) {
    if (!this.on) return;
    const shell = document.createElement("div");
    shell.className = "flight";
    shell.style.left = fromRect.left + "px";
    shell.style.top = fromRect.top + "px";
    shell.style.width = fromRect.width + "px";
    shell.style.height = fromRect.height + "px";
    shell.style.borderRadius = "6px";
    document.body.appendChild(shell);
    const sx = toRect.width / Math.max(1, fromRect.width);
    const sy = toRect.height / Math.max(1, fromRect.height);
    const tx = toRect.left - fromRect.left;
    const ty = toRect.top - fromRect.top;
    const anim = shell.animate(
      [
        { transform: "translate(0, 0) scale(1, 1)", opacity: 0.9 },
        { transform: `translate(${tx}px, ${ty}px) scale(${sx}, ${sy})`, opacity: 1 },
      ],
      { duration: this.ms(duration || this.base.base), easing: this.easeOut, fill: "forwards" }
    );
    try {
      await anim.finished;
    } catch (err) {
      /* cancelled */
    }
    shell.remove();
  }

  async focusIn(stageEl) {
    if (!stageEl) return;
    stageEl.classList.add("is-focus");
    if (!this.on) return;
    const chrome = stageEl.querySelectorAll(".stage-chrome");
    for (const node of chrome) {
      node.animate(
        [{ opacity: 1 }, { opacity: 0 }],
        { duration: this.ms(this.base.micro), easing: this.ease, fill: "both" }
      );
    }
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
