# F1 2026 驾驶赛 — 开发进度

Original prompt: 制作 F1 驾驶游戏（真实赛道/车队/车手、F1 规则、单 HTML 离线运行）；后续迭代为像素风俯视图、随机天气、比赛事故、轮胎磨损、碰撞损坏与部件更换、F1 主题曲 BGM、粗厚引擎声、ZIP 独立运行包、方向键键盘驾驶、上传 GitHub 并以此为主仓库维护。

## 主仓库（后续在此维护）
- `https://github.com/tianrong666888/F1game`（分支 main，公开）
- 本地工作副本：`f1_race_build/`（git remote origin 指向上述仓库）
- 首次上传 68 文件，commit `654faeab1194`；通过 GitHub REST API 上传（git push 受沙箱 SSL 502 阻断）。
- 含 token 的脚本 `push_github.py` 已加入 .gitignore，严禁入库。

## 交付物
- `F1 2026 驾驶赛.html`（单文件离线，约 3.9 MB）
- `F1 2026 驾驶赛.zip`（HTML + 使用说明.txt，约 2.5 MB）
- 构建链：`build.py`（内联 JS/CSS/BGM + CSP）、`pack_zip.py`（打包+校验）

## 最近一次改动：方向键键盘驾驶（2026-12-21）
需求：↑加速 / ↓刹车 / ←→转向。

原状态：方向键映射其实已存在，但有两个缺陷——
1. 只有左右键才切换到键盘模式，按 ↑ 加速时鼠标残留位置仍在转向；
2. 键盘转向绕过了速度自适应增益（高速满舵易打滑）。

修复（src/40_ui.js + shell.html）：
- keydown 中任意方向键或 WASD 都切换到键盘模式（`w/a/s/d/arrowup/arrowdown/arrowleft/arrowright`）；
- 键盘转向纳入速度自适应，下限 0.65（保证高速转向力）；
- `__dbg()` 增加只读 `inputMode` 与 `input{steer,throttle,brake}` 测试钩子；
- 帮助面板/操控提示条/车库信息栏文案更新。

验证：`f1_race_build/test_keyboard.mjs`（Playwright）端到端 ALL_PASS——
↑加速 throttle=0.9→89km/h、↓刹车 brake=1→24km/h、→右转 steer=0.997、←左转 steer=-0.992、鼠标左键切回 mouse 模式，控制台 0 错误。截图 `shots/keyboard_test.png` 已目视确认。

## 环境备注
- Playwright 已 npm 安装（--no-save），完整 Chromium 在 `C:/Users/17336/AppData/Local/ms-playwright/chromium-1260/chrome-win64/chrome.exe`（headless shell 未下载成功，测试脚本用 executablePath 指向完整 chrome）。
- 沙箱内 `node script.mjs | tail` 有时吞输出 → 测试脚本重定向到文件再 cat。

## TODO / 遗留
- `sim_rules.mjs` 在 2026-12-20 的一次后台重跑中卡死（6 分钟 0 输出）已 kill；规则回归此前 50/0 通过，本次键盘改动未触及规则/物理。
- 引擎声、BGM、碰撞损坏等更早改动见 `.workbuddy/memory/2026-12-20.md`。

## README 截图（2026-12-24）
- `take_readme_shots.mjs`（Playwright，1440×900）从 `dist/F1 2026 驾驶赛.html` 截取 4 张画面到 `docs/screenshots/`：
  01-garage（车库选车）、02-race（比赛 HUD）、03-pit（进站换胎面板）、04-help（操作说明）。
- 已逐张目视确认；0 控制台错误。README「截图」段落用 Markdown 表格引用 4 张图。
- `.gitignore` 增加 `!docs/screenshots/` 与 `!docs/screenshots/*.png` 例外，使截图可入库（`git check-ignore` 验证生效）。
- 已通过 sync_one.py 上传 4 图 + README + .gitignore + take_readme_shots.mjs 到 tianrong666888/F1game。
