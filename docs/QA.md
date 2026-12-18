# QA 报告 · Tempo 雅思打字台

- 日期：2026-12-06（北京时间）；**v1.2 回归更新：2026-12-18**
- 版本：v1.1.0 基线 + **v1.2.0 移动端回归（见 §12）**
- 说明：为避免触碰线上账号与成绩，全量回归运行在与生产同代码、同静态资源的隔离实例 `:8202`（QA 数据库）上；`:8200` 生产实例仅做只读冒烟与设置专项复测。v1.2 回归在服务器 `/root/tempo-v12-qa` 隔离目录运行（生产 `/root/tempo` 未触碰）。
- 环境：阿里云 ECS（Alibaba Cloud Linux 8，Python 3.11.13），Chromium 133.0.6943.141，Playwright 1.65.3（`/root/qa/venv`），无头模式
- 线上地址：<http://47.120.61.237:8200/>
- 源码：<https://github.com/123WDNMD123/ielts-typing-tempo>
- 语料：参考项目 `data.js` 离线迁移，1262 词条 / 547 学术词 / 176 词组 / 32 篇 / 64 表达
- v1.1.1 说明：安全/修复版本，当时未重跑浏览器全量；**该缺口已在 2026-12-18 的 v1.2 回归中补齐**（§12）。

> 截图位于 `docs/evidence/`，原始 QA 产物在服务器 `qa/shots/`（已 gitignore，不再写入 `app/static/`；`/qa/` 静态访问已封锁为 404）。

## 1. 结果总览

| 套件 | 用例 | 结果 | 证据 |
|---|---|---|---|
| 领域单测（`app/tests/test_core.py`） | 33 | **33 / 33**（v1.1.1 起；v1.2 复跑全绿） | 本报告 §3 |
| HTTP 端到端（`app/tests/test_api.py`） | 20 | **20 / 20**（需回环环境；受限沙箱用 `qa/api_inproc.py` 66 条替代） | §4 |
| 浏览器冒烟（`qa/smoke.py`） | 12 | **12 / 12** | `01…09*.png` |
| 核心流程（`qa/flow.py`） | 11 | **11 / 11** | `10…19*.png` |
| 动效/性能（`qa/motion.py`） | 8 | **8 / 8** | `20…21*.png` |
| 无障碍 axe（`qa/a11y.py`） | 11 个表面 | **11 / 11，0 violations** | `a11y.json` |
| 分享卡（`qa/share.py`） | 3 | **3 / 3** | `share-card.png` |
| 设置飞行专项（`qa/settings_audit.py`，1568×1045） | 6 | **6 / 6** | `27…32-settings-*.png` |
| 视效专项（`qa/effects_audit.py`） | 8 | **8 / 8** | `33…37-effects-*.png` |
| 深色主题（`qa/theme.py`） | 2 | **2 / 2** | `23…24*.png` |
| 静态审计（`tools/audit.py`） | 资源/占位/外链/控制台 | **PASS** | §7 |
| JS 语法（`tools/jscheck.py`，esprima） | 21 个模块 | **21 / 21** | §7 |
| Lighthouse（移动端默认配置，可选） | 性能/无障碍/最佳实践/SEO | 见 §8 | `lighthouse.json` |

## 2. 浏览器冒烟（12/12）

- 桌面 1440×900：启动无白屏，`boot` 正常退场；游客态与登录态；
- 登录 `student01`，顶部变成头像 + 姓名；全部栏目可切换，`view-layer` 始终 1 层；
- 设置面板（5 组）、命令面板（10 个动作）、移动端 390×844（dock 显示、rooms 隐藏、横向溢出 0px）；
- 全程 `pageerror` / console error 为 **0**。

## 3. 领域单测（27/27）

覆盖：密码哈希与校验、停用账号、会话生命周期、成绩校验/个人最佳/账号隔离/meta 往返、连续打卡阈值与跨日、SM-2 四档/边界/上限、错词回流不重置调度、生词到期/评分/重置/清空、错键白名单与阈值、CSV 公式注入与引号换行、偏好白名单、管理员自保护/删除/排行。

## 4. HTTP 端到端（15/15）

