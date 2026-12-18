# Tempo · 雅思打字台

> 一张安静的打字书桌。把雅思句子、词汇和篇章，敲成自己的节奏。
>
> **在线体验**：<http://47.120.61.237:8200/>
>
> **源码仓库**：<https://github.com/123WDNMD123/ielts-typing-tempo>
>
> **当前版本**：v1.2.0（移动端适配，待发布）· [更新记录](docs/CHANGELOG.md) · 线上仍为 [Release v1.1.1](https://github.com/123WDNMD123/ielts-typing-tempo/releases/tag/v1.1.1)
>
> 这是对参考项目 `ielts-typing-practice` 的一次**从头重构**：信息架构、视觉语言与动效编排全部重做，只迁移语料数据与功能清单。后端仍坚持零第三方依赖（Python 标准库 + SQLite），前端是原生 ES Modules，**无构建步骤、无 CDN**。

---

## 目录

- [产品概念](#产品概念)
- [功能](#功能)
- [快速开始](#快速开始)
- [演示账号](#账号与种子)
- [项目结构](#项目结构)
- [设计系统](#设计系统)
- [动效引擎](#动效引擎)
- [数据与迁移](#数据与迁移)
- [HTTP API](#http-api)
- [测试](#测试)
- [部署](#部署)
- [安全](#安全)
- [已知限制](#已知限制)

---

## 产品概念

参考站像一块**仪表盘**：侧栏、七个页面、卡片列表。Tempo 反过来，把它做成一张**编辑的书桌**：

- 光：暖纸色；墨：近黑；印章：朱砂。深色模式不是反色，而是同一张桌子到了夜里。
- 版式：衬线大标题、细分隔线、页码 folio、页边线、稿纸质感；圆角克制，阴影轻。
- 导航：顶部栏目 + 移动端底部 dock，没有侧栏；`⌘/Ctrl + K` 打开命令面板。
- 每个栏目是**一个房间**：今日（每日仪式）、训练场（选一种手感）、素材馆（课程/语料/词表）、回想（间隔重复）、手记（成绩与错键）、教室（教师/管理员）。

核心场景：**每天十分钟，一句 + 十个词 + 一次到期复习**。打字区永远是视觉与注意力的中心。

## 功能

### 今日

- 每日一句：可换句、朗读、显示/隐藏释义、重练、练完进入下一句。
- 今日路径：词汇热身 → 每日一句 → 到期复习 → 一分钟速度测试，完成状态来自真实成绩。
- 连续打卡环与当前/最佳连续天数（北京时间，单日 ≥100 正确字符记一天）。
- 今日手记：当天练习流水。

### 训练场

- **词汇练习**：8 个雅思主题；每轮 10/20/30/50 词（50 词超出主题核心时追加学术拓展词）；逐词释义卡、音标、朗读、收藏；跳过；错词回流。
- **速度测试**：30s / 1 / 2 / 3 分钟；阅读文章 / 听力原文 / 随机；**按下第一个有效按键才起算**；实时 WPM、准确率、剩余时间；结束报告。
- **分级课程**：547 个学术高频词（28 批）、176 个固定搭配（18 批）、32 篇真题篇章（23 阅读 + 9 听力，逐篇可选）。
- **雅思语料库**：64 条表达，四类筛选、关键词搜索、一键开练。
- 每日一句也在今日页；所有模式共用同一计分口径。

### 回想（生词本 + SM-2）

- 云端收藏，搜索，来源筛选（全部 / 打错的 / 手动），单条或全部重置进度，清空。
- 简化 SM-2 四档自评：`again` / `hard` / `good` / `easy`，翻面后直接展示四档对应的下次间隔。
- 调度：`again` 重置 reps、lapses+1、ease−0.2、10 分钟后当日重现；`good`/`hard` 首次 1 天、第二次 3 天，之后 `interval×ease`；`easy` 首次 4 天、第二次 6 天，之后 `interval×ease×1.15` 且 ease+0.1；ease 1.3–3.2，interval 上限 365 天。
- 错词回流只发生在词汇练习：本轮打错即记一次，跳过/中途放弃不计；新词 `origin=mistyped` 且立即到期；已存在的词只累加 `mistypes`，绝不重置 ease/interval/reps/due 或来源。
- 浏览背诵（认识 / 不认识）与到期复习共存，浏览模式不改写任何调度字段；Esc 退出。

### 手记

- 累计轮次、正确字符、最佳 WPM、平均准确率；最近 60 次明细；WPM 趋势图；清空记录。
- 连续打卡日历（近 13 周）。
- 错键分析：按「应打字符」统计错误/敲击，≥8% / ≥15% / ≥25% 三档着色；少于 5 次敲击或零错误不着色；指法配色 / 错键热力双视图；薄弱键摘要；清空统计同时清服务端与缓存。
- 分享卡：Canvas 1200×675 PNG，包含昵称、WPM、准确率、用时、正确字符、连续打卡与练习类型，**绝不包含登录账号**。

### 设置与辅助

- 浅色 / 深色；自定义主题色；动效三档（完整 / 精简 / 关闭）；按键音开关、三种合成音色、音量。
- 自动发音、忽略大小写、标点自动跳过、半专注、键位提示。
- 偏好登录后随账号同步，未登录存本机；系统 `prefers-reduced-motion` 实时强制降级。
- 半专注：按下第一个有效字符才进入专注布局，Esc 一步退出；打开设置、弹窗或离开页面时暂停计时，关闭/返回后顺延。
- 桌面键盘操作完整可用；所有浮层有焦点陷阱、Esc 关闭、焦点归还，不使用原生 `alert/confirm`。

### 教师 / 管理员

- 教师：班级排行、近 7 天活跃、学生明细、个人最近记录。
- 管理员：账号管理（创建学生/教师/管理员、改名、改角色、停用、重置密码、删除）、导出 CSV（公式注入防护，UTF-8 BOM）。
- 同名学生的成绩按账号隔离；名字下方显示登录账号；学生看不到教室入口。
- 登录账号创建后不可修改；显示姓名随时可改；密码 PBKDF2-SHA256 哈希存储；登录与写接口限流。

## 快速开始

```bash
python3 app/server.py --port 8200
# 打开 http://127.0.0.1:8200
```

- 需要 Python 3.9+（线上用 3.11）。无 pip 依赖。
- 数据库默认 `app/data/tempo.db`，首次启动自动建表并写入演示账号。
- 自定义：`--port` / `--db` / `--static`，或环境变量 `TEMPO_PORT`、`TEMPO_DB`、`TEMPO_STATIC`、`TEMPO_PBKDF2_ROUNDS`、`TEMPO_SEED=0`。
- 开发时若本机 PBKDF2 很慢，可设 `TEMPO_PBKDF2_ROUNDS=2000`（仅本地；生产保持默认 210000）。

## 账号与种子

- 首次启动空库会创建学生 / 教师 / 管理员各一个种子账号；仅用于本地与验收环境，口令不在仓库或文档中记录。
- 生产环境请设置 `TEMPO_SEED=0`，由管理员在「教室」中创建真实账号并立即修改初始密码。
- 登录页不展示任何演示账号提示；线上账号与密码由管理员维护，本文档不公开任何口令。
- 浏览器 QA 的账号与口令只从 `TEMPO_QA_USER` / `TEMPO_QA_PASSWORD`（教师、管理员可分别用 `TEMPO_QA_TEACHER_*`、`TEMPO_QA_ADMIN_*`）环境变量读取；仓库、文档、提交与日志中都不保存明文口令。

## 项目结构

```
app/
  server.py              # HTTP：路由、静态、会话 Cookie、安全头、gzip、限流
  core.py                # 领域与持久层：账号、成绩、SM-2、打卡、CSV、错键
  tests/
    test_core.py         # 领域单测（密码、SM-2、回流、打卡、CSV、权限）
    test_api.py          # 真实 HTTP 端到端测试
  static/
    index.html
    css/tokens.css       # 设计令牌（颜色/字体/间距/圆角/动效）
    css/app.css          # 版式与组件（约 1802 行）
    data/content.json    # 迁移语料：1262 词条 / 547 学术词 / 176 词组 / 32 篇 / 64 表达
    assets/phonetic.woff2# IPA 音标字体（约 7.4KB，离线）
    js/
      app.js             # 启动、masthead、dock、hash 路由、命令面板
      motion.js          # 唯一动画引擎：单 rAF、代际号、FLIP、错峰
      typing.js          # 打字引擎：净输入计分、首键计时、标点容错、键位统计
      audio.js           # WebAudio 三种音色 + TTS
      content.js         # 语料索引、主题池、分级批次
      data.js            # 数据加载、离线补交队列
      api.js ui.js util.js store.js parts.js share.js
      views/             # today / practice / library / review / stats / classroom / session / settings / auth
qa/
  _isolation.py          # QA 隔离：BASE 默认 8202、生产闸、凭据与截图目录
  smoke.py               # 启动/登录/全部栏目/设置/移动端
  flow.py                # 真实打字→保存→刷新、速度首键、复习、教师/管理员
  motion.py              # 连切/ABA/设置飞行/专注/帧预算/关闭档/减弱动效
  a11y.py                # axe 全表面扫描（本地 axe.min.js）
  share.py               # 分享卡 1200×675 与下载
  theme.py               # 深色主题渲染 + axe
  settings_audit.py      # 设置面板开合飞行专项（1568×1045）
  effects_audit.py       # 视效专项：遮罩/计数/磁吸/台灯
  visual.py              # 证据截图采集
  record.py              # 录屏（webm）
  api_inproc.py          # 进程内 HTTP 断言（不需要端口/浏览器）
  shots/                 # 本地截图产物（gitignore，不写进 app/static）
tools/
  extract_content.py     # 参考语料 → content.json
  seed_demo.py           # 仅演示库：生成学生历史（幂等）
  publish.py             # 无 git 环境下经 GitHub API 发布
  deploy_remote.sh       # 生产发布：备份数据库 → 切代码 → 重启 → 校验版本
  audit.py               # 资源/占位/外链/控制台扫描
  jscheck.py             # 离线 esprima ES Module 语法检查
```

## 设计系统

- **色彩**：暖纸 `#f4efe4`、纸白 `#fffdf7`、墨 `#211e18`、朱砂 `#bf4a2b`、普鲁士蓝 `#2c4652`、赭石 `#a97d2c`。深色是墨蓝黑 `#16171b` + 米白 `#f0e8d8` + 炭火橙 `#e0704a`。
- **字体**：中文标题用宋体族（Songti SC / Noto Serif SC），正文用苹方/鸿蒙黑体，打字区用等宽，音标用内嵌 `StudioPhonetic`。
- **几何**：3/6/10/16px 圆角，1px 发丝线，纸片式轻阴影；无玻璃拟态、无漂浮光斑。
- **版式**：1240px 书桌宽度，移动端 16px 边距 + 底部 dock；44px 触控目标。
- **无障碍**：语义化地标与标题、跳转链接、可见焦点、对话框焦点陷阱、`aria-current`/`aria-live`、WCAG AA 目标对比度、`prefers-reduced-motion`。

完整说明见 [docs/DESIGN.md](docs/DESIGN.md)。

## 动效引擎

全站唯一 `motion.js`：

- **单一时间源**：CSS 里定义 `--motion-base-*` 原值，引擎读入后按档位（full 1 / lite 0.55 / off 0）写回 `--t-*` 与 `--stagger`；JS 与 CSS 不再各写一套魔法数字。
- **单一 rAF**：所有循环（计时、WPM 采样、Canvas 曲线）进同一个 ticker；页面隐藏自动暂停。
- **代际号**：每次转场/浮层递增 generation，旧动画取消并钉住终值；结束时清除内联样式与 `will-change`。
- **几何只由独立飞行壳承担**：设置面板从触发按钮矩形飞到最终矩形（首帧误差 ≤2px），真实面板只淡入，文字永不被拉伸。
- **错峰 0 / 0.18 / 0.34**：列表分组按层错开，使用 transform/opacity。
- **半专注**：只淡出 chrome 与脚注，打字区宽度与光标不动；首键进入、Esc 退出。
- **降级**：完整 / 精简 / 关闭；系统减弱动效实时覆盖；关闭档同时停掉 JS 动画与装饰循环，打字即时反馈保留。

完整 API 与性能红线见 [docs/MOTION.md](docs/MOTION.md)。

## 数据与迁移

`tools/extract_content.py` 从参考仓库 `server-source/v2/data.js` 离线解析出 JSON（无 eval、无网络），保留字段、分类、难度与数量：

| 数据 | 数量 |
|---|---|
| 每日词表（含音标/释义） | 1262 条（其中 1178 条带音标与释义） |
| 学术高频词（初级课程） | 547 |
| 固定搭配（中级课程） | 176 |
| 真题篇章（高级课程） | 32（23 阅读 + 9 听力，共约 27,675 词） |
| 雅思表达 | 64（写作观点/口语表达/同义替换/听力细节） |
| 每日一句候选 | 32 |

重建：

```bash
python3 tools/extract_content.py <data.js> app/static/data/content.json
```

## HTTP API

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 健康检查 |
| GET | `/api/content` | 语料 JSON |
| GET | `/api/auth/me` | 当前用户 + 偏好 |
| POST | `/api/auth/register` | 学生注册 |
| POST | `/api/auth/login` / `logout` | 登录 / 退出 |
| POST | `/api/auth/profile` / `password` | 改名 / 改密 |
| GET/POST/DELETE | `/api/records` | 成绩列表 / 保存 / 清空 |
| GET | `/api/summary` / `streak` | 汇总 / 打卡 |
| GET/POST/DELETE | `/api/favs` | 生词本 |
| POST | `/api/favs/mistakes` | 错词回流 |
| GET | `/api/srs/due` / `state` | 到期卡片 / 状态 |
| POST | `/api/srs/review` / `reset` | 四档自评 / 重置进度 |
| GET/DELETE | `/api/keyerrors` | 错键统计读取 / 清空 |
| POST | `/api/keyerrors/merge` | 错键统计合并上报 |
| GET/PUT | `/api/prefs` | 偏好 |
| GET | `/api/teacher/students` / `records` | 班级 / 学生记录 |
| GET/POST/PATCH/DELETE | `/api/admin/users` | 账号管理 |
| GET | `/api/admin/export` | CSV 导出 |

## 测试

```bash
TEMPO_PBKDF2_ROUNDS=2000 TEMPO_QUIET=1 python3 -m unittest app.tests.test_core -v
TEMPO_PBKDF2_ROUNDS=2000 TEMPO_QUIET=1 python3 -m unittest app.tests.test_api -v
python3 qa/api_inproc.py                 # 进程内 HTTP 断言（无需端口/浏览器）
python3 tools/jscheck.py                 # esprima 语法检查（离线 vendor）
python3 tools/audit.py                   # 资源引用 / 占位文案 / 控制台扫描
```

真实浏览器 QA 在服务器上用 Playwright + Chromium 完成：默认指向隔离实例 `BASE=http://127.0.0.1:8202`，账号口令只从 `TEMPO_QA_*` 环境变量读取；脚本启动时会拒绝指向 `:8200` 或非本机地址的 BASE，确需检查生产须显式 `TEMPO_ALLOW_PROD=1`。截图写入 `qa/shots/`（gitignore，不随静态目录发布）。结果见 [docs/QA.md](docs/QA.md)。

## 部署

```bash
bash tools/deploy_remote.sh
```

脚本固定顺序：① 用 SQLite `.backup` 把 `data/tempo.db` 备份到 `/root/tempo-backups/tempo-<时间戳>.db`（WAL 安全，先备份再下载）；② 下载 main 到临时目录解包，删除 `app/static/qa`；③ 停服后只替换代码/文档，`data/` 与 `.secrets/` 原样保留；④ 写入 systemd 单元（Python 3.11、`:8200`、`TEMPO_PBKDF2_ROUNDS=210000`、`TEMPO_SEED=0`、`Restart=always`）并重启；⑤ 校验 `/api/health` 的版本，失败时打印备份路径与回滚提示，不自动回滚数据库。

手工等价单元：

```ini
[Unit]
Description=Tempo IELTS typing desk
After=network.target

[Service]
WorkingDirectory=/root/tempo
ExecStart=/usr/bin/python3.11 app/server.py --port 8200 --db /root/tempo/data/tempo.db
Environment=TEMPO_PBKDF2_ROUNDS=210000
Environment=TEMPO_SEED=0
Restart=always
RestartSec=2

[Install]
WantedBy=multi-user.target
```

备份：WAL 模式下不要直接复制 `tempo.db`（会漏掉 `-wal` 中的数据），用 `sqlite3 data/tempo.db ".backup '/root/tempo-backups/tempo-$(date +%Y%m%d-%H%M%S).db'"` 或 `VACUUM INTO`；发布脚本已内置。无 HTTPS 时 Cookie 不带 Secure；生产建议在前置 Nginx 终止 TLS 并加 `X-Forwarded-Proto: https`。

## 安全

- PBKDF2-SHA256，210k 轮，16 字节随机盐；密码永不明文落库。
- 服务端随机 32 字节会话令牌，Cookie `HttpOnly; SameSite=Lax`，30 天滑动过期；改密/停用即清会话。
- 登录、注册与写接口按 IP / 账号限流。
- 所有写接口要求 `application/json`，并校验同源 `Origin`。
- CSP、`nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: no-referrer`、`Permissions-Policy`。
- CSV 公式前缀（`= + - @ \t \r`）加 `'`；文本字段按 CSV 规则转义。
- 静态路径规范化 + 目录穿越拦截；请求体上限 256KB。
- 错键统计只保存单个可打印 ASCII 键位，不保存输入文本。
- 成绩防伪：前端拦截 paste/拖放，服务端按字符数与用时复算并拒绝异常 WPM/准确率（v1.1.1）。
- QA 隔离：`qa/*` 默认只连本机 `:8202` 隔离实例；`/qa/` 静态目录返回 404；浏览器 QA 口令只从 `TEMPO_QA_*` 环境变量读取。
- 发布链路：`tools/deploy_remote.sh` 先备份数据库再切代码，`TEMPO_SEED=0` 禁止在生产写入演示账号。

## 已知限制

- 无 HTTPS（沿用现有服务器安全组状态）；生产建议加反向代理与证书。无安全上下文时系统分享（`navigator.share`）与剪贴板 API 不可用，分享卡降级为 PNG 下载 + 保存提示（v1.2）。
- 移动端输入保持单字符策略：IME 整词上屏/自动纠错会被拒绝并有可见提示，建议英文键盘逐字输入（v1.2 D2）；整词放行需服务端会话证明，留待 v1.3。
- 移动端真机（iOS Safari / Android Chrome）键盘、TTS、旋转、200% 字体、读屏为人工回归项，见 `qa/mobile.py` 的 manual-only 清单（v1.2 D6）。
- IPA 字体覆盖常用 IPA 字符；极少数字体缺字时回退到系统音标字体。
- 发音依赖浏览器 `SpeechSynthesis` 的英语语音；不可用时按钮会明确提示并保留音标/释义。
- 分级课程的 547 个学术词中约 84 条在参考语料中没有释义，因此只作为打字材料，不进入释义词表。
- 演示账号仅用于验收；上线后请修改或关闭种子。
- 浏览器 QA 依赖 Playwright + Chromium，且 `qa/axe.min.js` 需在本地放置（不入库）；干净 clone 不能直接跑浏览器套件。CI（`.github/workflows/ci.yml`）只跑无浏览器门禁。

## 致谢

语料与题库来自参考项目 `123WDNMD123/ielts-typing-practice`（剑 13/17 真题原文、词表与表达库），仅用于学习与教学演示。界面、交互、动效与后端实现为本次重写。
