// 循线辅助专项台架：玩家「不操作方向」（鼠标居中，只踩空格油门），
// 验证「自动循线 + 自动刹车 + 弯中收油」能不能把车稳定带在赛道上。
// 与 src/40_ui.js 的 readInput 辅助分支同源逻辑（引擎层的 lineAssist / brakeTargetSpeed）。
// 用法: node f1_race_build/sim_assist.mjs [赛道] [圈数] [solo|traffic]
import fs from 'fs';
import vm from 'vm';
import path from 'path';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const src = ['src/00_data.js', 'src/10_tracks.js', 'src/20_engine.js', 'src/25_session.js']
  .map(p => fs.readFileSync(path.join(HERE, p), 'utf8')).join('\n');
const ctx = { console, Math, Date, JSON };
vm.createContext(ctx);
vm.runInContext(src + `
;globalThis.__F1 = F1; globalThis.__TRACKS = TRACK_GEOM; globalThis.__ENGINE = F1_ENGINE; globalThis.__SESSION = F1_SESSION;
`, ctx);
const { __F1, __TRACKS, __ENGINE, __SESSION } = ctx;

// 环境变量可覆盖辅助参数，便于扫参
for (const k of ['margin', 'lookBase', 'lookSpeed', 'damp', 'brakeFactor', 'offLook', 'gripFactor']) {
  if (process.env['AST_' + k.toUpperCase()] != null) __ENGINE.ASSIST_CFG[k] = +process.env['AST_' + k.toUpperCase()];
}
const trackId = process.argv[2] || 'shanghai';
const laps = parseInt(process.argv[3] || '6', 10);
const solo = (process.argv[4] || 'traffic') === 'solo';

const geo = __TRACKS.tracks.find(t => t.id === trackId);
const track = new __ENGINE.Track(geo);

const teams = __F1.TEAMS.slice(0, 6);
const cars = []; let id = 0;
const pt = teams[0];
const player = new __ENGINE.Car({ team: pt, driver: pt.drivers[0], isPlayer: true, id: id++ });
cars.push(player);
if (!solo) {
  for (const t of teams) for (const d of t.drivers) {
    if (t.id === pt.id && d.num === pt.drivers[0].num) continue;
    cars.push(new __ENGINE.Car({ team: t, driver: d, isPlayer: false, id: id++ }));
  }
}
for (const c of cars) if (!c.isPlayer) c.ai = new __ENGINE.AIDriver(c, track, c.driver.skill * 0.98);

const s = new __SESSION.Session({
  mode: 'race', track, cars, player,
  difficulty: 'pro', weather: 'dry', raceLaps: laps
});

const dt = 1 / 60;

/* 复刻 UI 的 readInput 辅助分支 */
function driveAssist(car) {
  let thr = 1, brk = 0, steer = 0, kappaCmd = 0, kappaRaw = 0, capA = 0;
  const A = __ENGINE.lineAssist(car, track);
  car._astDbg = A || {};
  if (A) { steer = A.steer; kappaCmd = A.kappaCmd; kappaRaw = A.kappaRaw || A.kappaCmd; capA = A.capA; }
  // 弯中收油
  if (kappaCmd && capA > 0) {
    const gripUse = Math.min(1, (Math.abs(kappaCmd) * car.speed * car.speed) / capA);
    thr = Math.max(0, thr * (1 - 0.88 * gripUse));
  }
  // 自动刹车（与 UI 同源：滞回 + 平滑收油）
  let autoBrake = 0;
  if (!car.offTrack && car.speed > 8) {
    const vTarget = __ENGINE.brakeTargetSpeed(car, track, undefined, undefined, kappaRaw);
    const over = car.speed - vTarget;
    if (over > 0.6) car._abOn = true; else if (over < -0.4) car._abOn = false;
    if (car._abOn) {
      autoBrake = Math.min(1, Math.max(0, over) / 7 + 0.12);
      thr = Math.max(0, thr * Math.max(0, 1 - autoBrake * 3.5));
    }
  } else car._abOn = false;
  if (autoBrake > brk) brk = autoBrake;
  car.autoBrake = autoBrake;
  car.input.steer += (steer - car.input.steer) * Math.min(1, dt * 30);
  car.input.throttle = thr;
  car.input.brake = brk;
}