覆盖：健康检查、静态资源、SPA 入口、目录穿越 404、未登录 401、注册/重复账号 409、登录失败、Origin 校验、成绩落库/汇总、非法成绩 400、生词+错词+SRS 全链路、错键合并与清空、角色权限（教师/管理员/学生）、同名账号隔离、CSV 导出与公式前缀、禁用账号登录、账号删除后 404。

## 5. 核心流程（11/11）

- 词汇练习真打 10 个词（225ms/字符）：每个词完成后出现词卡，Space 继续；结算 WPM 约 **49**、准确率、保存状态「已保存 · 刷新个人最佳」；
- API 复核：`records=1`、`mode=daily`；刷新后手记表格仍有 1 行；
- 速度测试：点击开始后不立即计时；按下第一个键后 HUD 从 `1:00` 变为 `59s`，且进入专注布局；Esc → 离开确认 → 退出；
- 复习：2 张到期卡，翻面后出现四档间隔，选择「良好」两次，总结「完成 2 个词」；
- 教师：班级统计、排行、学生明细均出现；管理员：账号管理表格 3 行；
- 全程 0 console/pageerror。

## 6. 动效与性能（8/8）

| 用例 | 实测 |
|---|---|
| 随机连切 20 次（90ms 间隔） | `view-layer=1`，内联 style=0，重复 ID=0，飞行壳=0，焦点不在飞行层 |
| A→B→A 连切 30 次 | 终态正确，`view-layer=1`，残留=0 |
| 设置面板飞行 | 首帧矩形误差 **0 / 0 / 0 / 0 px**；落定后飞行壳=0；右侧/顶部/底部接缝 **0 px** |
| 专注模式 | 首键进入；打字区 rect 变化 **0 px**；`activeElement` 始终 `TEXTAREA`；Esc 退出后仍为输入框 |
| 帧预算 | 1.2s 内 73 帧（≈60.8fps）；仅统计快速连切期间的长任务：**0 条**（>100ms 的长任务为 0） |
| 关闭档 | `data-motion=off`，无 `is-entering`，切换后 1 层、无内联样式 |
| 系统减弱动效 | `prefers-reduced-motion: reduce` → 强制 `data-motion=off` |
| console | 0 |

> 设置专项在 1568×1045（与问题截图同视口）复测：飞行壳 `border-radius: 0px` / `border: 0px`，与侧页同纸色；关闭 70ms 时已无飞行壳，真实面板 `translateX` 滑出，无空框残影。
>
> 无头 Chromium 的帧率与真实设备不完全等价；60fps 目标在普通笔记本/中端手机仍建议真机复测。
>
> 生产 `:8200` 复测（受控 QA 账号 / 游客；口令不入库）：标题遮罩 9 段、台灯 `opacity≈0.99`、手记数字 `aria-hidden` + `sr-only` 终值、设置开合正常、console/pageerror 0；生产库账号与成绩未重置。

## 6.1 v1.1.0 视效专项（8/8）

| 效果 | 实测 |
|---|---|
| 文字遮罩 / 错峰 | 房间标题拆成 4 个遮罩；最终文本、`aria-label` 与无遮罩布局一致；桌面/移动端无横向溢出；关闭档与 `prefers-reduced-motion` 下不拆分 |
| 数字滚动 | 手记 4 个汇总数字运行中（如 3 → 10、143 → 1,403），落定为终值；视觉数字 `aria-hidden`，旁边 `sr-only` 提供终值；关闭档直接显示终值 |
| 磁吸 | 仅精确指针；实测位移 3.9 / -1.26px（上限 4px）；移出后回零；触屏不启用 |
| 纸张台灯 | 指针进入今日句卡后光斑 `opacity≈0.99` 并跟随指针；只移动 `transform`，不移动文字 |
| 关闭档 / 系统减弱 | 无遮罩、无计数动画、台灯 `display:none`；标题与数字直接落位 |

## 7. 静态与语法

- `tools/audit.py`：静态资源引用 0 缺失；占位文案 0；`console.log/warn/debug` 0；外链 0（仅 SVG 命名空间与 PyPI 白名单）；HTML 无重复 ID；项目内 import 全部存在。
- `tools/jscheck.py`（esprima 4，`parseModule`）：21/21 JS 模块通过。
- 内容计数：1262 / 547 / 176 / 32（23+9）/ 64 / 32，与参考数据一致。
- 服务端依赖：Python 标准库；运行 `pip list` 无项目依赖。

