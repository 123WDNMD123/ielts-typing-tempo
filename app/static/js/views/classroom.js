/* 教室 · the teacher's class view and the administrator's account ledger. */
import { el, icon, fmtWpm, fmtInt, formatAccuracy, fmtDate } from "../util.js";
import { state, isAdmin, isStaff } from "../store.js";
import { roomHead, emptyState, loadingState, recordRows } from "../parts.js";
import * as api from "../api.js";
import { showDialog, setBusy, toast as uiToast, confirmAction } from "../ui.js";
import motion from "../motion.js";

const ROLE_LABEL = { student: "学生", teacher: "教师", admin: "管理员" };

function rolePicker(initial) {
  let value = initial || "student";
  const wrap = el("div", { class: "seg", role: "group", "aria-label": "角色" });
  [["student", "学生"], ["teacher", "教师"], ["admin", "管理员"]].forEach(([key, label]) => {
    const btn = el("button", { type: "button", text: label, "aria-pressed": key === value ? "true" : "false" });
    btn.addEventListener("click", () => {
      value = key;
      Array.from(wrap.children).forEach((node) => node.setAttribute("aria-pressed", "false"));
      btn.setAttribute("aria-pressed", "true");
    });
    wrap.appendChild(btn);
  });
  return { el: wrap, get: () => value };
}


