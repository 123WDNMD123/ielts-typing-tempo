# 动效说明 · Tempo Motion

> 全站只有 **一个** 动画引擎：`app/static/js/motion.js`。
> CSS 只负责声明令牌与静态终态；JS 只负责时间、几何与编排。

## 1. 原则

1. **单一时间源**：时长与缓动只在 `tokens.css` 定义原值，引擎读入后按档位换算。CSS 与 JS 不各写一套魔法数字。
2. **单一 rAF**：所有循环（计时、WPM 采样、Canvas 曲线）进入同一个 ticker；页面隐藏即停。
3. **空间关系由几何承担**：面板从触发它的元素飞到目的地；正文不被拉伸、不被模糊。飞行壳只装色块与边框，不装活文字。
4. **可打断**：每次转场有代际号；新转场取消旧动画、钉住终值、清除内联样式；克隆层不抢焦点。
5. **只合成 transform / opacity**：不逐帧改布局，不对大面积阴影或 `filter: blur()` 做动画，不在常驻动画上叠 `backdrop-filter`。
6. **降级不是停 CSS**：关闭档同时停掉 JS 循环、装饰动画与几何飞行；打字即时反馈保留。

## 2. 令牌

```css
--motion-base-tap: 90ms;
--motion-base-micro: 160ms;
--motion-base-base: 280ms;
--motion-base-macro: 460ms;
--motion-base-stagger: 28ms;
--ease: cubic-bezier(0.2, 0.7, 0.2, 1);
--ease-out: cubic-bezier(0.16, 1, 0.3, 1);
```

引擎在 `init()` 读取这些**原值**，再按档位写回有效值：

| 档位 | 系数 | tap | micro | base | macro | stagger |
|---|---|---|---|---|---|---|
| 完整 | 1.0 | 90ms | 160ms | 280ms | 460ms | 28ms |
| 精简 | 0.55 | 50ms | 88ms | 154ms | 253ms | 15ms |
| 关闭 | 0 | 0ms | 0ms | 0ms | 0ms | 0ms |

CSS 组件只消费 `--t-tap / --t-micro / --t-base / --t-macro / --stagger`，不直接读原值，避免「精简档下 JS 再乘 0.5」的二次减半。

系统 `prefers-reduced-motion: reduce` 在 store 层覆盖为 `off`，并通过 `matchMedia` 监听实时变化；设置面板会明确提示「系统已强制降级」。

## 3. 错峰分层

同一视图内的元素分成三层：

- 第 0 层：标题、主操作（延迟 0）；
- 第 1 层：正文、列表（`0.18 × base`）；
- 第 2 层：侧栏、辅助信息（`0.34 × base`）。

组内逐项延迟 `index × stagger`。实现：

```html
<div data-stagger data-layer="1"> … </div>
```

引擎给每个直接子元素写 `--i` 与 `--d`，CSS 计算
`transition-delay: calc(var(--d) + var(--i) * var(--stagger))`。
没有逐元素 `setTimeout`，没有各自为政的 keyframes。

## 4. 引擎 API

| API | 作用 |
|---|---|
| `motion.init(level)` | 读取令牌、监听可见性/尺寸、设置档位 |
| `motion.setLevel(level)` | 完整 / 精简 / 关闭；写回 CSS 有效值 |
| `motion.enterStagger(root)` | 给 `[data-stagger]` 组标记入场 |
| `motion.transitionView(out, in, dir)` | 房间切换：旧页 0.72D 淡出上移，新页 D 淡入上浮；代际号可打断 |
| `motion.flyTo(fromRect, toRect, duration)` | 独立飞行壳做非等比几何插值 |
| `motion.morph(from, toEl, options)` | v1.3 共享元素变形：壳从源元素/矩形飞到目标元素矩形（复用 flyTo 几何），壳不装文字，目标落定后淡入；options={duration,onLand}；代际可打断 |
| `motion.cancelMorph()` | v1.3 取消当前 morph：钉住终值、清除壳（舞台关闭/Esc 打断时调用） |
| `motion.revealText(root)` | 将 `[data-reveal-text]` 拆成词/短语遮罩，向上揭示；关闭档不拆分 |
| `motion.countNumbers(root)` / `countTo` | 数字从 0 计数到终值；单一 rAF；屏幕阅读器保留 `sr-only` 终值 |
| `motion.bindMagnets(root)` | `[data-magnet]` 精确指针磁吸，最大 4px；触屏/关闭档跳过 |
| `motion.bindLamps(root)` | `[data-lamp]` 纸张台灯高光，只移动一个 `translate3d` 光斑 |
| `motion.focusIn / focusOut(stage)` | 半专注：chrome 淡出、打字区不动 |
| `motion.startLoop(name, fn)` | 单 rAF 注册；隐藏暂停、恢复续接 |
| `motion.stopLoop(name)` | 注销循环；无循环时 cancelAnimationFrame |
| `motion.scrollTop()` | 尊重动效档位的滚动 |

内部状态：`gen`（转场代际）、`_viewAnims`（当前转场动画）、`loops`（rAF 回调）、`factor`（档位系数）。

## 5. 转场清单

