/* Login / registration.  A dialog, never a browser prompt. */
import { el, icon } from "../util.js";
import { setUser, setPrefs } from "../store.js";
import { showDialog, setBusy, registerAuthOpener, toast } from "../ui.js";
import * as api from "../api.js";
import { refreshAll, flushQueues } from "../data.js";
import { audio } from "../audio.js";

const DEMOS = [
  ["student01", "学生 · 林小满"],
  ["teacher01", "教师 · 陈老师"],
  ["admin01", "管理员"],
];

export function openAuth(initialTab) {
  let tab = initialTab === "register" ? "register" : "login";
  const error = el("div", { class: "form-error", role: "alert" });
  const body = el("div", { class: "auth-hero" });

  const loginPane = el("div", { style: { display: "grid", gap: "14px" } });
  const registerPane = el("div", { style: { display: "grid", gap: "14px" } });
  const tabs = el("div", { class: "auth-tabs" });
  const loginTab = el("button", { class: "auth-tab" + (tab === "login" ? " is-active" : ""), type: "button", text: "登录" });
  const registerTab = el("button", { class: "auth-tab" + (tab === "register" ? " is-active" : ""), type: "button", text: "注册学生账号" });
  tabs.append(loginTab, registerTab);

  const username = el("input", { class: "input", autocomplete: "username", placeholder: "例如 student01", "aria-label": "登录账号", maxlength: "24" });
  const password = el("input", { class: "input", type: "password", autocomplete: "current-password", placeholder: "至少 8 个字符", "aria-label": "密码" });
  const loginBtn = el("button", { class: "btn btn--primary btn--block", type: "submit" }, icon("arrowRight"), "进入打字台");
  const loginForm = el("form", { style: { display: "grid", gap: "14px" } },
    el("div", { class: "field" }, el("label", { text: "登录账号" }), username),
    el("div", { class: "field" }, el("label", { text: "密码" }), password),
    error,
    loginBtn);
  loginPane.append(loginForm);

  const demo = el("div", { class: "demo-accounts" }, el("b", { text: "演示账号 · 点击填入" }));
  for (const [name, label] of DEMOS) {
    const btn = el("button", { type: "button" },
      el("span", { text: label }), el("span", { text: name + " / Tempo-2026!" }));
    btn.addEventListener("click", () => {
      username.value = name;
      password.value = "Tempo-2026!";
      password.focus();
    });
    demo.appendChild(btn);
  }
  loginPane.appendChild(demo);

  const regUsername = el("input", { class: "input", autocomplete: "username", placeholder: "3–24 位字母、数字或下划线", "aria-label": "注册账号", maxlength: "24" });
  const regName = el("input", { class: "input", placeholder: "成绩与分享卡上显示的名字", "aria-label": "显示姓名", maxlength: "24" });
  const regPassword = el("input", { class: "input", type: "password", autocomplete: "new-password", placeholder: "至少 8 个字符", "aria-label": "设置密码" });
  const regError = el("div", { class: "form-error", role: "alert" });
  const regBtn = el("button", { class: "btn btn--primary btn--block", type: "submit" }, icon("spark"), "创建账号并开始");
  const regForm = el("form", { style: { display: "grid", gap: "14px" } },
    el("div", { class: "field" }, el("label", { text: "登录账号 · 创建后不可修改" }), regUsername),
    el("div", { class: "field" }, el("label", { text: "显示姓名 · 可随时修改" }), regName),
    el("div", { class: "field" }, el("label", { text: "密码" }), regPassword),
    regError,
    regBtn);
  registerPane.append(regForm,
    el("p", { class: "form-note", text: "教师与管理员账号由管理员在「教室」中创建。注册即表示同意将练习成绩保存在本服务中。" }));

  const heading = el("h2", { text: tab === "login" ? "回到你的书桌。" : "从一张干净的稿纸开始。" });
  const sub = el("p", { text: tab === "login" ? "成绩、生词本与偏好都存在云端，换设备也能接着练。" : "注册学生账号，成绩会从现在开始累积。" });
  body.append(el("div", null, heading, sub), tabs, loginPane, registerPane);
  loginPane.style.display = tab === "login" ? "grid" : "none";
  registerPane.style.display = tab === "register" ? "grid" : "none";

  const dialog = showDialog({
    title: tab === "login" ? "登录 Tempo" : "注册学生账号",
    subtitle: "Tempo · 雅思打字台",
    body,
    onClose: () => document.dispatchEvent(new CustomEvent("tempo:modal-close")),
  });

  function setTab(next) {
    tab = next;
    loginTab.classList.toggle("is-active", tab === "login");
    registerTab.classList.toggle("is-active", tab === "register");
    loginPane.style.display = tab === "login" ? "grid" : "none";
    registerPane.style.display = tab === "register" ? "grid" : "none";
    heading.textContent = tab === "login" ? "回到你的书桌。" : "从一张干净的稿纸开始。";
    sub.textContent = tab === "login" ? "成绩、生词本与偏好都存在云端，换设备也能接着练。" : "注册学生账号，成绩会从现在开始累积。";
    const title = dialog.el.querySelector("#dlg-title");
    if (title) title.textContent = tab === "login" ? "登录 Tempo" : "注册学生账号";
    error.textContent = "";
    regError.textContent = "";
    (tab === "login" ? username : regUsername).focus();
  }
  loginTab.addEventListener("click", () => setTab("login"));
  registerTab.addEventListener("click", () => setTab("register"));

  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    error.textContent = "";
    if (!username.value.trim() || !password.value) {
      error.textContent = "请输入账号与密码";
      return;
    }
    setBusy(loginBtn, true, "登录中…");
    try {
      const result = await api.login(username.value.trim(), password.value);
      finishLogin(result);
    } catch (err) {
      error.textContent = err.message || "登录失败";
      password.select();
    } finally {
      setBusy(loginBtn, false);
    }
  });

  regForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    regError.textContent = "";
    if (!/^[A-Za-z0-9_]{3,24}$/.test(regUsername.value.trim())) {
      regError.textContent = "账号需为 3–24 位字母、数字或下划线";
      return;
    }
    if (!regName.value.trim()) {
      regError.textContent = "请填写显示姓名";
      return;
    }
    if (regPassword.value.length < 8) {
      regError.textContent = "密码至少 8 个字符";
      return;
    }
    setBusy(regBtn, true, "创建中…");
    try {
      const result = await api.register(regUsername.value.trim(), regName.value.trim(), regPassword.value);
      setUser(result.user);
      const me = await api.fetchMe();
      if (me.prefs) setPrefs(me.prefs, { silent: true });
      toast("账号已创建，开始第一轮练习吧", "ok");
      dialog.close();
      document.dispatchEvent(new CustomEvent("tempo:login"));
      audio.complete();
      await refreshAll();
    } catch (err) {
      regError.textContent = err.message || "注册失败";
    } finally {
      setBusy(regBtn, false);
    }
  });

  function finishLogin(result) {
    setUser(result.user);
    if (result.prefs) setPrefs(result.prefs, { silent: true });
    toast("欢迎回来，" + result.user.name, "ok");
    dialog.close();
    document.dispatchEvent(new CustomEvent("tempo:login"));
    audio.complete();
    refreshAll();
    flushQueues();
  }

  (tab === "login" ? username : regUsername).focus();
  return dialog;
}

registerAuthOpener(openAuth);