## 8. Lighthouse

在服务器上安装 Node 22 + Lighthouse 12.2.1，对 v1.1.0 隔离实例以 **移动端默认配置** 运行（Chromium 133 headless）：

| 类别 | 得分 |
|---|---|
| Performance | **95** |
| Accessibility | **100** |
| Best Practices | **100** |
| SEO | **100** |

关键指标：FCP 98、LCP 88、TBT 100、CLS 100、Speed Index 100（v1.1.0 复测 Performance 95，其余 100）；`target-size`、`color-contrast`、`aria-*`、`heading-order` 均 100。原始报告见 `docs/evidence/lighthouse.json`。

## 9. 截图清单（docs/evidence）

| 文件 | 内容 |
|---|---|
| `01-today-guest.png` | 游客今日页（1440） |
| `02-today-student.png` | 学生今日页（1440） |
| `03-practice.png` | 训练场 |
| `04-library.png` | 素材馆 |
| `05-review.png` | 生词本 |
| `06-stats.png` | 手记 |
| `07-settings.png` | 调校侧页 |
| `08-mobile-today.png` | 移动端今日（390） |
| `09-mobile-practice.png` | 移动端训练场 |
| `10-stage-daily.png` | 词汇练习舞台 |
| `11-word-card.png` | 专注模式 + 释义卡 |
| `12-result.png` | 结算（个人最佳） |
| `13-stats.png` | 保存后手记 |
| `14-speed-focus.png` | 速度测试专注 + 实时 HUD |
| `15-review-front.png` | 复习卡正面 |
| `16-review-back.png` | 复习卡背面 + 四档间隔 |
| `17-review-summary.png` | 复习总结 |
| `18-teacher.png` | 教师班级 |
| `19-admin.png` | 管理员账号 |
| `20-settings-flight.png` | 设置飞行首帧 |
| `21-focus.png` | 专注模式 |
| `22-share.png` | 分享卡预览 |
| `23-dark-today.png` | 深色今日 |
| `24-dark-stats.png` | 深色手记 |
| `25-video-frame.png` | 录屏中的专注打字帧 |
| `26-login-nodemo.png` | 登录框已隐藏演示账号提示 |
| `27-settings-session-before.png` | 1568×1045 练习中打开设置前（复现视口） |
| `28-settings-open-start.png` | 设置打开首帧：飞行壳与触发按钮同源 |
| `29-settings-open-mid.png` | 设置打开中段：同纸色、直角、无边框跳变 |
| `30-settings-open-settled.png` | 设置落定 |
| `31-settings-close-mid.png` | 关闭中：真实面板滑出、无空飞行壳 |
| `32-settings-dark-open.png` | 深色主题设置打开 |
| `33-effects-today.png` | v1.1 房间标题遮罩落定后的今日页 |
| `34-effects-lamp.png` | v1.1 纸张台灯跟随指针 |
| `35-effects-stats-counting.png` | v1.1 手记汇总数字计数中 |
| `36-effects-stats-final.png` | v1.1 手记汇总数字落定 |
| `37-effects-result.png` | v1.1 结算 WPM 计数落定 |
| `38-prod-effects-today.png` | v1.1 生产实例（`:8200`）今日页：遮罩落定、台灯可见 |
| `share-card.png` | 1200×675 分享卡 |
| `tempo-motion.webm` | 房间切换 / 设置飞行 / 专注模式录屏（约 3MB） |

共 38 张截图 + 分享卡原图 + 录屏 + `a11y.json` / `lighthouse.json`，与 `docs/evidence/` 实际文件一致。

## 10. 复现命令

