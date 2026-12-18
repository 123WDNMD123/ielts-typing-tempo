# Tempo v1.2 规划 · 移动端适配优化

- 日期：2026-12-11
- 基线：v1.1.1（生产已上线）
- 状态：**已确认开工**（2026-12-18 所有者确认直接做 v1.2；决策记录见 §11）
- 关联：[DESIGN](DESIGN.md) · [QA](QA.md) · [CHANGELOG](CHANGELOG.md) · [TAKEOVER](TAKEOVER-2026-12-11.md)

---

## 0. 结论摘要

v1.1.1 的移动端有可用基础：900px 以下 dock、620px 以下底部浮层、44px 触控规范、触屏禁用精确指针特效、`prefers-reduced-motion`、IPA 字体本地化，移动 Lighthouse 95/100/100/100。

但**只验到 Chromium 390×844**，真机关键链路没有闭环：

- 软键盘弹起后舞台/光标/CTA 的可见性没有处理（全仓无 `visualViewport`）；
- 安全区只有 dock 一处，iPhone home 区/横屏刘海会压住浮层按钮；
- IME 整词上屏与移动键盘自动纠错被 v1.1.1 的单字符策略丢弃，缺少可见反馈；
- 浮层没有 Android 返回键、下拉关闭、背景滚动锁；
- 触控目标仍有 34px、toast 压 dock、iOS 输入框 14.5px 触发聚焦缩放；
- 320/360/768/横屏、iOS Safari、Android Chrome、读屏均未进测试矩阵。

**v1.2 目标**：从「桌面缩小的移动版」收口为**可上真机的移动端**，同时不破坏现有桌面体验与成绩防伪。建议 **12 个开发日**（单人；用并行代理可压到 5–7 个日历日），发布 **v1.2.0**。

---

## 1. 现状证据（v1.1.1）

| 维度 | 现状 | 证据 |
|---|---|---|
| 断点 | 1040/900/620/380；≤900 隐藏顶部栏目、显示 dock | `app.css:1580-1655` |
| 视口 | `viewport-fit=cover`；`body/app` 用 `100vh`，浮层用 `86vh/92vh/52vh`，无 `dvh/svh` | `index.html:5`、`app.css:13,118,1042,1168,1626` |
| 安全区 | 仅 dock 使用 `env(safe-area-inset-bottom/left)` | `app.css:1239` |
| 软键盘 | 舞台 `position:fixed; inset:0`；输入框进入即聚焦，失焦 30ms 抢回；无 `visualViewport` | `app.css:1263`、`session.js:251,271-279,1067-1069` |
| 输入法 | textarea 已设 `autocapitalize/autocorrect/spellcheck` off；`compositionend` 只收 1 字 | `session.js:210-217,663-712` |
| 浮层 | ≤620 底部 sheet；无下拉关闭、无 Android 返回、未锁 body 滚动；仍写 Esc | `app.css:1626-1632`、`ui.js:140-264`、`session.js:228` |
| 触控 | 多数 44px；`.btn--sm`/`.streak-chip` 34px、`.mode-go` 40px；hover 样式未隔离 | `app.css:217,389,1621,1746-1762` |
| Toast | ≤900 时 `bottom:84px`，dock 实高约 98px，重叠约 14px | `app.css:1591,1239` |
| 分享 | 仅 canvas → `a[download]`；无 `navigator.share`，iOS 常开新标签 | `share.js:175-206` |
| 测试 | Chromium 390×844 + Lighthouse 移动端；无真机/320/360/768/横屏/读屏 | `qa/smoke.py:121-139`、`qa/a11y.py:111-116`、`QA.md:190` |
| 性能 | 移动 Lighthouse LCP 2.7s（首屏等 `/api/boot`），其余 95+ | `docs/evidence/lighthouse.json` |

---

## 2. 目标与非目标

### 2.1 目标（v1.2.0）

1. **真机可用**：iPhone（含刘海/home 区）与 Android Chrome 上，核心链路「登录 → 选练习 → 打字 → 结算 → 复习」可完成。
2. **键盘闭环**：软键盘弹起/收起时，当前字符、输入区与主 CTA 不被遮挡；可主动收起键盘。
3. **输入法可用且不破防**：整词上屏/自动纠错有明确反馈，不产生假成绩；英文键盘默认设置引导到位。
4. **触控与浮层**：可见控件 ≥44×44；底部 sheet 可下拉关闭；Android 返回只关最上层；背景滚动锁定。
5. **安全区与视口**：四边 safe-area 完整；地址栏伸缩不跳版；320–768 与横屏零横向溢出。
6. **测试进 CI**：设备矩阵、溢出/触控/键盘/axe 断言可重复；补真机清单与证据。

