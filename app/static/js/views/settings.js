/* The settings sheet: every control applies immediately and syncs per account. */
import { el, icon } from "../util.js";
import { state, updatePrefs, effectiveMotion, DEFAULT_PREFS, setUser } from "../store.js";
import { showSheet, setBusy, openAuth, toast } from "../ui.js";
import motion from "../motion.js";
import { audio } from "../audio.js";
import * as api from "../api.js";

/* Accent chips are used as button fills with --accent-contrast text, so every
   preset must stay >= 4.5:1 with its computed ink in both themes.  The ochre
   used to be #a97d2c (white text only reached 3.7:1). */
const ACCENTS = ["#bf4a2b", "#2c4652", "#486a45", "#8a6218", "#7a3b5e", "#3b4f8a"];

function row(title, hint, control, extraClass) {
  return el("div", { class: "settings-row" + (extraClass ? " " + extraClass : "") },
    el("div", { class: "settings-copy" },
      el("b", { text: title }),
      hint ? el("span", { text: hint }) : null),
    control);
}

function seg(options, value, onChange) {
  const group = el("div", { class: "seg", role: "group" });
  for (const [key, label] of options) {
    const btn = el("button", {
      type: "button",
      text: label,
      "aria-pressed": key === value ? "true" : "false",
    });
    btn.addEventListener("click", () => {
      Array.from(group.children).forEach((child) => child.setAttribute("aria-pressed", "false"));
      btn.setAttribute("aria-pressed", "true");
      onChange(key);
    });
    group.appendChild(btn);
  }
  return group;
}

function toggle(checked, onChange, label) {
  const input = el("input", { type: "checkbox", checked, "aria-label": label || "开关" });
  input.addEventListener("change", () => onChange(input.checked));
  return el("label", { class: "switch" }, input, el("span", { class: "track" }));
}