| 场景 | 编排 | 时长 |
|---|---|---|
| 房间切换 | 旧页 opacity 1→0 / y 0→−6；新页 opacity 0→1 / y 10→0；组内三层错峰 | 0.72D / D |
| 设置页 | 触发按钮矩形 → 侧页矩形飞行壳（首帧误差 ≤2px）；飞行壳与侧页同纸色、无圆角/边框；真实内容在壳后同步淡入，壳最后 28% 行程淡出 | D |
| 设置关闭 | 真实侧页整体 `translateX` 滑出 180ms；不再生成空飞行壳，避免「圆角空框 → 直角内容」的边框跳变 | 180ms |
| 对话框 | 居中 14px 上浮 + 0.985 缩放 → 落定；scrim 同步 | D |
| 命令面板 | 顶部 −10px + 0.99 → 落定；列表瞬显 | micro |
| 词卡 | 8px 上浮 + 淡入；不改变打字区布局 | D |
| 复习翻面 | rotateY 0→180（3D，背面内容预旋转）；Esc 直接退出 | macro |
| 半专注 | chrome opacity → 0 / −4px；打字区边框与底色淡出；**宽度与光标不动** | D |
| 结果 | 结算面板进入；WPM 等数字 700ms 计数；刷新最佳时做一次印章式缩放 | 700ms / 1.2s |
| 标题 | 房间标题按 `Intl.Segmenter` 词/短语拆分遮罩，480ms 向上揭示，28ms 错峰 | 480ms + stagger |
| 台灯 | 今日句卡片的暖光跟随指针；仅一个光斑移动 `translate3d`，淡入淡出只动 opacity | pointer |
| Toast | 底部 8px 上浮 + 淡出 | D |
| 房间→舞台 morph（v1.3） | 素材馆卡片矩形→type-area 矩形飞行壳（首帧/落定误差≤2px）；壳不装文字；kicker/HUD/foot 落定后 0/80/140ms 错峰淡入；关闭档跳过 | 420ms |
| 结算数字长出（v1.3） | result-wpm scale(0.9)→1 + opacity，配合计数 | 460ms |
| 落墨（v1.3） | 刚输入字符 scale(0.96→1)+opacity，CSS keyframe，节流 12/s | 70ms |
| 错误微颤（v1.3） | 当前字符 translateX(±2px)，WAAPI，关闭档只染色 | 80ms |
| 印章（v1.3，仅最佳） | result-badge scale(1.25→1)+box-shadow 扩散 | 220ms |
| 节奏呼吸线（v1.3） | scaleX 呼吸（周期=真实平均按键间隔）+opacity（方差映射），单一 rAF | 实时 |
| 墨线跟随（v1.3） | 共享 .room-ink FLIP translateX+scaleX 在栏目间滑动，4px 过冲（cubic-bezier），关闭档瞬移 | 260ms |
| 返回落印（v1.3） | 已练行 status-dot scale(0.6→1)+opacity | 220ms |

所有几何飞行只作用于 `.flight` 壳（`position: fixed`，仅背景、边框、圆角），真实面板只做 opacity 淡入，因此文字永不被拉伸。

## 6. 可打断与状态收束

- 每次 `transitionView` 先 `cancelViewAnims()`；旧动画 `cancel()`，不等待 finished。
- `gen` 不匹配时不清理 DOM（交给下一轮）；下一轮渲染前会移除多余 `.view-layer`，避免残影叠层。
- 动画结束后清除 `is-entering`、`position/top/left/width/opacity/transform` 内联样式。
- 快速 A→B→A：hash 变化触发新代际；旧层被移除，新层重新入场；不会出现重复 ID。
- 浮层/弹窗打开时练习计时暂停；关闭后顺延，不补计离开时间。
- 页面隐藏：rAF 循环停，引擎 `pause()`；返回后自动续接。
- `[data-motion="off"]` 同时把 CSS 过渡压到 1ms；JS 的飞行与循环直接跳过。

## 7. 性能红线

- 只对 `transform` / `opacity` 做合成动画；不逐帧修改 `width/height/top/left`、不读布局后写。
- 字号与行高在打字过程中不变；当前字符只换颜色与 2px 底线，避免 reflow。
- WPM 曲线用 Canvas，按 500ms 采样；不在每次按键重绘。
- 列表渲染一次性构建；更新只改变化的字符 span（篇章模式）。
- 键盘 61 个键帽是静态 DOM；热力只切换 class/opacity。
- 页面隐藏或元素离屏时暂停；无每元素独立 rAF。
- 目标：普通笔记本与中端手机 60fps；转场无 >100ms 长任务；无累积布局偏移。

## 8. 验收方式

`qa/` 下的 Playwright 脚本会在真实 Chromium 中测量：

1. 连续 20 次随机切换房间：`.view-layer` 数量 ≤1、无重复 ID、焦点不在克隆层、无 console/pageerror。
2. 快速 A→B→A 30 次：状态正确、无内联样式残留、无重复 `data-stagger` 播放。
3. 设置面板：首帧飞行壳与触发按钮矩形误差 ≤2px；落定后与真实面板边缘无 1px 以上接缝。
4. 专注模式：首键进入、Esc 退出、打字区 `getBoundingClientRect()` 不变、`document.activeElement` 始终是输入框。
5. `requestAnimationFrame` 帧率与 PerformanceObserver 长任务（目标 <100ms）。
6. 关闭档：`getAnimations().length === 0`（除即时 CSS），无 rAF 循环。

结果与截图见 [QA.md](QA.md)。