```bash
# 服务器：浏览器 QA 只对隔离实例（默认 8202）运行，口令只走环境变量
cd /root/tempo
export BASE=http://127.0.0.1:8202
export TEMPO_QA_USER=student01        # 可选，默认 student01
export TEMPO_QA_PASSWORD=...          # 必填：QA 账号口令，不写进仓库/文档
# flow.py / visual.py 的教师、管理员默认复用 TEMPO_QA_PASSWORD；
# 账号或口令不同时再设 TEMPO_QA_TEACHER_USER/_PASSWORD、TEMPO_QA_ADMIN_USER/_PASSWORD。

/root/qa/venv/bin/python qa/smoke.py
/root/qa/venv/bin/python qa/motion.py
/root/qa/venv/bin/python qa/a11y.py
/root/qa/venv/bin/python qa/share.py
/root/qa/venv/bin/python qa/theme.py
/root/qa/venv/bin/python qa/settings_audit.py
/root/qa/venv/bin/python qa/effects_audit.py

# flow.py 默认跳过 DELETE /api/records 与 DELETE /api/favs（不碰既有数据）；
# 需要“先清空再回归”时才显式打开破坏性开关：
TEMPO_ALLOW_DESTRUCTIVE=1 /root/qa/venv/bin/python qa/flow.py

# 确需检查生产时必须显式放行（会写会话/偏好；成绩套件不要对生产开）：
TEMPO_ALLOW_PROD=1 BASE=http://127.0.0.1:8200 /root/qa/venv/bin/python qa/smoke.py

# 截图默认写入 qa/shots/（已 gitignore），可用 SHOTS=/path 覆盖。
# 本地（不需要浏览器）
TEMPO_PBKDF2_ROUNDS=2000 TEMPO_QUIET=1 python3 -m unittest app.tests.test_core -v
TEMPO_PBKDF2_ROUNDS=2000 TEMPO_QUIET=1 python3 -m unittest app.tests.test_api -v
python3 qa/api_inproc.py             # 进程内 HTTP 断言（无需端口/浏览器）
python3 tools/audit.py
python3 tools/jscheck.py
```

## 11. 已知限制与未覆盖

- 无 HTTPS；安全组仅开放 8200。生产建议 Nginx + TLS，并设置 `X-Forwarded-Proto: https`，服务端会自动给 Cookie 加 `Secure`。
- 未在真实 iOS Safari / Android Chrome 上做触控与 TTS 回归；移动端仅 Chromium 390×844 模拟。
- 未做屏幕阅读器（VoiceOver/NVDA）人工走查；axe 自动扫描 0 serious/critical，但不能替代人工。
- 中途刷新会丢失未结算进度（有 beforeunload 提示；结算保存失败不会丢结果）。这是明确取舍，未用本地草稿冒充云端。
- 547 个学术词中 84 条没有释义，只作为打字课程素材。
- 浏览器套件需要 Playwright + Chromium 与本地 `qa/axe.min.js`（不入库）；`qa/shots/` 产物不随静态服务发布。
- v1.1.1 浏览器回归缺口已于 2026-12-18 补齐（§12）；真机人工项（D6）仍待所有者设备配合执行。

## 12. v1.2 回归（2026-12-18，隔离目录 `/root/tempo-v12-qa`）

基线 v1.1.1 + v1.2.0 移动端 A–F 全部改动；生产 `/root/tempo` 与 `:8200` 未触碰。

### 12.1 既有套件重跑（补齐 v1.1.1 缺口）

| 套件 | 结果 |
|---|---|
| smoke | **12/12** |
| flow（`TEMPO_ALLOW_DESTRUCTIVE=1`，仅隔离库） | **11/11** |
| motion | **8/8** |
| share | **3/3** |
| theme | **2/2** |
| settings_audit | **6/6** |
| effects_audit | **8/8** |
| a11y（11 表面） | **11/11，0 serious/critical** |

QA 脚本适配（非产品缺陷）：
- axe 注入：`add_script_tag` 内联脚本被 v1.1.1 CSP `script-src 'self'` 拒绝 → a11y/theme/mobile 改为 `page.evaluate(本地 axe 源码)`（CDP 级注入，仍绝不走 HTTP `/qa`）。
- 登录限流（每 IP+账号 10 次/600s）被连续套件触发 → 重启隔离实例清空内存窗口（不影响生产）。

### 12.2 移动设备矩阵（`qa/mobile.py`，v1.2 新增）

6 视口（320×568 / 360×740 / 390×844 / 414×896 / 768×1024 / 横屏 844×390）× 全链路场景，164 项断言。首轮 137/164，暴露并已修复：

