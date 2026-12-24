# F1 2026 驾驶赛

像素风俯视角 F1 驾驶游戏，单 HTML 文件、离线独立运行（零外部请求）。

## 截图

| 车库选车 | 比赛画面 |
|---|---|
| ![车库选车](docs/screenshots/01-garage.png) | ![比赛画面](docs/screenshots/02-race.png) |

| 进站换胎 | 操作说明 |
|---|---|
| ![进站换胎](docs/screenshots/03-pit.png) | ![操作说明](docs/screenshots/04-help.png) |

## 直接游玩

- 下载 `dist/F1 2026 驾驶赛.html`，双击用浏览器打开即可；或解压 `dist/F1 2026 驾驶赛.zip`。
- 无需联网、无需安装。

## 操作

| 操作 | 按键 |
|---|---|
| 转向 | 鼠标左右 / `←` `→`（或 `A` `D`） |
| 加速 | `空格` / `↑`（或 `W`） |
| 刹车 | 鼠标左键 / `↓`（或 `S`） |
| 直道模式 | `Shift` |
| 超车模式 | `E` |
| 进站 | `P` |
| 回到赛道 | `R` |
| 帮助 | `H` |
| 暂停 | `Esc` |

键盘驾驶：按任意方向键或 WASD 自动切换到键盘方案；移动鼠标并点左键切回鼠标方案。

## 从源码构建

```bash
python build.py      # 内联 src/*.js、style_pixel.css、BGM，输出 ../F1 2026 驾驶赛.html
python pack_zip.py   # 打包为 ../F1 2026 驾驶赛.zip 并校验
```

构建产物在仓库上一级目录（`build.py` 中的 `ROOT`）。依赖 Python 3；无需第三方库。

## 目录结构

```
src/00_data.js       规则常量、车队/车手数据
src/10_tracks.js     赛道几何与速度剖面
src/20_engine.js     物理引擎、轮胎、循线辅助、AI
src/25_session.js    比赛规则、进站、碰撞损坏、旗语
src/30_pixel.js      像素渲染
src/40_ui.js         输入、HUD、音效、比赛流程
shell.html           HTML 外壳
style_pixel.css      样式
theme_96k.m4a        F1 主题曲背景音乐源
build.py             单文件构建脚本
pack_zip.py          ZIP 打包与校验
tracks/              赛道中心线 / 赛车线数据
test_keyboard.mjs    Playwright 方向键端到端测试
sim_*.mjs            规则 / 物理 / 进站等台架测试
progress.md          开发进度与备注
dist/                构建产物（HTML + ZIP）
```

## 游戏内容

- 像素风俯视图，10 站随机天气与预报，排位赛、正赛、冲刺赛
- 旗语、安全车 / 红旗、两胎规则、三种配方、燃油限制
- 轮胎磨损与退化、TC / ESC、自动刹车与循线辅助
- 碰撞损坏：前翼 / 尾翼 / 底板 / 悬挂 / 动力单元分部件损伤，进站可更换
- F1 主题曲背景音乐（可开关）与粗厚合成引擎声（可开关）
