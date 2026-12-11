# QA 报告 · Tempo 雅思打字台

- 日期：2026-12-06（北京时间）
- 版本：v1.1.0（ReactBits 视效适配：文字遮罩、数字滚动、磁吸、纸张台灯）
- 说明：为避免触碰线上账号与成绩，v1.1.0 全量回归运行在与生产同代码、同静态资源的隔离实例 `:8202`（QA 数据库）上；`:8200` 生产实例仅做只读冒烟与设置专项复测。
- 环境：阿里云 ECS（Alibaba Cloud Linux 8，Python 3.11.13），Chromium 133.0.6943.141，Playwright 1.65.3（`/root/qa/venv`），无头模式
- 线上地址：<http://47.120.61.237:8200/>
- 源码：<https://github.com/123WDNMD123/ielts-typing-tempo>
- 语料：参考项目 `data.js` 离线迁移，1262 词条 / 547 学术词 / 176 词组 / 32 篇 / 64 表达
- v1.1.1 说明：本次为安全/修复版本（成绩防伪、粘贴拦截、QA 隔离、`/qa` 封锁、seed 关闭、keep-alive、参数 400、对比度、键盘与监听泄漏修复），未重跑浏览器全量；回归范围限定为 `qa/api_inproc.py` 进程内断言、`tools/audit.py` 与 `tools/jscheck.py`。

> 截图位于 `docs/evidence/`，原始 QA 产物在服务器 `qa/shots/`（已 gitignore，不再写入 `app/static/`；`/qa/` 静态访问已封锁为 404）。

## 1. 结果总览

| 套件 | 用例 | 结果 | 证据 |
|---|---|---|---|
| 领域单测（`app/tests/test_core.py`） | 27 | **27 / 27** | 本报告 §3 |
| HTTP 端到端（`app/tests/test_api.py`） | 15 | **15 / 15** | §4 |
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
- v1.1.1 未重跑浏览器全量，上述浏览器结果均为 v1.1.0 数据；浏览器回归需在隔离实例重新执行后再更新本报告。
