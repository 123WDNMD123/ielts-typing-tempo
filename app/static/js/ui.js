/* Overlay primitives: toasts, dialogs, sheets and confirms.  Everything is a
   real focus-trapped layer; nothing calls window.alert/confirm. */
import { el, icon, clear, announce } from "./util.js";
import motion from "./motion.js";

const root = () => document.getElementById("overlay-root");
const toastRoot = () => document.getElementById("toast-root");

/* Every dialog/sheet gets a unique labelledby id: nested confirms used to
   duplicate #dlg-title, so the top layer pointed at the wrong heading. */
let dialogSeq = 0;
const openLayers = [];

function nextDialogId(prefix) {
  dialogSeq += 1;
  return prefix + "-" + dialogSeq;
}

function isTopLayer(node) {
  return openLayers[openLayers.length - 1] === node;
}

function dropLayer(node) {
  const index = openLayers.lastIndexOf(node);
  if (index >= 0) openLayers.splice(index, 1);
}

export function toast(message, kind, options) {
  const opts = options || {};
  const host = toastRoot();
  if (!host) return () => {};
  const node = el("div", { class: "toast" + (kind ? " toast--" + kind : "") },
    el("span", { text: message }));
  if (opts.action) {
    const btn = el("button", { type: "button", text: opts.action.label });
    btn.addEventListener("click", () => {
      opts.action.run();
      dismiss();
    });
    node.appendChild(btn);
  }
  host.appendChild(node);
  let done = false;
  const dismiss = () => {
    if (done) return;
    done = true;
    node.classList.add("is-out");
    setTimeout(() => node.remove(), motion.ms(180));
  };
  setTimeout(dismiss, opts.duration || 3600);
  return dismiss;
}

function focusables(container) {
  return Array.from(container.querySelectorAll(
    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )).filter((node) => node.offsetParent !== null || node === document.activeElement);
}

function trap(container, onEscape) {
  const handler = (event) => {
    if (event.key === "Escape") {
      /* Only the topmost overlay reacts: a confirm opened from a dialog must
         close itself, leaving the dialog underneath open. */
      if (!isTopLayer(container)) return;
      event.preventDefault();
      event.stopPropagation();
      onEscape();
      return;
    }
    if (event.key !== "Tab") return;
    const items = focusables(container);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  container.addEventListener("keydown", handler);
  return () => container.removeEventListener("keydown", handler);
}

export function showDialog(options) {
  const opts = options || {};
  const previous = document.activeElement;
  const titleId = nextDialogId("dlg-title");
  const scrim = el("div", { class: "scrim" });
  const dialog = el("div", {
    class: "dialog" + (opts.wide ? " dialog--wide" : ""),
    role: "dialog",
    "aria-modal": "true",
    "aria-labelledby": titleId,
  });
  const head = el("div", { class: "dialog-head" },
    el("div", null,
      el("h2", { id: titleId, class: "dialog-title", text: opts.title || "" }),
      opts.subtitle ? el("p", { text: opts.subtitle }) : null),
    el("button", { class: "icon-btn dialog-close", type: "button", "aria-label": "关闭" }, icon("x"))
  );
  const body = el("div", { class: "dialog-body" });
  if (opts.body) body.appendChild(opts.body);
  const foot = el("div", { class: "dialog-foot" });
  if (opts.foot) foot.appendChild(opts.foot);
  dialog.append(head, body, foot);
  root().append(scrim, dialog);
  openLayers.push(dialog);

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    dropLayer(dialog);
    removeTrap();
    dialog.classList.remove("open");
    scrim.classList.remove("open");
    setTimeout(() => {
      dialog.remove();
      scrim.remove();
      if (previous && previous.focus) previous.focus();
    }, motion.ms(300));
    if (opts.onClose) opts.onClose();
  };
  const removeTrap = trap(dialog, close);
  head.querySelector(".dialog-close").addEventListener("click", close);
  scrim.addEventListener("click", close);
  requestAnimationFrame(() => {
    scrim.classList.add("open");
    dialog.classList.add("open");
    const focusTarget = dialog.querySelector("[data-autofocus]") || dialog.querySelector(".dialog-close");
    if (focusTarget) focusTarget.focus();
  });
  return { el: dialog, body, foot, close };
}

