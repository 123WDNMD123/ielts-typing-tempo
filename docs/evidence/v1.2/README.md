# v1.2 移动端回归证据（2026-12-18）

来源：ECS 隔离目录 `/root/tempo-v12-qa`（生产未触碰），Chromium 133 headless + Playwright 1.65.3。

| 文件 | 内容 |
|---|---|
| `mobile.json` | 移动设备矩阵完整结果：**261/261 PASS**，0 defect，0 contract-missing，2 项预期 SKIP（768/844 侧栏 sheet 无底部把手契约）；含 manual-only 清单（D6 真机项） |
| `lighthouse-v12-summary.json` | Lighthouse 12.2.1 移动端摘要：**97/100/100/100**；FCP 1.6s、LCP 2466ms、TBT 0、CLS 0.005、SI 1.6s（完整报告在服务器 `qa/lighthouse-v12.json`） |
| `mobile-320x568-today.png` | 320×568（SE）今日页 |
| `mobile-360x740-today.png` | 360×740 今日页 |
| `mobile-390x844-keyboard.png` | 390×844 键盘弹起态舞台（紧凑布局 + sticky 页脚） |
| `mobile-414x896-today.png` | 414×896 今日页 |
| `mobile-768x1024-today.png` | 768×1024 平板竖屏（顶部栏目，无 dock，D1） |
| `mobile-844x390-keyboard.png` | 横屏 844×390 键盘态（可视高 170px，当前字符与 CTA 均可见） |

其余 58 张场景截图在服务器 `qa/shots/mobile-*.png`。真机录屏/截图（F2）待所有者设备配合后补充。
结果解读与修复过程见 `docs/QA.md` §12。