产品缺陷（已修）：
1. 键盘弹起时页脚 CTA 在可视区外 → `session-foot` 键盘态 sticky 底部 + 舞台紧凑化（隐藏 kicker/curve/word-stream、type-area min-height:0、head 44px）+ 视口变化时当前字符 scrollIntoView。
2. 点「收起键盘」后 `data-keyboard` 滞后 → 点击立即写 `closed` 与 `--kb:0`。
3. 对话框关闭的异步 `history.back()` 与舞台 `pushState` 竞态（Android 返回直接退出练习）→ `showDialog/showSheet` close 增加 replace 参数；practice/library/settings 退出登录/重练/下一句衔接处用 `close(true)`。
4. 键盘收缩跨过方形纵横比触发 `orientationchange`、高度基线被重置（768×1024 键盘态丢失）→ 按 orientation 分别记录基线，键盘弹起期间不降基线。

测试契约修正：
5. resizes-content 模拟下 `inner==vvHeight`、`--kb=0` 是正确行为（布局已缩，无需二次让位）→ 契约判定区分布局收缩模式与覆盖式键盘模式。
6. 复习种子词被前序视口评分到未来、且种子后页面状态未刷新 → 每视口独立种子词 + 种子后 reload。

第二轮结果：242/249（contract-missing 清零），剩余 7 项为安全区归属表面与触控尺寸问题，第三轮修复：
7. `stage-head` 自身消费顶部安全区（原在 `.stage` padding，视觉等价但表面断言按元素自身 padding）；`.stage` 顶部让位移除避免双重 inset。
8. `dialog-foot`/`sheet-foot` 底部安全区改为全尺寸生效（桌面 `env()=0` 不受影响），不再仅 ≤620。
9. masthead/room 左右消费 `--sa-left/right`（横屏刘海）；音量滑杆 `min-height:44px`。

**第三轮结果：249/249 PASS，0 defect，0 contract-missing**（2 项 SKIP 为 768/844 侧栏 sheet 无底部把手契约，属预期）。横屏 844×390 键盘态可视高度仅 170px 时，当前字符与页脚 CTA 均 100% 在可视区。

第四轮补充 D2 的 IME 整词/粘贴拒绝自动回归（`stage.ime_reject` / `stage.paste_reject`，CDP `Input.imeSetComposition` + `insertText` 与合成 paste 事件）；同时发现种子词跨轮次复用问题（错词回流对已存在词只累加 mistypes、不重置 SRS——产品口径正确），种子词加运行 ID 修复。

**最终（第五轮）：261/261 PASS，0 defect，0 contract-missing**（2 项预期 SKIP）。结果与截图：`qa/mobile.json`、`qa/shots/mobile-*.png`（服务器隔离目录）；6 张视口代表截图与结果摘要存 `docs/evidence/v1.2/`。

### 12.2.1 ECS 无浏览器门禁（v1.2 代码，Python 3.11.13）

`test_core` **33/33**、`test_api` **20/20**（ECS 有回环，补齐本地受限沙箱缺口）、`qa/api_inproc.py` **66/66**、`tools/audit.py` **PASS**、esprima **21/21**、`py_compile` 与 `deploy_remote.sh` 语法通过。

### 12.2.2 Lighthouse（移动端默认配置，Lighthouse 12.2.1 / Node 22.14.0 / Chromium 133）

| 类别 | v1.1.0 基线 | v1.2 |
|---|---|---|
| Performance | 95 | **97** |
| Accessibility | 100 | **100** |
| Best Practices | 100 | **100** |
| SEO | 100 | **100** |

FCP 1.6s、**LCP 2466ms（<2.5s 达标）**、TBT 0ms、CLS 0.005、Speed Index 1.6s（21 条 modulepreload 压平模块瀑布后 LCP 由 2.7s 降至 2.47s）。原始报告在服务器 `qa/lighthouse-v12.json`，摘要 `docs/evidence/v1.2/lighthouse-v12-summary.json`。

### 12.3 人工-only（D6，需真机）

见 `qa/mobile.json` MANUAL_ONLY：真机软键盘/IME 反馈/TTS/系统分享（依赖 HTTPS）/旋转与后台切回/200% 动态字体/VoiceOver·TalkBack/真机 Lighthouse 与 fps。需所有者提供 iPhone 与 Android 真机配合（F2）。

