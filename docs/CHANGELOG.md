# 更新记录

## v1.3.0 · 2026-12-18

「纸墨丝滑版」——界面与动效更高级、更丝滑。四个更新点，纯前端改动，无后端 API 与表结构变化；保持零第三方运行时依赖。严守 DESIGN/MOTION 红线（单一动画引擎、只动 transform/opacity、令牌唯一真源、关闭档停 JS 循环、纸墨气质）。

**更新点一 · 消灭等待感（本地优先 + 预取 + 骨架屏）**

- `data.js` 新增按用户 ID 隔离的内存缓存（records/summary/reviewState/keyErrors 各带 fetchedAt），镜像到 sessionStorage（成绩明细只进 sessionStorage，不进 localStorage）；导出 `prefetch/getCached/isStale/hydrateCache/clearCache`；登出清空、切换账号不串数据。
- `boot()` 不再串行等待 5 个接口：首屏用缓存即时渲染，后台刷新。
- 各房间本地优先：有缓存立即渲染（`window.__tempoMetrics.renderFromCache`，1440×900 下 0.5–3.5ms），无缓存渲染纸色骨架（opacity 脉动，关闭档静态）；后台刷新只在新数据到达时同层轻量补丁，不整页重绘。
- 导航预取：精确指针 pointerenter 150ms 触发、离开取消；触屏 pointerdown 即预取；同路由 10s 去重。
- 契约 A–D（qa/flow.py）：二次进入从缓存渲染 <16ms；预取后切换 0 新请求；缓存→刷新单层且 CLS<0.005；骨架→内容零偏移。

**更新点二 · 共享元素过渡（房间 → 舞台连续变形）**

- `motion.js` 新增 `morph(from, toEl, options)` 与 `cancelMorph()`：复用 flyTo 几何，`.flight--morph` 壳只装色块/边框绝不装文字，代际可打断，关闭档跳过。
- 素材馆 work-row 点击捕获卡片矩形 → `openSession(config, {fromRect})`；舞台 type-area 从源矩形 morph 到最终位置（420ms），kicker/HUD/foot 落定后 0/80/140ms 错峰淡入。
- 结算 `.result-wpm` 从 scale(0.9)+opacity 长出到 scale(1)，配合现有计数（sr-only 终值不变）。
- 返回恢复离开时的 scrollY；刚练过的行「已完成」状态点以 220ms 朱砂落印（scale 0.6→1+opacity）。
- 契约 E–I（qa/motion.py）：首帧/落定帧与源/目标矩形误差≤2px（实测 0）；壳无文字；50% Esc 300ms 内壳清零无残留；关闭档点击→舞台 <50ms（实测 47.6ms）且壳恒 0；返回 scrollY ±2px（实测 240=240）+已完成标记。

**更新点三 · 打字区落墨、印章与节奏线**

- `typing.js` 新增 `onCharState` 回调（正确/错误字符索引）。
- 落墨：刚输入字符 `.is-inked` 70ms scale(0.96→1)+opacity（CSS keyframe，animationend 移除）；节流 12/s，任意时刻 is-inked≤1。
- 错误微颤：当前字符 WAAPI translateX(±2px) 80ms，与 audio.error() 同步；关闭档只染色。
- 印章仪式（仅刷新个人最佳）：`.result-badge` scale(1.25→1)+box-shadow 短促扩散 220ms+现有三音上行；非最佳保持简洁入场。
- 节奏呼吸线：`.rhythm-line` 1px，按最近 8 次按键间隔方差呈现 opacity 0.15–0.45、以真实平均间隔为周期 scaleX 呼吸；接入 motion 单一 rAF，暂停/失焦/结算淡出，页面隐藏即停，关闭档 display:none。
- 契约 J–N（qa/effects_audit.py）：20 字符 is-inked 10–20 次（实测 20）且并发≤1；错误 translateX<100ms（实测 80ms）；最佳 badge 含 scale 动画、非最佳 0；节奏线打字 opacity>0.1、暂停 1s 归 0、隐藏 rAF 停；reduced-motion 下动画节点 0 且功能正常。

**更新点四 · 纸墨材质与深色打磨**

- `tokens.css` 新增 `--paper-grain`（SVG feTurbulence 噪点 data URI ≤300B，opacity 0.035）、`--ink-dim`（浅 #5a5347 / 深 #c2b8a6）；深色 `--line` 透明度降 40%、阴影 blur×1.4 不透明度降低。
- 纸纹仅用于交互卡片（今日一句卡、hover 的 mode-row、舞台 type-area），静态材质不做全页纸纹。
- 深色以明度分层（--sheet-raised）替代硬边框；次级正文用 --ink-dim；对比度≥4.5:1。
- 墨线跟随导航：共享 `.room-ink` 一条，FLIP（translateX+scaleX）在栏目间滑动 260ms 带 4px 过冲（cubic-bezier，非 JS 弹簧），关闭档瞬移；aria-current 语义与焦点顺序不变。
- 字体层级：≥30px 中文标题 letter-spacing .02em / line-height 1.25；等宽数字 tabular-nums。
- 契约 O–R（qa/theme.py + a11y.py）：浅/深 color-contrast 0；深色卡片边框透明度更低、阴影 blur≥浅色×1.3；墨线恒 1 节点、几何误差≤1px、260ms 后动画 0；纸纹仅在交互卡片、静态无 feTurbulence 重绘。

**质量**

- ECS 隔离回归全绿：smoke 12、flow 15、motion 14、a11y 13、share 3、theme 4、settings 6、effects 14；mobile 矩阵 261/261（v1.2 零回归）。契约 A–R 全部通过。
- Lighthouse 移动端 97/100/100/100（CLS 0.005、TBT 0、LCP 2.58s）。
- 无浏览器门禁：test_core 33、test_api 20、api_inproc 66、audit、esprima/node --check 21 全过。

**已知限制**

- LCP 由 v1.2 的 2.47s 微升至 2.58s（纸纹 SVG 解码），性能分仍 97；后续可将纸纹改为预解码纹理进一步优化。
- 真机人工项（iOS/Android 键盘、TTS、旋转、200% 字体、读屏、真机 Lighthouse/fps）仍待所有者设备配合（沿用 v1.2 D6）。
- 无 HTTPS（无域名）：系统分享/剪贴板受限，分享降级为下载+提示。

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