export function showSheet(options) {
  const opts = options || {};
  const previous = document.activeElement;
  const titleId = nextDialogId("sheet-title");
  const triggerRect = opts.triggerRect || (document.activeElement ? document.activeElement.getBoundingClientRect() : null);
  const scrim = el("div", { class: "scrim" });
  const sheet = el("div", {
    class: "sheet",
    role: "dialog",
    "aria-modal": "true",
    "aria-labelledby": titleId,
  });
  const head = el("div", { class: "sheet-head" },
    el("div", null,
      el("h2", { id: titleId, class: "sheet-title", text: opts.title || "" }),
      opts.subtitle ? el("p", { class: "muted", style: { fontSize: "12px", marginTop: "3px" }, text: opts.subtitle }) : null),
    el("button", { class: "icon-btn", type: "button", "aria-label": "关闭" }, icon("x"))
  );
  const body = el("div", { class: "sheet-body" });
  if (opts.body) body.appendChild(opts.body);
  const foot = el("div", { class: "sheet-foot" });
  if (opts.foot) foot.appendChild(opts.foot);
  sheet.append(head, body, foot);
  root().append(scrim, sheet);
  openLayers.push(sheet);
  const isMobile = window.matchMedia("(max-width: 620px)").matches;

  let closed = false;
  let flightShell = null;
  let contentFade = null;

  const cleanup = () => {
    if (flightShell) {
      flightShell.remove();
      flightShell = null;
    }
    if (contentFade) {
      try { contentFade.cancel(); } catch (err) { /* settled */ }
      contentFade = null;
    }
    sheet.remove();
    scrim.remove();
    if (previous && previous.focus) previous.focus();
  };

  const close = () => {
    if (closed) return;
    closed = true;
    dropLayer(sheet);
    removeTrap();
    if (opts.onClose) opts.onClose();
    if (flightShell) {
      flightShell.remove();
      flightShell = null;
    }
    if (contentFade) {
      try { contentFade.cancel(); } catch (err) { /* settled */ }
      contentFade = null;
    }
    scrim.classList.remove("open");
    if (isMobile) {
      sheet.classList.remove("open");
      setTimeout(cleanup, motion.ms(300));
      return;
    }
    if (!motion.on) {
      cleanup();
      return;
    }
    // Slide the real panel out instead of fading it: a fading panel lets its
    // text ghost over the typing surface, while an empty flight shell was the
    // original v1.0.0 border-jump artifact.
    const width = sheet.getBoundingClientRect().width + 20;
    const anim = sheet.animate(
      [
        { transform: "translateX(0)" },
        { transform: `translateX(${width}px)` },
      ],
      { duration: motion.ms(180), easing: motion.ease, fill: "both" }
    );
    anim.finished.catch(() => {}).then(cleanup);
  };
  const removeTrap = trap(sheet, close);
  head.querySelector(".icon-btn").addEventListener("click", close);
  scrim.addEventListener("click", close);

  if (!isMobile && triggerRect && triggerRect.width > 8 && motion.on) {
    const width = Math.min(440, window.innerWidth);
    const target = { left: window.innerWidth - width, top: 0, width, height: window.innerHeight };
    sheet.style.transition = "none";
    sheet.style.opacity = "0";
    sheet.style.pointerEvents = "none";
    sheet.classList.add("open");
    scrim.classList.add("open");
    contentFade = sheet.animate(
      [{ opacity: 0 }, { opacity: 1 }],
      { duration: motion.ms(motion.base.base * 0.9), easing: motion.ease, fill: "both" }
    );
    motion.flyTo(triggerRect, target, motion.base.base, {
      className: "flight--sheet",
      fadeOut: true,
      onShell: (shell) => { flightShell = shell; },
    }).then(() => {
      if (closed) return;
      flightShell = null;
      if (contentFade) {
        try { contentFade.cancel(); } catch (err) { /* settled */ }
        contentFade = null;
      }
      sheet.style.transition = "";
      sheet.style.opacity = "";
      sheet.style.pointerEvents = "";
      const targetNode = sheet.querySelector("[data-autofocus]") || head.querySelector(".icon-btn");
      if (targetNode) targetNode.focus();
    });
  } else {
    requestAnimationFrame(() => {
      scrim.classList.add("open");
      sheet.classList.add("open");
      const targetNode = sheet.querySelector("[data-autofocus]") || head.querySelector(".icon-btn");
      if (targetNode) targetNode.focus();
    });
  }
  return { el: sheet, body, foot, close };
}

export function confirmAction(options) {
  const opts = options || {};
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const body = el("div", { style: { color: "var(--ink-soft)", fontSize: "13.5px", lineHeight: "1.7" } },
      el("p", { text: opts.message || "" }));
    const cancel = el("button", { class: "btn", type: "button", text: opts.cancelText || "取消" });
    const ok = el("button", {
      class: "btn " + (opts.danger ? "btn--danger" : "btn--primary"),
      type: "button",
      text: opts.confirmText || "确认",
    });
    const dialog = showDialog({
      title: opts.title || "确认操作",
      body,
      foot: el("div", { class: "flex gap-2" }, cancel, ok),
      onClose: () => finish(false),
    });
    cancel.addEventListener("click", () => {
      finish(false);
      dialog.close();
    });
    ok.addEventListener("click", () => {
      finish(true);
      dialog.close();
    });
    ok.focus();
  });
}

export function setBusy(button, busy, busyText) {
  if (!button) return;
  if (busy) {
    button.dataset.original = button.textContent;
    button.disabled = true;
    button.textContent = busyText || "请稍候…";
  } else {
    button.disabled = false;
    if (button.dataset.original) button.textContent = button.dataset.original;
    delete button.dataset.original;
  }
}

export function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text).then(() => true).catch(() => fallbackCopy(text));
  }
  return Promise.resolve(fallbackCopy(text));
}

function fallbackCopy(text) {
  const area = el("textarea", { style: { position: "fixed", opacity: "0", top: "0" } });
  area.value = text;
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch (err) {
    ok = false;
  }
  area.remove();
  return ok;
}

export function errorBody(error) {
  const message = error && error.message ? error.message : "未知错误";
  const wrap = el("div", { class: "error-box", role: "alert" }, message);
  if (error && error.code === "login_required") {
    wrap.appendChild(el("div", { class: "mt-2" },
      el("button", {
        class: "btn btn--sm",
        type: "button",
        text: "去登录",
        on: { click: () => openAuth() },
      })));
  }
  return wrap;
}

let authOpener = null;
export function registerAuthOpener(fn) {
  authOpener = fn;
}
export function openAuth(tab) {
  if (authOpener) authOpener(tab);
}

export function announceToast(message) {
  announce(message);
}