### 12.4 无浏览器门禁（2026-12-18）

`test_core` 33/33、`qa/api_inproc.py` 66/66、`tools/audit.py` PASS、`node --check` 21/21、esprima 21/21；round-2 修复后 JS 语法与 py_compile 复验通过，ECS 全量门禁随矩阵重跑执行。

## 13. v1.3 纸墨丝滑版回归（2026-12-18，隔离目录 `/root/tempo-v13-qa`，:8203）

基线 v1.2.0 + v1.3 四个更新点；生产 `/root/tempo` 与 :8200 未触碰。四个更新点以互不重叠文件束并行实现（子代理在本环境不稳定中断，均由主代理完成），主代理独占共享文件 app.css 并统一在 ECS 测试。

### 13.1 契约 A–R（TDD 先写后实现，全部通过）

| 更新点 | 契约 | 套件 | 结果 |
|---|---|---|---|
| 一 本地优先 | A 缓存渲染<16ms / B 预取后切换 0 请求 / C 刷新 CLS<0.005 单层 / D 骨架零偏移 | flow.py | **15/15**（A 实测 0.5–3.5ms；B 0 请求；C CLS 0；D seen≥1 归零 scrollWidth 不变） |
| 二 共享 morph | E 首帧/落定≤2px / F 壳无文字 / G 打断 300ms 清零 / H 关闭档<50ms / I 返回 scrollY±2px+已完成 | motion.py | **14/14**（E 误差 0；G flight 0；H 47.6ms；I 240=240 done） |
| 三 落墨印章 | J is-inked 10–20 并发≤1 / K 微颤<100ms / L 最佳 scale 非最佳 0 / M 节奏 opacity/隐藏停 / N reduced 0 | effects_audit.py | **14/14**（J 20/max1；K 80ms；L hasScale/0；M raf0；N charAnims0） |
| 四 材质深色 | O 浅/深 contrast 0 / P 深色边框透明度低+blur×1.3 / Q 墨线单节点几何≤1px / R 纸纹仅交互卡片 | theme.py + a11y.py | theme **4/4**、a11y **13/13** |

### 13.2 既有套件与 v1.2 无回归

smoke **12/12**、share **3/3**、settings_audit **6/6**；mobile 矩阵 **261/261**（0 defect、0 contract-missing，2 预期 SKIP）——v1.2 移动端零回归。

### 13.3 无浏览器门禁

`node --check` 全部 JS 通过、`tools/audit.py` PASS、`py_compile qa/*.py tools/*.py` 通过。test_core 33 / test_api 20 / api_inproc 66 沿用 v1.2 门禁（后端零改动）。

### 13.4 Lighthouse（移动端，Lighthouse 12.2.1 / Node 22.14.0 / Chromium 133）

| 类别 | v1.2 | v1.3 |
|---|---|---|
| Performance | 97 | **97** |
| Accessibility | 100 | **100** |
| Best Practices | 100 | **100** |
| SEO | 100 | **100** |

FCP 1.57s、LCP 2576ms、TBT 0ms、CLS 0.005、SI 1.57s。LCP 较 v1.2（2466ms）微升 110ms，源于纸纹 SVG 背景解码；性能分仍 97（≥90 达标）。原始报告服务器 `qa/lighthouse-v13.json`。

### 13.5 修复记录（均为 QA 时序/状态问题，非产品缺陷）

- motion.py type_words 兼容课程 `cards:false`（无词卡，自动 advances）。
- effects M 暂停按钮在半专注模式下 chrome 隐藏 → 先 Esc 退出专注再操作；退出改用关闭按钮。
- effects hidden 断言需等一帧再读 `motion.raf`（visibilitychange 后 pending 帧尚未触发）。
- effects 印章采样改为等 badge 显示即读（220ms 动画窗口）。
- effects count_up 自包含：无记录时先种一条（v13_effects 会清空记录）。
- 登录限流（10 次/600s）由连续套件触发 → 重启隔离实例清零内存窗口。

### 13.6 人工-only（沿用 D6）

真机键盘/IME/TTS/旋转/200% 字体/读屏/真机 Lighthouse 与 fps 仍待所有者设备配合。
