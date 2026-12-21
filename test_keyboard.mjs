// 方向键驾驶端到端测试：↑加速 / ↓刹车 / ←→转向 / 键盘模式切换
import { chromium } from 'playwright';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HTML = path.join(__dirname, '..', 'F1 2026 驾驶赛.html');
const exe = 'C:/Users/17336/AppData/Local/ms-playwright/chromium-1260/chrome-win64/chrome.exe';

const log = [];
const P = (...a) => { log.push(a.join(' ')); console.log(...a); };

const browser = await chromium.launch({ headless: true, executablePath: exe });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', e => errors.push('PAGEERROR ' + e.message));

await page.goto('file:///' + HTML.replace(/\\/g, '/'));
await page.waitForTimeout(500);

// 进入比赛
await page.click('#startBtn');
await page.waitForTimeout(400);

const dbg = () => page.evaluate(() => window.__dbg());
const step = (ms) => page.evaluate(m => window.advanceTime(m), ms);

let d = await dbg();
P('起步前 screen=%s phase=%s mode=%s', d.screen, d.phase, d.inputMode);
if (d.screen !== 'race') { P('FAIL 未进入比赛'); await browser.close(); process.exit(1); }

// 推进过发车灯（起步倒计时），用无输入先跑一小段
await step(4500);
d = await dbg();
P('发车灯后 phase=%s lights=%s kmh=%d', d.phase, d.lights, d.cars.find(c => c.isPlayer).kmh);

// ---- 测试 1：↑ 加速 ----
await page.keyboard.down('ArrowUp');
await step(2500);
let dUp = await dbg();
const pUp = dUp.cars.find(c => c.isPlayer);
P('[↑加速] inputMode=%s throttle=%s kmh=%d', dUp.inputMode, dUp.input.throttle, pUp.kmh);
await page.keyboard.up('ArrowUp');
const accelOK = dUp.inputMode === 'keyboard' && dUp.input.throttle > 0.5 && pUp.kmh > 20;

// ---- 测试 2：↓ 刹车 ----
await page.keyboard.down('ArrowDown');
await step(1200);
let dDn = await dbg();
const pDn = dDn.cars.find(c => c.isPlayer);
P('[↓刹车] inputMode=%s brake=%s kmh=%d', dDn.inputMode, dDn.input.brake, pDn.kmh);
await page.keyboard.up('ArrowDown');
const brakeOK = dDn.input.brake > 0.5 && pDn.kmh < pUp.kmh;

// ---- 测试 3：→ 右转 ----
await page.keyboard.down('ArrowRight');
await step(400);
let dR = await dbg();
P('[→右转] steer=%s', dR.input.steer);
await page.keyboard.up('ArrowRight');
const rightOK = dR.input.steer > 0.3;

// ---- 测试 4：← 左转 ----
await page.keyboard.down('ArrowLeft');
await step(400);
let dL = await dbg();
P('[←左转] steer=%s', dL.input.steer);
await page.keyboard.up('ArrowLeft');
const leftOK = dL.input.steer < -0.3;

// ---- 测试 5：鼠标左键切回鼠标方案 ----
await page.mouse.click(640, 400);
await step(100);
let dM = await dbg();
P('[鼠标切回] inputMode=%s', dM.inputMode);
const mouseBackOK = dM.inputMode === 'mouse';

P('--- 结果 ---');
P('↑加速=%s ↓刹车=%s →右转=%s ←左转=%s 鼠标切回=%s',
  accelOK, brakeOK, rightOK, leftOK, mouseBackOK);
P('控制台错误数=%d', errors.length);
if (errors.length) P('错误: ' + errors.slice(0, 3).join(' | '));

const allOK = accelOK && brakeOK && rightOK && leftOK && mouseBackOK && errors.length === 0;
P(allOK ? 'ALL_PASS' : 'FAIL');

// 截图最后状态
await page.screenshot({ path: path.join(__dirname, 'shots', 'keyboard_test.png') });

await browser.close();
process.exit(allOK ? 0 : 1);