### 2.2 非目标（v1.2 不做）

- 不做平板专属双栏/侧栏布局（768–1024 只做「顶部栏目 + 单/双栏」的既有收口）。
- 不做 PWA 安装/离线缓存/推送（放 v1.3 评估）。
- 不做手势导航重写（保留 dock；只补返回键与 sheet 手势）。
- 不放开单字符策略（见决策 D2；服务端会话级防伪是 v1.3 议题）。
- 不改产品视觉语言与信息架构（仍是「书桌/房间」，不套移动 App 模板）。

---

## 3. 工作流与任务拆分

### A. 视口与安全区（P0，1.5 天）

- 引入 `--sa-top/right/bottom/left` 与 `100svh/100dvh` 回退变量（不支持 dvh 的浏览器落回 `100vh`）。
- 替换 `body/app` 与 dialog/sheet/palette 的 `vh`；`interactive-widget=resizes-content` 加入 viewport（Android Chrome 生效，iOS 忽略）。
- 四边安全区：masthead 顶部、stage-head、dialog-foot、sheet-foot、toast、dock 右/左、横屏刘海。
- 视口变化监听：`visualViewport.resize/scroll` 写 `--vvh/--kb` 与 `html[data-keyboard]`；禁止在 resize 中触发布局抖动。
- 验收对象：`index.html`、`app.css`、`ui.js`、`app.js`。

### B. 软键盘、焦点与输入法（P0，2.5 天）

- 舞台键盘态：`data-keyboard="open|closed"`；打字区让位（底部 padding = 键盘高度），当前字符/输入区/主 CTA 始终可见；提供「收起键盘」按钮（`input.blur()`）。
- 焦点策略：进入舞台只聚焦一次；**删除失焦 30ms 抢回**（`session.js:271-279`），改为用户点击输入区/主动唤回；失焦即暂停计时与采样。
- textarea 属性补齐：`lang="en"`、`autocomplete="off"`、`enterkeyhint="done"`、`data-gramm="false"`；保留 `autocorrect/autocapitalize/spellcheck` off。
- **IME/自动纠错决策（D2）**：
  - 推荐 A：保持「只接受单字符 + 组合输入逐字提交」；多字符（含 `insertReplacementText`、整词上屏）→ 不写引擎、Toast/`aria-live` 明示「移动端请逐字输入或关闭自动纠错」，并在第一次进入舞台时给英文键盘引导。
  - 备选 B（v1.3）：允许 IME 整词，由服务端增加节奏/会话证明；成本高，不建议 v1.2 做。
- 中文输入法提示：明确「练习文本为英文」，组合输入中不误清屏、不重复计数；补 composition 测试。
- 验收：iOS Safari / Android Chrome 真机各 1 次核心链路录屏。

### C. 触控、导航与断点（P1，2 天）

- 触控目标：`.btn--sm`、`.streak-chip`（或移除小尺寸）、`.mode-go`、`.demo-accounts button`、chip/seg 全部 ≥44；用脚本遍历可见可点元素断言。
- hover 隔离：所有 `:hover` 规则包进 `@media (hover:hover) and (pointer:fine)`；触屏避免 sticky hover。
- `touch-action: manipulation`（按钮/链接）、`overscroll-behavior: contain`（sheet/palette/stage 滚动区）。
- 断点复核：建议 dock 只在 **≤767px** 出现，768–900 保留顶部栏目（iPad 竖屏更像“桌面”）；320px 舞台头不再 4×44 + nowrap 挤压。
- 修正级联冲突：`.brand-sub` 在 `1611` 与 `1756` 互相覆盖；390 截图仍显示副标题，需在 620 以下真正隐藏。
- Toast：`bottom: calc(84px + env(safe-area-inset-bottom))`，且不挡 dock 点击。

### D. 浮层、系统集成与分享（P1，2 天）