let offCount = 0, wasOff = false, maxLat = 0, stuckCount = 0, wasStuck = false;
let minSpeedOnTrack = 1e9, autoBrakeFrames = 0, slipFrames = 0;
const offLog = [];
const ring = [];            // 环形缓冲：保留最近 3 秒的轨迹
const RING = +(process.env.AST_RING || 180);
let traceUntil = 0;
let steps = 0;
const maxSteps = 60 * 60 * 60;
while (s.phase !== 'over' && steps < maxSteps) {
  if (process.env.AST_NOINCIDENT) s.incidentTimer = 1e9;   // 关掉随机事故，排除干扰
  driveAssist(player);
  s.update(dt);
  steps++;

  const A = player._astDbg || {};
  ring.push({ t: +s.clock.toFixed(2), s: +player.s.toFixed(0), lat: +(player.lat || 0).toFixed(2),
    kmh: Math.round(player.speed * 3.6), yr: +player.yawRate.toFixed(3),
    k: +(A.kappaCmd || 0).toFixed(4), as: +(A.steer || 0).toFixed(3),
    thr: +player.input.throttle.toFixed(2), brk: +player.input.brake.toFixed(2),
    ab: +(player.autoBrake || 0).toFixed(2), surf: player.surface, off: !!player.offTrack,
    e: +(A.ePerp || 0).toFixed(2), look: +(A.look || 0).toFixed(0) });
  if (ring.length > RING) ring.shift();

  const off = !!player.offTrack;
  if (off && !wasOff) {
    offCount++;
    offLog.push(`  t=${s.clock.toFixed(1)}s lat=${(player.lat || 0).toFixed(1)} kmh=${Math.round(player.speed * 3.6)}`);
    if (process.env.AST_TRACE && offCount <= +process.env.AST_TRACE) {
      console.log(`--- 第 ${offCount} 次出界前 ${(RING / 60).toFixed(1)} 秒轨迹 ---`);
      const win = ring.slice(-RING);
      win.forEach(r => {
        // 只打印有信息量的帧：横向偏差大、或转向接近饱和、或在刹车
        const interesting = Math.abs(r.lat) > 2.5 || Math.abs(r.as) > 0.7 || r.ab > 0.1 || r.off;
        if (interesting || process.env.AST_ALL) console.log(
          `   t=${r.t} s=${r.s} lat=${r.lat} v=${r.kmh} yr=${r.yr} k=${r.k} as=${r.as} e=${r.e} look=${r.look} thr=${r.thr} brk=${r.brk} ab=${r.ab} ${r.surf} off=${r.off}`);
      });
      traceUntil = steps + 60;
    }
  }
  if (traceUntil && steps <= traceUntil) {
    const r = ring[ring.length - 1];
    console.log(`  +${((steps - traceUntil + 60) / 60).toFixed(2)}s t=${r.t} s=${r.s} lat=${r.lat} v=${r.kmh} yr=${r.yr} k=${r.k} as=${r.as} e=${r.e} thr=${r.thr} brk=${r.brk} ab=${r.ab} ${r.surf} off=${r.off}`);
    if (steps >= traceUntil) traceUntil = 0;
  }
  wasOff = off;
  maxLat = Math.max(maxLat, Math.abs(player.lat || 0));
  if (!off) minSpeedOnTrack = Math.min(minSpeedOnTrack, player.speed);
  if (player.autoBrake > 0.12) autoBrakeFrames++;
  if (player.tcActive || player.escActive) slipFrames++;

  const stuck = off && player.speed < 7;
  if (stuck && !wasStuck) stuckCount++;
  wasStuck = stuck;
}

console.log(`\n=== 循线辅助专项 · ${trackId} · ${laps} 圈 · ${solo ? '无交通' : '有交通'} ===`);
console.log(`完成圈数   : ${player.lap}`);
console.log(`出界次数   : ${offCount}`);
console.log(`陷车次数   : ${stuckCount}`);
console.log(`最大横向偏差: ${maxLat.toFixed(1)} m`);
console.log(`赛道最低速 : ${(minSpeedOnTrack * 3.6).toFixed(1)} km/h`);
console.log(`自动刹车占比: ${(autoBrakeFrames / steps * 100).toFixed(1)}%`);
console.log(`TC/ESC 帧数 : ${slipFrames}`);
console.log(`阶段/用时  : ${s.phase} / ${Math.round(s.clock)}s`);
if (process.env.AST_QUIET) {
  console.log(`SUMMARY|${trackId}|${solo ? 'solo' : 'traffic'}|laps=${player.lap}|off=${offCount}|stuck=${stuckCount}|maxLat=${maxLat.toFixed(1)}|minV=${(minSpeedOnTrack * 3.6).toFixed(0)}|t=${Math.round(s.clock)}|phase=${s.phase}|fuel=${Math.round(player.fuel)}|v=${Math.round(player.speed*3.6)}|d=${Math.round(player.distance)}|fin=${!!player.finished}`);
} else if (offLog.length) { console.log('出界明细:'); offLog.slice(0, 24).forEach(l => console.log(l)); }
