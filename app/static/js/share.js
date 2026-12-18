/* Share card: 1200×675 PNG rendered on a canvas.  Never contains the login
   account — only the display name the student chose. */
import { el, icon, fmtWpm, fmtDuration } from "./util.js";
import { showDialog, toast, copyText } from "./ui.js";

function cssVar(name, fallback) {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function renderCard(info) {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 675;
  const ctx = canvas.getContext("2d");
  const paper = cssVar("--sheet", "#fffdf7");
  const ink = cssVar("--ink", "#211e18");
  const muted = cssVar("--muted", "#746b5c");
  const accent = cssVar("--accent", "#bf4a2b");
  const line = cssVar("--line", "#ded4c1");
  const serif = '"Songti SC","Noto Serif SC","STSong",Georgia,serif';
  const sans = '"PingFang SC","HarmonyOS Sans SC","Microsoft YaHei",system-ui,sans-serif';

  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, 1200, 675);

  // faint desk rules
  ctx.strokeStyle = line;
  ctx.globalAlpha = 0.55;
  for (let y = 96; y < 675; y += 48) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(1200, y + 0.5);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // left margin rule
  ctx.strokeStyle = line;
  ctx.beginPath();
  ctx.moveTo(80.5, 0);
  ctx.lineTo(80.5, 675);
  ctx.stroke();

  // accent block
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, 16, 675);

  // masthead
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.arc(112, 92, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(126, 89, 30, 2);
  ctx.font = "600 25px " + serif;
  ctx.fillText("TEMPO", 172, 101);
  ctx.font = "400 15px " + sans;
  ctx.fillStyle = muted;
  ctx.fillText("雅思打字台 · IELTS TYPING DESK", 172, 127);

  ctx.textAlign = "right";
  ctx.font = "400 15px " + sans;
  ctx.fillStyle = muted;
  ctx.fillText(info.date || "", 1120, 100);
  ctx.textAlign = "left";

  // hero WPM
  ctx.fillStyle = muted;
  ctx.font = "500 14px " + sans;
  ctx.fillText("NET WPM · 净输入速度", 112, 196);
  ctx.fillStyle = ink;
  ctx.font = "600 176px " + serif;
  ctx.fillText(fmtWpm(info.wpm), 104, 358);
  const wpmWidth = ctx.measureText(fmtWpm(info.wpm)).width;
  ctx.fillStyle = muted;
  ctx.font = "400 16px " + sans;
  ctx.fillText("WPM", 112 + wpmWidth + 14, 356);

  // statement
  ctx.fillStyle = accent;
  ctx.font = "400 30px " + serif;
  ctx.fillText(info.isBest ? "刷新个人最佳。" : "把每一句，敲成自己的节奏。", 112, 424);

  // stats on the right
  const rightX = 760;
  ctx.strokeStyle = line;
  ctx.beginPath();
  ctx.moveTo(rightX - 34.5, 176);
  ctx.lineTo(rightX - 34.5, 470);
  ctx.stroke();

  const stats = [
    ["准确率", (Number(info.accuracy) || 0).toFixed(1) + "%"],
    ["用时", fmtDuration(info.secs)],
    ["连续打卡", (info.streak || 0) + " 天"],
    ["正确字符", String(info.chars || 0)],
  ];
  stats.forEach(([label, value], i) => {
    const y = 218 + i * 66;
    ctx.fillStyle = muted;
    ctx.font = "400 13px " + sans;
    ctx.fillText(label, rightX, y);
    ctx.fillStyle = ink;
    ctx.font = "600 32px " + serif;
    ctx.fillText(value, rightX, y + 33);
  });

  // bottom band
  ctx.strokeStyle = line;
  ctx.beginPath();
  ctx.moveTo(112, 510.5);
  ctx.lineTo(1120, 510.5);
  ctx.stroke();

  ctx.fillStyle = ink;
  ctx.font = "600 26px " + serif;
  ctx.fillText(info.name || "Tempo 练习者", 112, 566);
  ctx.fillStyle = muted;
  ctx.font = "400 14px " + sans;
  ctx.fillText((info.modeLabel || "练习") + (info.label ? " · " + info.label : ""), 112, 592);

  // seal
  if (info.isBest) {
    ctx.save();
    ctx.translate(1050, 570);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 50, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 43, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = accent;
    ctx.font = "600 17px " + serif;
    ctx.textAlign = "center";
    ctx.fillText("个人最佳", 0, 2);
    ctx.font = "400 10px " + sans;
    ctx.fillText("PERSONAL BEST", 0, 21);
    ctx.restore();
  } else {
    ctx.fillStyle = muted;
    ctx.font = "400 12px " + sans;
    ctx.textAlign = "right";
    ctx.fillText("tempo · 每日十分钟", 1120, 588);
    ctx.textAlign = "left";
  }

  ctx.fillStyle = muted;
  ctx.font = "400 12px " + sans;
  ctx.fillText("以节奏取胜 · 不在登录账号中暴露身份", 112, 636);
  ctx.textAlign = "right";
  ctx.fillText("TEMPO STUDY", 1120, 636);
  return canvas;
}

export function shareText(info) {
  return [
    "Tempo · 雅思打字台",
    `${info.name || "练习者"}｜WPM ${fmtWpm(info.wpm)}｜准确率 ${(Number(info.accuracy) || 0).toFixed(1)}%｜用时 ${fmtDuration(info.secs)}`,
    `连续打卡 ${info.streak || 0} 天${info.isBest ? "｜刷新个人最佳" : ""}`,
  ].join("\n");
}

export function openShare(info) {
  const canvas = renderCard(info);
  canvas.className = "share-preview";
  canvas.setAttribute("aria-label", "分享卡预览：包含昵称、WPM、准确率、用时与连续打卡，不包含登录账号");
  const download = el("button", { class: "btn btn--primary", type: "button" }, icon("download"), "下载 PNG");
  download.addEventListener("click", () => {
    canvas.toBlob((blob) => {
      if (!blob) {
        toast("浏览器未能生成图片", "err");
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = el("a", { href: url, download: "tempo-share.png" });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 3000);
      /* v1.2 D3 (no HTTPS): system share is unavailable in an insecure
         context; keep the download path and tell iOS users how to save when
         the browser opens the image in a new tab instead. */
      toast("分享卡已下载；若在新标签打开，请长按图片保存", "ok");
    }, "image/png");
  });
  const copy = el("button", { class: "btn", type: "button" }, icon("copy"), "复制文字");
  copy.addEventListener("click", async () => {
    const ok = await copyText(shareText(info));
    toast(ok ? "成绩文字已复制" : "复制失败，请手动选择", ok ? "ok" : "err");
  });
  const dialog = showDialog({
    title: "生成分享卡",
    subtitle: "1200 × 675 PNG · 不暴露登录账号",
    wide: true,
    body: el("div", null, canvas),
    foot: el("div", { class: "flex gap-2" }, copy, download),
  });
  return dialog;
}