- 底部 sheet：顶部拖拽把手 + pointer 拖拽关闭（阈值/速度）、点 scrim 关闭、Esc 桌面保留。
- Android 返回：打开浮层/舞台时 `history.pushState`，`popstate` 只关闭最上层；关闭后回退历史不留脏记录。
- 背景滚动锁：`position:fixed` + 记录 scrollY + 关闭还原；iOS 用 `overscroll-behavior` 抑制回弹。
- 嵌套浮层：读屏背景 `inert`；焦点陷阱在移动端仍生效；关闭后归还触发元素。
- iOS 分享/下载：先补 **HTTPS 前置**（属于发布依赖）；有 `navigator.canShare({files})` 时用系统分享，否则保留下载并明确提示「已在新标签打开，长按保存」。无 HTTPS 不承诺 Web Share/剪贴板。
- 音频/TTS：首次触摸解锁 `AudioContext`；TTS 无可用语音时保留音标/释义与提示。

### E. 性能、无障碍与深色（P1，1.5 天）

- 首屏 LCP：boot 与 `/api/boot` 串行 → 骨架/内联关键样式/预取；目标移动 LCP <2.5s（中端真机 + 4G 模拟）。
- 移动栈：转场/台灯/计数在触屏禁用或降档；舞台打字期间无长任务。
- 无障碍：补移动端 axe 面（stage/sheet/dialog/auth）；VoiceOver/TalkBack 走核心流程；动态字体 200% 不裁切。
- 深色：无保存偏好时跟随 `prefers-color-scheme`，减少夜间白闪（可作为 P2 单独开关）。
- 固定 56/64px 头部在字体放大下的压缩策略。

### F. QA 基础设施与证据（P1，2 天）

- 新增 `qa/mobile.py`（Playwright）：
  - 设备矩阵：320×568（SE）、360×740、390×844、414×896、768×1024、横屏 844×390；
  - 断言：横向溢出 ≤1px、可见可点元素 ≥44×44、键盘态下 caret/CTA 可见、sheet 下拉/返回关闭、safe-area ROI、axe（stage/sheet）、页面错误 0；
  - 截图：`qa/shots/mobile-*.png`；结果 JSON。
- 接入 CI（单测 + api_inproc + audit + node check + mobile 套件；浏览器套件可只在发版跑）。
- 真机清单（人工）：iPhone（Safari，iOS 16/17+）、Android Chrome（中端机）、iPad 竖/横；记录系统键盘、TTS、分享、深色。
- 更新 `docs/QA.md`、`docs/DESIGN.md` §6、`docs/CHANGELOG.md` v1.2.0 与证据图。

---

## 4. 里程碑与排期（单人 12 天；代理并行 5–7 天）

| 里程碑 | 内容 | 产出 | 工期 |
|---|---|---|---|
| M0 基线与原型 | 现状 demo grid、复现脚本、safe-area/键盘原型 | 原型页 + 测试矩阵骨架 | 2 天 |
| M1 布局与输入 | A 视口/安全区 + B 键盘/IME + C 触控/断点 | 可上真机的核心打字链路 | 4 天 |
| M2 浮层与系统 | D 浮层/返回/滚动锁 + 分享/音频 + E 性能/深色 | 完整移动体验 | 3 天 |
| M3 回归与发布 | F 设备矩阵 + 真机回归 + 证据 + 文档 + v1.2.0 | QA 报告、截图、Release | 3 天 |

依赖关系：M1 的 B 依赖 D2 决策；M2 的分享依赖 HTTPS 就绪；M3 依赖 M1/M2 合并。

---

## 5. 验收标准（全部可量化）

