# v1.3 纸墨丝滑版回归证据（2026-12-18）

来源：ECS 隔离目录 `/root/tempo-v13-qa`（:8203，生产未触碰），Chromium 133 headless + Playwright 1.65.3。

| 文件 | 内容 |
|---|---|
| `mobile.json` | v1.3 代码下移动设备矩阵：**261/261 PASS**，0 defect，0 contract-missing，2 预期 SKIP（v1.2 零回归） |
| `lighthouse-v13-summary.json` | Lighthouse 12.2.1 移动端：**97/100/100/100**；FCP 1.57s、LCP 2576ms、TBT 0、CLS 0.005、SI 1.57s（完整报告服务器 `qa/lighthouse-v13.json`） |
| `mobile-390x844-keyboard.png` | 390×844 键盘弹起态舞台（v1.3 落墨/节奏线挂载后的紧凑布局） |
| `mobile-768x1024-today.png` | 768×1024 平板竖屏今日页（顶部栏目 + 墨线，纸纹一句卡） |

契约 A–R 的逐条结果见 `docs/QA.md` §13；八套既有套件 + mobile 全绿。其余场景截图在服务器 `qa/shots/`。