export function openSettings(options) {
  const opts = options || {};
  document.dispatchEvent(new CustomEvent("tempo:modal-open"));
  const body = el("div", { style: { display: "grid", gap: "26px" } });

  const appearance = el("div", { class: "settings-group" },
    el("h3", { text: "外观" }),
    row("明暗", "纸张与夜间两种完整配色，不是简单反色。",
      seg([["light", "浅色"], ["dark", "深色"]], state.prefs.theme, (value) => {
        updatePrefs({ theme: value });
      })),
    row("主题色", "用于强调、进度与印章。",
      el("div", { class: "theme-swatch" },
        ACCENTS.map((hex) => {
          const btn = el("button", {
            class: "swatch",
            type: "button",
            "aria-label": "主题色 " + hex,
            "aria-pressed": state.prefs.accent.toLowerCase() === hex ? "true" : "false",
            style: { background: hex },
          });
          btn.addEventListener("click", () => {
            Array.from(btn.parentNode.children).forEach((child) => child.setAttribute("aria-pressed", "false"));
            btn.setAttribute("aria-pressed", "true");
            updatePrefs({ accent: hex });
          });
          return btn;
        }),
        el("input", {
          class: "color-input",
          type: "color",
          value: state.prefs.accent,
          "aria-label": "自定义主题色",
          on: {
            input: (event) => updatePrefs({ accent: event.target.value }),
          },
        })),
      "settings-row--stack")
  );

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const motionGroup = el("div", { class: "settings-group" },
    el("h3", { text: "动效" }),
    row("档位", "所有动画共用一套时间令牌；关闭档会停掉全部装饰动画。",
      seg([["full", "完整"], ["lite", "精简"], ["off", "关闭"]], state.prefs.motion, (value) => {
        updatePrefs({ motion: value });
        motion.setLevel(effectiveMotion());
      })),
    reduced ? el("div", { class: "notice", text: "系统已开启「减弱动态效果」，当前强制为关闭档。修改系统设置会实时生效。" }) : null
  );

  const soundGroup = el("div", { class: "settings-group" },
    el("h3", { text: "声音" }),
    row("按键音", "WebAudio 实时合成，默认音量克制。",
      toggle(state.prefs.sound, (value) => {
        updatePrefs({ sound: value });
        audio.configure(state.prefs);
        if (value) audio.key();
      }, "按键音")),
    row("音色", "三种手感，不依赖音频文件。",
      seg([["soft", "柔和"], ["mechanical", "机械"], ["typewriter", "打字机"]], state.prefs.soundStyle, (value) => {
        updatePrefs({ soundStyle: value });
        audio.configure(state.prefs);
        audio.key();
      })),
    row("音量", "只影响按键音与完成提示。",
      el("input", {
        type: "range",
        min: "0",
        max: "0.8",
        step: "0.02",
        value: String(state.prefs.soundVolume),
        style: { width: "150px" },
        "aria-label": "音量",
        on: {
          input: (event) => updatePrefs({ soundVolume: Number(event.target.value) }),
          change: () => {
            audio.configure(state.prefs);
            audio.key();
          },
        },
      }))
  );

  const inputGroup = el("div", { class: "settings-group" },
    el("h3", { text: "输入与专注" }),
    row("自动发音", "逐词完成后朗读当前单词，依赖浏览器英语语音。",
      toggle(state.prefs.autoSpeak, (value) => updatePrefs({ autoSpeak: value }), "自动发音")),
    row("忽略大小写", "只比较字母本身，不要求 Shift。",
      toggle(state.prefs.ignoreCase, (value) => updatePrefs({ ignoreCase: value }), "忽略大小写")),
    row("标点自动跳过", "输入下一个字母时自动补齐标点，减少卡顿。",
      toggle(state.prefs.skipPunct, (value) => updatePrefs({ skipPunct: value }), "标点自动跳过")),
    row("半专注", "按下第一个有效字符才进入专注布局，Esc 一步退出。",
      toggle(state.prefs.halfFocus, (value) => updatePrefs({ halfFocus: value }), "半专注")),
    row("键位提示", "在练习中显示下一键与对应手指。",
      toggle(state.prefs.keyboardHint, (value) => updatePrefs({ keyboardHint: value }), "键位提示"))
  );

  const groups = [appearance, motionGroup, soundGroup, inputGroup];

  if (state.user) {
    const nameInput = el("input", { class: "input", value: state.user.name, maxlength: "24", "aria-label": "显示姓名" });
    const nameBtn = el("button", { class: "btn btn--sm", type: "button", text: "保存" });
    nameBtn.addEventListener("click", async () => {
      setBusy(nameBtn, true, "保存中…");
      try {
        const result = await api.updateProfile(nameInput.value.trim());
        setUser(result.user);
        toast("姓名已更新", "ok");
      } catch (err) {
        toast(err.message, "err");
      } finally {
        setBusy(nameBtn, false);
      }
    });
    const oldPwd = el("input", { class: "input", type: "password", autocomplete: "current-password", "aria-label": "当前密码" });
    const newPwd = el("input", { class: "input", type: "password", autocomplete: "new-password", "aria-label": "新密码" });
    const pwdBtn = el("button", { class: "btn btn--sm", type: "button", text: "修改密码" });
    pwdBtn.addEventListener("click", async () => {
      if (newPwd.value.length < 8) {
        toast("新密码至少 8 个字符", "err");
        return;
      }
      setBusy(pwdBtn, true, "修改中…");
      try {
        await api.changePassword(oldPwd.value, newPwd.value);
        toast("密码已修改，请重新登录", "ok");
        sheet.close(true);
        document.dispatchEvent(new CustomEvent("tempo:logout"));
      } catch (err) {
        toast(err.message, "err");
      } finally {
        setBusy(pwdBtn, false);
      }
    });
    const logoutBtn = el("button", { class: "btn btn--danger", type: "button" }, icon("logout"), "退出登录");
    logoutBtn.addEventListener("click", () => {
      sheet.close(true);
      document.dispatchEvent(new CustomEvent("tempo:logout"));
    });
    groups.push(el("div", { class: "settings-group" },
      el("h3", { text: "账号" }),
      el("div", { class: "field" },
        el("label", { text: "显示姓名 · 成绩与分享卡使用这个名字" }),
        el("div", { class: "flex gap-2" }, nameInput, nameBtn)),
      el("div", { class: "field" },
        el("label", { text: "登录账号 · 创建后不可修改" }),
        el("div", { class: "input", style: { background: "var(--paper)", color: "var(--muted)" }, text: state.user.username })),
      el("div", { class: "field" },
        el("label", { text: "修改密码" }),
        el("div", { class: "flex gap-2" }, oldPwd, newPwd, pwdBtn)),
      el("div", { class: "muted", style: { fontSize: "11.5px" } },
        `当前身份：${state.user.role === "admin" ? "管理员" : state.user.role === "teacher" ? "教师" : "学生"} · 偏好随账号同步`),
      logoutBtn
    ));
  } else {
    groups.push(el("div", { class: "settings-group" },
      el("h3", { text: "账号" }),
      el("p", { class: "muted", style: { fontSize: "13px" }, text: "登录后，成绩、生词本与偏好会同步到云端。" }),
      el("button", {
        class: "btn btn--primary",
        type: "button",
        on: { click: () => openAuth() },
      }, icon("lock"), "登录或注册")));
  }

  for (const group of groups) body.appendChild(group);
  if (!state.user) {
    body.appendChild(el("div", { class: "notice", text: "未登录时的偏好在当前设备生效；登录后以账号偏好为准。" }));
  }

  const reset = el("button", { class: "btn btn--ghost btn--sm", type: "button", text: "恢复默认外观" });
  reset.addEventListener("click", () => {
    updatePrefs({
      theme: DEFAULT_PREFS.theme,
      accent: DEFAULT_PREFS.accent,
      motion: DEFAULT_PREFS.motion,
    });
    motion.setLevel(effectiveMotion());
    toast("已恢复默认外观", "ok");
  });

  let sheet;
  const onLogin = () => {
    if (sheet) sheet.close();
  };
  document.addEventListener("tempo:login", onLogin, { once: true });
  sheet = showSheet({
    title: "调校",
    subtitle: "所有设置即时生效",
    body,
    foot: el("div", { class: "flex gap-2", style: { justifyContent: "space-between", width: "100%" } },
      reset,
      el("button", { class: "btn", type: "button", text: "完成", on: { click: () => sheet.close() } })),
    triggerRect: opts.triggerRect || null,
    onClose: () => {
      document.dispatchEvent(new CustomEvent("tempo:modal-close"));
      if (opts.onClose) opts.onClose();
    },
  });
  return sheet;
}