1. 320/360/390/414/768 与横屏 844×390：**横向溢出 = 0px**；无内容被 dock 永久遮挡。
2. 所有可见按钮/链接/输入控件：**命中区 ≥44×44**（脚本遍历，允许间距补偿）。
3. 输入聚焦：页面 **不缩放**（`visualViewport.scale=1`），输入框字号 ≥16px；键盘弹起时当前字符与主 CTA **100% 在可视区**；可一键收起键盘。
4. 安全区：iPhone 刘海 + 34px home 区下，masthead/stage-head/dialog-foot/sheet-foot/toast 均不压内容；横屏左右 inset 生效。
5. Android 返回：只关闭最上层浮层/退出舞台，路由与数据不丢；sheet 支持下拉关闭；背景滚动锁定，关闭后恢复位置。
6. IME：整词上屏/自动纠错**不写引擎、不计成绩**，有可见反馈；正常逐字英文输入、退格、标点跳过、大小写不受影响。
7. 移动 Lighthouse：Performance ≥90（目标 95）、Accessibility 100、CLS <0.1、LCP <2.5s（中端真机/4G 模拟）。
8. 中端 Android 真机舞台打字 ≥55fps，无 >100ms 长任务；转场无白屏/残影。
9. axe：mobile today / stage / sheet / dialog / auth **0 serious/critical**；VoiceOver 或 TalkBack 可完成登录→练一句→结算。
10. 动态字体 200%、深色、减弱动效下无裁切/无不可达控件。
11. 既有回归全绿：`test_core` 33/33、`qa/api_inproc` 66/66、`node --check` 21/21、`audit.py` PASS。
12. 证据：6 个视口截图 + 2 台真机录屏/截图 + `mobile.json` 结果 + QA/CHANGELOG/DESIGN 更新。

---

## 6. 测试矩阵

| 类型 | 覆盖 |
|---|---|
| Playwright 视口 | 320×568 / 360×740 / 390×844 / 414×896 / 768×1024 / 844×390，DPR 2–3 |
| 浏览器 | Chromium 桌面 + Android Chrome（真机） + iOS Safari（真机） |
| 场景 | boot/登录、今日、选练习、打字 10 词、结算、复习、设置、命令面板、分享、深色、减弱动效、键盘开合 |
| 自动化断言 | 溢出、触控、键盘可见性、返回/下拉、滚动锁、safe-area、axe、console/pageerror |
| 人工 | 系统键盘（英文/中文）、TTS、系统分享、旋转、后台切回、200% 字号 |

---

## 7. 风险与决策点

| # | 风险/决策 | 建议 | 影响 |
|---|---|---|---|
| D1 | ≤900 一律 dock vs 平板保留顶部栏目 | **≤767 dock；768–900 保留顶部栏目**，iPad 竖屏体验更稳 | 需改断点与截图 |
| D2 | IME 整词/自动纠错 vs 成绩防伪 | **v1.2 保持单字符 + 明确提示 + 英文键盘引导**；整词放行需服务端会话证明，排 v1.3 | 不放开则移动端输入体验一般，但排行榜可信 |
| D3 | iOS 分享依赖 HTTPS | 先完成 HTTPS（Nginx + 证书）再做 `navigator.share`；否则保留下载 + 明确提示 | 无 HTTPS 时分享降级 |
| D4 | 100dvh 兼容 | `100svh` 基础 + `100dvh` 增强 + `100vh` 回退；不让键盘高度参与布局重排（用 `--kb` 局部让位） | 旧浏览器一致性 |
| D5 | PWA/离线 | v1.2 不做，v1.3 评估 | 范围控制 |
| D6 | 真机不可自动化 | 建立人工清单 + 录屏证据，CI 只跑 Chromium 矩阵 | iOS 风险靠人工兜底 |

其他风险：iOS 键盘不缩布局视口，需要 `visualViewport` + `scrollIntoView` 双保险；Android 返回键与浏览器历史耦合，需在舞台/浮层进出时精确 push/pop；修悬停/断点可能影响桌面样式，需视觉回归。

---

## 8. 交付物

- 代码：`app/static/**`（index/css/js/views）、如需新 API 只读字段（不新增写接口）。
- 测试：`qa/mobile.py`、`qa/shots/mobile-*`、CI 脚本更新。
- 文档：本规划、`DESIGN.md` §6、`QA.md`（设备矩阵/结果）、`CHANGELOG.md` v1.2.0、README 版本与已知限制。
- 发布：GitHub tag/Release `v1.2.0`，生产部署（沿用 v1.1.1 的备份/seed/qa 清理流程）。

---

## 9. 任务清单（可执行 backlog）

