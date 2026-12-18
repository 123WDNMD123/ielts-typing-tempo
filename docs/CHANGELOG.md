# 更新记录

## v1.2.0 · 2026-12-18

移动端适配版本（PLAN-v1.2-mobile，所有者已确认 D1–D4）。纯前端改动，无后端 API 与表结构变化；保持零第三方运行时依赖。

**视口与安全区（A）**

- viewport 增加 `interactive-widget=resizes-content`；令牌新增 `--sa-top/right/bottom/left`、`--vvh`、`--kb`、`--app-h`（`100svh` 基础 + `100dvh` 增强 + `100vh` 回退）。
- `app.js` 监听 `visualViewport` resize/scroll，写 `--vvh/--kb` 与 `html[data-keyboard]`；舞台与底部浮层以 `var(--kb)` 让位软键盘；masthead/stage/dialog/sheet/toast/dock 四边安全区。

**键盘、焦点与输入法（B；D2=保持单字符）**

- 删除失焦 30ms 抢回：焦点离开舞台即暂停计时与采样，点击输入区或「继续输入」恢复；120ms 宽限避免舞台内按钮误判。
- 新增「收起键盘」按钮（`[data-kb-close]`，仅键盘弹起时显示）；textarea 补 `lang=en` / `enterkeyhint=done` / `data-gramm=false`。
- 整词上屏/自动纠错拒绝增加可见 Toast（原仅读屏播报）；触屏设备首次进入舞台给一次性英文键盘引导。

**触控与断点（C；D1）**

- dock 仅 ≤767px；768–900px 平板保留顶部栏目。触控目标全部 ≥44×44（btn--sm / streak-chip / mode-go / demo-accounts）。
- 21 条 `:hover` 规则隔离进 `@media (hover:hover) and (pointer:fine)`；`touch-action:manipulation`；滚动区 `overscroll-behavior:contain`；320px 舞台头压缩；`.brand-sub` 级联修正；toast 避让 dock + 安全区。

**浮层与系统集成（D；D3=无 HTTPS）**

- Android 返回/历史回退只关最上层浮层或退出舞台（pushState/popstate；synthetic back 防双关；命令面板跳转用 replace 防竞态）。
- 移动端背景滚动锁（position:fixed + scrollY 还原）；`#app` inert 引用计数（舞台/面板/对话框/sheet 可嵌套）。
- 底部 sheet 改为抽屉：拖拽把手（`.sheet-grip`）下拉 >120px 或快甩 >0.5px/ms 关闭，scrim 保持可点；仅 transform 动画，动效关闭档即时落定。
- WebAudio 首次触摸/按键解锁；分享保持 Canvas 下载（无 HTTPS 不做 `navigator.share`），补「若在新标签打开，请长按图片保存」提示。

**性能、无障碍与深色（E）**

- `index.html` 增加 21 条 `modulepreload`，压平 ES 模块发现瀑布（首屏 LCP 优化）。
- 未显式选择主题时跟随 `prefers-color-scheme` 并实时监听；theme 仅在显式选择后持久化/同步；重置偏好回到跟随系统。
- masthead/stage-head 固定高度改 `min-height`（200% 动态字体不裁切）。

**QA 与工程化（F）**

- 新增 `qa/mobile.py`：6 视口 × 全链路场景，溢出/触控/键盘/断点/sheet/安全区/axe/console 断言，区分 contract-missing 与 defect，标注 manual-only 项；输出 `qa/mobile.json` 与截图。
- 新增 `.github/workflows/ci.yml`：test_core + test_api + api_inproc + audit + jscheck + node --check + py_compile（Python 3.11 / Node 20，无 pip）。
- a11y/theme/mobile 的 axe 注入改为 CDP evaluate（适配 v1.1.1 CSP `script-src 'self'`；仍从本地文件加载，绝不走 HTTP）。

**已知限制**

- 无 HTTPS（无域名）：Secure Cookie / 系统分享 / 剪贴板仍受限；分享降级为下载 + 提示。
- 真机（iOS Safari / Android Chrome）键盘、IME、TTS、旋转、200% 字体、读屏、Lighthouse/fps 为人工回归项（D6），见 `qa/mobile.json` manual-only 清单。
- PWA/离线、IME 整词放行（需服务端会话证明）推迟 v1.3。

## v1.1.1 · 2026-12-11

安全与运维加固版本，不新增功能。

**安全**

