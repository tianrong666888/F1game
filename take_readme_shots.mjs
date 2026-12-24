// 为 README 截取游戏画面：车库 / 比赛 / 进站面板 / 帮助面板
import { chromium } from 'playwright';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HTML = path.join(__dirname, 'dist', 'F1 2026 驾驶赛.html');
const OUT = path.join(__dirname, 'docs', 'screenshots');
fs.mkdirSync(OUT, { recursive: true });
const exe = 'C:/Users/17336/AppData/Local/ms-playwright/chromium-1260/chrome-win64/chrome.exe';

const browser = await chromium.launch({ headless: true, executablePath: exe });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const errors = [];
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', e => errors.push('PAGEERROR ' + e.message));

await page.goto('file:///' + HTML.replace(/\\/g, '/'));
await page.waitForTimeout(900);

// 1) 车库 / 选车界面
await page.screenshot({ path: path.join(OUT, '01-garage.png') });
console.log('shot 01-garage');

// 进入比赛
await page.click('#startBtn');
await page.waitForTimeout(600);
await page.evaluate(() => window.advanceTime(5000));   // 过发车灯
await page.waitForTimeout(300);
await page.evaluate(() => window.advanceTime(6000));   // 跑一段
await page.waitForTimeout(400);

// 2) 比赛画面（HUD 完整）
await page.screenshot({ path: path.join(OUT, '02-race.png') });
console.log('shot 02-race');

// 3) 进站面板（按 P）
const d = await page.evaluate(() => window.__dbg());
if (d.screen === 'race' && d.phase) {
  await page.keyboard.press('p');
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUT, '03-pit.png') });
  console.log('shot 03-pit');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
}

// 4) 帮助面板（按 H）
await page.keyboard.press('h');
await page.waitForTimeout(500);
await page.screenshot({ path: path.join(OUT, '04-help.png') });
console.log('shot 04-help');

console.log('console errors:', errors.length, errors.slice(0, 3).join(' | '));
await browser.close();