**P0**
- [x] A1 `--sa-*` + `100svh/dvh` 回退 + 四边 safe-area（masthead/stage/dialog/sheet/toast/dock；横屏左右 inset 走 masthead/room）
- [x] A2 `visualViewport` → `--vvh/--kb` + `html[data-keyboard]`，舞台让位与收起键盘按钮（含 orientation 基线修正：键盘收缩跨方形不丢键盘态）
- [x] B1 删除失焦抢回；失焦暂停计时/采样（120ms 宽限避免舞台内按钮误判）；input 属性补齐（lang/autocomplete/enterkeyhint/data-gramm）
- [x] B2 D2 决策落地：多字符/自动纠错可见 Toast + 英文键盘引导（一次性）；composition 自动回归见 `qa/mobile.py` IME 场景
- [x] C1 触控目标 ≥44（`.btn--sm`/`.streak-chip`/`.mode-go`/demo-accounts/音量滑杆）
- [x] C2 Toast 避让 dock + 安全区；320/360 舞台头压缩（键盘弹起时专注按钮让位）

**P1**
- [x] C3 hover 隔离（21 条 `@media (hover:hover) and (pointer:fine)`）+ `touch-action`/`overscroll-behavior`
- [x] C4 断点调整（≤767 dock，768–900 顶部栏目）+ `.brand-sub` 级联修正
- [x] D1 sheet 下拉关闭（把手 >120px 或 >0.5px/ms）+ scrim 点击 + 背景滚动锁 + inert 引用计数；sheet 改底部抽屉保证 scrim 可点
- [x] D2 Android 返回只关最上层（历史栈；对话框→舞台衔接用 replace 防竞态）
- [x] D3 分享无 HTTPS 降级（下载 + 长按保存提示）+ 音频首次触摸解锁（`navigator.share` 按 D3 决策不做）
- [x] E1 移动 LCP 优化（21 条 modulepreload 压平模块瀑布；Lighthouse 复测见 QA.md §12）
- [x] E2 移动 axe 面（mobile.py 五面）+ 深色跟随系统（显式选择才固定）+ 固定高度改 min-height（200% 真机实测属人工项）
- [x] F1 `qa/mobile.py` 设备矩阵 + 断言 + `.github/workflows/ci.yml`
- [ ] F2 真机回归（iPhone/Android/iPad）+ 证据 + 文档（需所有者设备配合；HarmonyOS 平板可作额外数据点）

**P2**
- [ ] PWA/manifest（v1.3）
- [ ] 手势返回/滑动切房间（评估）
- [ ] 分享卡移动端排版专项

---

## 10. 需产品确认

1. **D1**：768–900 平板保留顶部栏目（推荐）还是继续底部 dock？
2. **D2**：接受 v1.2「单字符 + 提示 + 键盘引导」的移动输入体验，还是投入做服务端会话证明以放开 IME 整词？
3. **D3**：v1.2 是否把 HTTPS（Nginx + 证书）纳入范围，以解锁系统分享与剪贴板？
4. **范围**：PWA/离线是否推迟到 v1.3？

> 确认以上 4 点后，可按 §4 里程碑开工；默认推荐：D1 推荐方案、D2 保持单字符、D3 纳入 HTTPS、PWA 推迟。

---

## 11. 决策记录（2026-12-18，所有者确认）

| 决策 | 结论 |
|---|---|
| 路线 | 跳过 v1.1.2 稳定性补丁，直接做 v1.2.0；v1.1.1 浏览器回归重跑并入 M3，CI 随 F1 建最小门禁 |
| D1 | ≤767px 底部 dock；768–900px 保留顶部栏目（推荐方案） |
| D2 | 保持单字符输入 + 多字符/自动纠错可见反馈 + 英文键盘引导；IME 整词放行留给 v1.3 |
| D3 | **无域名、暂不注册 → v1.2 不做 HTTPS**；`navigator.share` 不可用，分享保持 Canvas 下载 +「新标签打开时长按保存」提示；Secure Cookie 维持现状 |
| D4 | `100svh` 基础 + `100dvh` 增强 + `100vh` 回退；键盘高度 `--kb` 局部让位 |
| D5/PWA | 推迟 v1.3 |
| D6 | 真机人工清单 + 录屏；CI 只跑 Chromium 矩阵；本台 HarmonyOS 平板可作额外真机数据点 |

连带调整：§3 D 工作流的「iOS 分享」按无 HTTPS 降级分支实施（不做 `navigator.share`）；§5 验收第 7 条 Lighthouse 在 HTTP 下照跑（性能/无障碍不受影响）。开发在授权工作区镜像（`Custum DSh/tempo-v12`）进行并原生测试，里程碑完成后同步回 `New web` 发布源。