- 成绩防伪：前端只接受键盘单字符输入，拦截 `paste`/拖放整段文本；服务端按 `chars`/`secs` 复算 WPM 与准确率，超出合理范围直接拒绝，排行榜与个人最佳不再可被伪造成绩污染。
- 粘贴拦截：输入区与结算提交路径同时阻止剪贴板整段注入。
- QA 隔离：`qa/*` 默认 `BASE=http://127.0.0.1:8202`；指向 `:8200` 或非本机地址时拒绝运行（需 `TEMPO_ALLOW_PROD=1`）；`qa/flow.py` 的 `DELETE /api/records`、`DELETE /api/favs` 只有 `TEMPO_ALLOW_DESTRUCTIVE=1` 才执行，否则打印 SKIP。
- 凭据清理：移除 QA 脚本中硬编码的生产账号与口令，改为 `TEMPO_QA_*` 环境变量；仓库、文档与提交不再包含明文口令。
- `/qa` 封锁：QA 截图/结果不再写入 `app/static/qa`，静态服务对 `/qa/*` 返回 404；QA 截图默认写 `qa/shots/`（gitignore）。
- 生产 seed 关闭：systemd 单元固定 `Environment=TEMPO_SEED=0`，部署链路不再写入演示账号。
- 发布脚本恢复 TLS 证书校验（移除不安全 `ssl` context），Git Data API 发布逻辑不变。
- 部署加固：先 WAL 安全备份数据库（`.backup` → `/root/tempo-backups/`）再下载/切换代码；临时目录解包，`data/` 与 `.secrets/` 不被覆盖；解包后删除 `app/static/qa`；重启后校验 `/api/health` 版本，失败打印备份路径与回滚提示且不自动回滚数据库。

**修复**

- keep-alive：415/413/logout 等错误路径消费请求体，避免残留 JSON 污染同一连接后续请求。
- 参数校验：`/api/records?limit=abc`、`/api/teacher/records?user_id=abc` 等非法参数返回 400，不再 500 或静默兜底。
- 键盘：练习舞台 Enter/Space 与按钮激活、专注模式隐藏控件不可聚焦、路由切换后焦点回到主内容。
- 对比度：深色与自定义主题的文字/控件对比度提升到 WCAG AA。
- 监听泄漏：结算页 `MutationObserver` 与 `tempo:login` 监听在离开时清理，不再随每轮练习累积。

**文档与 QA**

- `README` 修正 API 表（`/api/records` GET/POST/DELETE、`/api/keyerrors/merge`）、测试命令（加 `qa/api_inproc.py`）、WAL 安全备份与 `TEMPO_SEED=0` 部署说明，版本改为 1.1.1。
- `docs/QA.md` 统一隔离端口为 `:8202`、补充破坏性开关说明、Lighthouse 改为移动端口径、截图清单补齐到 38 张。
- `docs/evidence/README.md` 端口与产物路径纠正；`qa/api_inproc.py` 新增 `/qa/a11y.json` 404、非法 `limit`/`user_id` 400 三条断言。

## v1.1.0 · 2026-12-06

从 ReactBits 的视效语言中挑选了 4 个与 Tempo「安静编辑桌」适配的效果，全部原生实现，无新增依赖：

1. **文字遮罩 / 错峰**：房间标题与每日一句按词/短语拆分为遮罩，从下方升起，错峰 28ms；尊重减弱动效与关闭档。
2. **数字滚动**：结算 WPM、准确率、正确字符与手记累计数字从 0 计数到终值；视觉数字对屏幕阅读器隐藏，旁边保留 `sr-only` 终值。
3. **轻微磁吸 / 弹簧**：仅「练这一句」「开始到期复习」两个主 CTA，精确指针下最大 4px 位移，触屏/减弱动效禁用。
4. **纸张台灯高光**：今日句卡片的暖光跟随指针，用 `translate3d` 移动单个光斑，不移动内容、不做 blur/glass。

同时保留 v1.0.1 的设置面板修复。该版本仍为零第三方运行时依赖。

## v1.0.1 · 2026-12-06

**修复：设置面板开合的边框/几何跳变**

- 问题：设置面板打开/关闭时，独立飞行壳使用 6px 圆角 + 通栏边框，而真实侧页是直角 + 仅左发丝线；在 1568×1045 的 HarmonyOS 浏览器上，飞行壳与真实面板交接时会看到「圆角空框 → 直角有内容」的边框跳变。
- 修复：
  - 新增 `flight--sheet` 飞行壳皮肤：无圆角、无边框、与侧页相同的纸色与阴影，落地即与真实面板边缘重合。
  - 打开时真实面板在飞行壳后方同步淡入，飞行壳在最后 28% 行程淡出，内容不再「突然出现」。
  - 关闭改为真实面板自身的 180ms `translateX` 滑出（不淡出、不生成空飞行壳），彻底消除关闭瞬间的空框残影与文字残影。
- 覆盖场景：顶栏设置入口、练习舞台内设置入口、1568×1045 桌面视口、深色主题、完整/精简/关闭三档动效。
- 版本号：`server.py` v1.0.1。

**自查**

- 全站 Playwright 回归（启动/登录/全部栏目/练习/复习/教师/管理员/移动端）
- 动效量化回归（连切、ABA、飞行几何、专注、帧预算、关闭档、减弱动效）
- axe 全表面无障碍扫描
- Lighthouse 复测
- 静态审计 + JS 语法检查
- 结果见 `docs/QA.md`。
