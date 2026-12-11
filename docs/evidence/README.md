# Tempo · QA 证据

本目录是真实浏览器（Chromium 133 / Playwright 1.65.3）在阿里云 ECS 上对
Tempo v1.1.0 的验收产物。功能回归运行在与生产同代码、同静态资源的隔离实例 `:8202`（QA 数据库），
避免触碰线上账号与成绩；`26-login-nodemo.png` 与 `38-prod-effects-today.png` 取自线上 `:8200`。
原始 QA 产物目录为服务器 `qa/shots/`（已 gitignore，不再写入 `app/static/`）；`/qa/` 静态访问自 v1.1.1 起返回 404。

| 文件 | 说明 |
|---|---|
| `01-today-guest.png` | 游客今日页（1440×900） |
| `02-today-student.png` | 学生今日页：连续 6 天、今日字符、5 个到期复习 |
| `03-practice.png` | 训练场四模式 |
| `04-library.png` | 素材馆：78 个分级批次、筛选与开练 |
| `05-review.png` | 生词本：来源筛选、到期数、清空/重置 |
| `06-stats.png` | 手记：累计轮次、正确字符、最佳 WPM、趋势与打卡 |
| `07-settings.png` | 调校侧页：主题色选中态、动效、声音、输入 |
| `08-mobile-today.png` | 移动端 390×844 今日页 |
| `09-mobile-practice.png` | 移动端训练场 |
| `10-stage-daily.png` | 词汇练习舞台（未开始） |
| `11-word-card.png` | 半专注 + 逐词释义卡（含音标/释义/发音/收藏） |
| `12-result.png` | 结算：46.4 WPM / 100% / 69 字符 / 18 秒 / 个人最佳 |
| `13-stats.png` | 保存后手记 |
| `14-speed-focus.png` | 速度测试：首个按键后计时进入专注模式 |
| `15-review-front.png` / `16-review-back.png` | SM-2 复习卡正反面，四档间隔预览 |
| `17-review-summary.png` | 复习总结 |
| `18-teacher.png` | 教师：班级汇总、排行、学生明细 |
| `19-admin.png` | 管理员：账号管理与 CSV 导出 |
| `20-settings-flight.png` | 设置飞行壳首帧（几何误差实测 0px） |
| `21-focus.png` | 专注模式（打字区几何不变） |
| `22-share.png` | 分享卡预览 |
| `23-dark-today.png` / `24-dark-stats.png` | 深色主题（独立配色，非反色） |
| `25-video-frame.png` | 录屏中的专注打字帧 |
| `26-login-nodemo.png` | 登录框已隐藏演示账号提示 |
| `27-settings-session-before.png` | 1568×1045 练习中打开设置前（复现视口） |
| `28-settings-open-start.png` | 设置打开首帧：飞行壳与触发按钮同源 |
| `29-settings-open-mid.png` | 设置打开中段：壳与真实面板同纸色、直角、无边框跳变 |
| `30-settings-open-settled.png` | 设置落定 |
| `31-settings-close-mid.png` | 关闭中：真实面板滑出，无空飞行壳 |
| `32-settings-dark-open.png` | 深色主题设置打开 |
| `33-effects-today.png` | v1.1 房间标题遮罩落定后的今日页 |
| `34-effects-lamp.png` | v1.1 纸张台灯跟随指针（今日句卡片） |
| `35-effects-stats-counting.png` | v1.1 手记汇总数字计数中（路由过渡帧） |
| `36-effects-stats-final.png` | v1.1 手记汇总数字落定 |
| `37-effects-result.png` | v1.1 结算 WPM 数字计数落定 |
| `38-prod-effects-today.png` | v1.1 生产实例（`:8200`）今日页：标题遮罩落定、台灯可见 |
| `share-card.png` | 1200×675 分享卡原图（不含登录账号） |
| `tempo-motion.webm` | 房间切换 / 设置飞行 / 专注打字录屏（约 3MB） |
| `a11y.json` | axe 4.10.2 全表面扫描结果（0 violations） |
| `lighthouse.json` | Lighthouse 12 移动端报告：Perf 95 / A11y 100 / BP 100 / SEO 100 |

复现脚本与步骤见仓库 `qa/` 与 [`docs/QA.md`](../QA.md)。v1.1.1 为安全/修复版本，未重跑浏览器全量，本目录截图仍对应 v1.1.0。