export function renderClassroom(ctx) {
  if (!isStaff()) {
    const room = el("div", { class: "room" });
    room.append(roomHead({ eyebrow: "教室 · Classroom", title: "只有教师与管理员可以进入教室。", lede: "学生账号不显示这个入口。" }),
      emptyState("没有访问权限", "请使用教师或管理员账号登录。"));
    return room;
  }
  const room = el("div", { class: "room" });
  room.appendChild(roomHead({
    eyebrow: "教室 · Classroom",
    title: isAdmin() ? "班级与账号，一起看。": "全班的手感，一眼看到。",
    lede: "成绩按账号严格隔离；同名学生的登录账号会在名字下方标出，不会串数据。",
    folio: "06",
    folioLabel: "教室",
  }));

  let tab = "class";
  const tabsHost = el("div", { class: "seg", role: "tablist", "aria-label": "教室视图", style: { marginBottom: "22px" } });
  const classTab = el("button", { type: "button", role: "tab", text: "班级表现", "aria-selected": "true" });
  tabsHost.appendChild(classTab);
  let usersTab = null;
  if (isAdmin()) {
    usersTab = el("button", { type: "button", role: "tab", text: "账号管理", "aria-selected": "false" });
    tabsHost.appendChild(usersTab);
  }
  room.appendChild(tabsHost);

  const bodyHost = el("div");
  room.appendChild(bodyHost);
  let students = [];
  let leaderboard = [];
  let users = [];

  classTab.addEventListener("click", () => setTab("class"));
  if (usersTab) usersTab.addEventListener("click", () => setTab("users"));

  function setTab(next) {
    tab = next;
    classTab.setAttribute("aria-selected", next === "class" ? "true" : "false");
    if (usersTab) usersTab.setAttribute("aria-selected", next === "users" ? "true" : "false");
    draw();
  }

  function draw() {
    if (tab === "users" && isAdmin()) drawUsers();
    else drawClass();
  }

  async function load() {
    bodyHost.replaceChildren(loadingState("正在读取班级数据…"));
    try {
      const data = await api.fetchTeacherStudents();
      students = data.students || [];
      leaderboard = data.leaderboard || [];
      if (isAdmin()) {
        const adminData = await api.fetchAdminUsers();
        users = adminData.users || [];
      }
      draw();
    } catch (err) {
      bodyHost.replaceChildren(el("div", { class: "error-box", text: err.message }));
    }
  }

  function drawClass() {
    const active = students.filter((s) => s.active7).length;
    const best = students.reduce((max, s) => Math.max(max, Number(s.best_wpm) || 0), 0);
    const avg = students.length
      ? students.reduce((sum, s) => sum + (Number(s.avg_acc) || 0), 0) / students.length
      : 0;
    const sessions = students.reduce((sum, s) => sum + (Number(s.n) || 0), 0);
    const strip = el("div", { class: "summary-strip", "data-stagger": "" },
      el("div", { class: "summary-cell" }, el("b", { text: String(students.length) }), el("span", { text: "学生账号" })),
      el("div", { class: "summary-cell" }, el("b", { text: String(active) }), el("span", { text: "近 7 天活跃" })),
      el("div", { class: "summary-cell" }, el("b", { text: fmtWpm(best) }), el("span", { text: "全班最佳 WPM" })),
      el("div", { class: "summary-cell" }, el("b", { text: formatAccuracy(avg) }), el("span", { text: "平均准确率" })));

    const rankPanel = el("section", { class: "panel" },
      el("div", { class: "panel-head" },
        el("h2", { text: "班级排行 · 最佳 WPM" }),
        el("span", { class: "chip chip--ghost", text: `${fmtInt(sessions)} 轮练习` })),
      leaderboard.length
        ? el("div", null, leaderboard.slice(0, 20).map((row, index) => el("div", { class: "rank-row" },
          el("span", { class: "rank-no", text: String(index + 1).padStart(2, "0") }),
          el("span", { class: "rank-name" },
            el("b", { text: row.name }),
            el("span", { text: "@" + row.username })),
          el("span", { class: "rank-wpm", text: fmtWpm(row.best) }),
          el("span", { class: "rank-acc", text: formatAccuracy(row.acc) }))))
        : emptyState("还没有班级成绩", "等第一位学生完成练习后，排行榜会自动出现。"));

    const listPanel = el("section", { class: "panel", style: { marginTop: "24px" } },
      el("div", { class: "panel-head" },
        el("h2", { text: "学生明细" }),
        el("span", { class: "chip chip--ghost", text: "点击查看个人记录" })),
      students.length
        ? el("div", null, students.map((student) => {
          const row = el("button", { class: "student-row" + (student.disabled ? " is-disabled" : ""), type: "button" },
            el("span", { class: "s-name" }, student.name + (student.disabled ? "（已停用）" : ""),
              el("span", { text: "@" + student.username })),
            el("span", { class: "s-stat" }, el("b", { text: fmtWpm(student.best_wpm) }), el("small", { text: "最佳 WPM" })),
            el("span", { class: "s-stat" }, el("b", { text: formatAccuracy(student.avg_acc) }), el("small", { text: "平均准确率" })),
            el("span", { class: "s-stat" }, el("b", { text: student.active7 ? "活跃" : "沉寂" }), el("small", { text: student.last_ts ? "最后 " + fmtDate(student.last_ts) : "尚未练习" })));
          row.addEventListener("click", () => openStudent(student));
          return row;
        }))
        : emptyState("还没有学生账号", "管理员创建学生后，这里会出现明细。"));

    bodyHost.replaceChildren(el("div", null,
      strip,
      el("div", { class: "class-grid" }, rankPanel, el("div", null,
        el("section", { class: "panel", style: { padding: "20px" } },
          el("div", { class: "label", text: "导出与说明" }),
          el("p", { class: "muted", style: { fontSize: "12.5px", margin: "8px 0 14px" }, text: "CSV 含全部账号的练习明细，导出时会自动转义公式前缀，防止表格注入。" }),
          isAdmin()
            ? el("button", { class: "btn btn--sm", type: "button", on: { click: exportCsv } }, icon("download"), "导出成绩 CSV")
            : el("button", { class: "btn btn--sm", type: "button", disabled: true }, "仅管理员可导出"),
          el("p", { class: "muted", style: { fontSize: "11px", marginTop: "12px" }, text: "教师可查看全班记录；账号创建、停用、重置密码由管理员完成。" })))),
      listPanel));
    motion.enterStagger(bodyHost);
  }

  function drawUsers() {
    const createBtn = el("button", { class: "btn btn--primary btn--sm", type: "button" }, icon("plus"), "创建账号");
    const exportBtn = el("button", { class: "btn btn--sm", type: "button" }, icon("download"), "导出 CSV");
    const panel = el("section", { class: "panel" },
      el("div", { class: "panel-head" },
        el("div", null,
          el("h2", { text: "账号管理" }),
          el("p", { class: "muted", style: { fontSize: "11.5px", marginTop: "2px" }, text: "学生自助注册；教师与管理员账号只能在这里创建。" })),
        el("div", { class: "flex gap-2" }, exportBtn, createBtn)),
      el("div", { class: "table-wrap" },
        el("table", { class: "records-table" },
          el("thead", null, el("tr", null,
            el("th", { text: "姓名 / 账号" }), el("th", { text: "角色" }), el("th", { text: "状态" }),
            el("th", { text: "创建时间" }), el("th", { text: "操作" }))),
          el("tbody", null, users.map((user) => el("tr", null,
            el("td", null, el("b", { text: user.name }), el("div", { class: "muted", text: "@" + user.username })),
            el("td", null, el("span", { class: "chip chip--ghost", text: ROLE_LABEL[user.role] || user.role })),
            el("td", null, el("span", { class: "chip " + (user.disabled ? "chip--err" : "chip--ok"), text: user.disabled ? "停用" : "正常" })),
            el("td", { class: "muted", text: fmtDate(user.createdAt) }),
            el("td", null, el("div", { class: "flex gap-2" },
              el("button", { class: "btn btn--sm btn--ghost", type: "button", text: "编辑", on: { click: () => openUser(user) } }),
              user.id === state.user.id ? el("span", { class: "chip chip--ghost", text: "当前账号" }) : null))))))));
    bodyHost.replaceChildren(el("div", { class: "class-grid" }, panel, el("section", { class: "panel", style: { padding: "20px" } },
      el("div", { class: "label", text: "账号规则" }),
      el("p", { class: "muted", style: { fontSize: "12.5px", marginTop: "10px" }, text: "登录账号创建后不可修改；显示姓名可改。密码以 PBKDF2-SHA256 哈希存储，管理员重置后旧登录态立即失效。" }),
      el("p", { class: "muted", style: { fontSize: "12.5px", marginTop: "8px" }, text: "停用账号会立即清除其登录状态，但不会删除成绩与生词本。" }),
      el("p", { class: "muted", style: { fontSize: "12.5px", marginTop: "8px" }, text: "删除账号会同时删除该账号的成绩、收藏与偏好，且不可恢复。" }),
      el("div", { class: "notice", style: { marginTop: "16px" }, text: "演示账号：student01 / teacher01 / admin01，密码 Tempo-2026!。上线后请及时修改。" }))));
    createBtn.addEventListener("click", openCreateUser);
    exportBtn.addEventListener("click", exportCsv);
  }

  async function openStudent(student) {
    const dialog = showDialog({
      title: student.name + " · @" + student.username,
      subtitle: "个人成绩与最近记录",
      wide: true,
      body: loadingState("正在读取个人记录…"),
    });
    try {
      const data = await api.fetchTeacherRecords(student.id);
      const summary = data.summary;
      const total = summary.total || {};
      const content = el("div", { style: { display: "grid", gap: "18px" } },
        el("div", { class: "summary-strip", style: { margin: 0 } },
          el("div", { class: "summary-cell" }, el("b", { text: String(total.sessions || 0) }), el("span", { text: "练习轮次" })),
          el("div", { class: "summary-cell" }, el("b", { text: fmtWpm(total.bestWpm || 0) }), el("span", { text: "最佳 WPM" })),
          el("div", { class: "summary-cell" }, el("b", { text: formatAccuracy(total.avgAcc || 0) }), el("span", { text: "平均准确率" })),
          el("div", { class: "summary-cell" }, el("b", { text: String(summary.streak.current) }), el("span", { text: "连续打卡" }))),
        recordRows(data.records || [], { labelFn: (mode) => ({ daily: "词汇", sentence: "每日一句", speed: "速度", course: "课程", corpus: "语料" }[mode] || mode) }));
      dialog.body.replaceChildren(content);
    } catch (err) {
      dialog.body.replaceChildren(el("div", { class: "error-box", text: err.message }));
    }
  }

  function openCreateUser() {
    const username = el("input", { class: "input", placeholder: "3–24 位字母、数字或下划线", "aria-label": "登录账号" });
    const name = el("input", { class: "input", placeholder: "成绩展示用姓名", "aria-label": "显示姓名" });
    const password = el("input", { class: "input", type: "password", placeholder: "至少 8 个字符", "aria-label": "初始密码" });
    const roleSelect = rolePicker("student");
    const error = el("div", { class: "form-error", role: "alert" });
    const submit = el("button", { class: "btn btn--primary", type: "button", text: "创建账号" });
    const dialog = showDialog({
      title: "创建账号",
      subtitle: "学生、教师与管理员都由这里创建",
      body: el("div", { style: { display: "grid", gap: "14px" } },
        el("div", { class: "field" }, el("label", { text: "登录账号" }), username),
        el("div", { class: "field" }, el("label", { text: "显示姓名" }), name),
        el("div", { class: "field" }, el("label", { text: "初始密码" }), password),
        el("div", { class: "field" }, el("label", { text: "角色" }), roleSelect.el),
        error),
      foot: submit,
    });
    submit.addEventListener("click", async () => {
      setBusy(submit, true, "创建中…");
      error.textContent = "";
      try {
        await api.createAdminUser({
          username: username.value.trim(),
          name: name.value.trim(),
          password: password.value,
          role: roleSelect.get(),
        });
        dialog.close();
        uiToast("账号已创建", "ok");
        await load();
      } catch (err) {
        error.textContent = err.message;
      } finally {
        setBusy(submit, false);
      }
    });
  }

  function openUser(user) {
    const name = el("input", { class: "input", value: user.name, "aria-label": "显示姓名" });
    const roleSelect = rolePicker(user.role);
    const disabled = el("input", { type: "checkbox", checked: Boolean(user.disabled) });
    const password = el("input", { class: "input", type: "password", placeholder: "留空则不重置", "aria-label": "重置密码" });
    const error = el("div", { class: "form-error", role: "alert" });
    const save = el("button", { class: "btn btn--primary", type: "button", text: "保存修改" });
    const del = el("button", { class: "btn btn--danger", type: "button", text: "删除账号" });
    const dialog = showDialog({
      title: "编辑 @" + user.username,
      subtitle: "登录账号不可修改",
      body: el("div", { style: { display: "grid", gap: "14px" } },
        el("div", { class: "field" }, el("label", { text: "显示姓名" }), name),
        el("div", { class: "field" }, el("label", { text: "角色" }), roleSelect.el),
        el("label", { class: "switch" }, disabled, el("span", { class: "track" }), el("span", { class: "switch-label", text: "停用该账号" })),
        el("div", { class: "field" }, el("label", { text: "重置密码" }), password),
        error),
      foot: el("div", { class: "flex gap-2", style: { justifyContent: "space-between", width: "100%" } },
        del, el("div", { class: "flex gap-2" }, el("button", { class: "btn", type: "button", text: "取消", on: { click: () => dialog.close() } }), save)),
    });
    save.addEventListener("click", async () => {
      setBusy(save, true, "保存中…");
      error.textContent = "";
      try {
        const patch = { name: name.value.trim(), role: roleSelect.get(), disabled: disabled.checked };
        if (password.value) patch.password = password.value;
        await api.updateAdminUser(user.id, patch);
        dialog.close();
        uiToast("账号已更新", "ok");
        await load();
      } catch (err) {
        error.textContent = err.message;
      } finally {
        setBusy(save, false);
      }
    });
    del.addEventListener("click", async () => {
      const ok = await confirmAction({
        title: "删除 @" + user.username + "？",
        message: "该账号的全部成绩、收藏、偏好与错键统计都会被删除，且无法恢复。",
        confirmText: "永久删除",
        danger: true,
      });
      if (!ok) return;
      try {
        await api.deleteAdminUser(user.id);
        dialog.close();
        uiToast("账号已删除", "ok");
        await load();
      } catch (err) {
        error.textContent = err.message;
      }
    });
  }

  function exportCsv() {
    const a = el("a", { href: "/api/admin/export", download: "" });
    document.body.appendChild(a);
    a.click();
    a.remove();
    uiToast("正在导出成绩 CSV", "ok");
  }

  load();
  return room;
}
