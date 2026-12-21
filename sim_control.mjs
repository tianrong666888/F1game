// 操控专项台架：模拟「鼠标增量转向 + 空格油门」的玩家操作，统计出界率与打滑次数
// 用法: node f1_race_build/sim_control.mjs [赛道] [圈数]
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

const trackId = process.argv[2] || 'shanghai';
const laps = parseInt(process.argv[3] || '8', 10);

const geo = __TRACKS.tracks.find(t => t.id === trackId);
const track = new __ENGINE.Track(geo);

const teams = __F1.TEAMS.slice(0, 6);
const cars = []; let id = 0;
const pt = teams[0];
const player = new __ENGINE.Car({ team: pt, driver: pt.drivers[0], isPlayer: true, id: id++ });
cars.push(player);
for (const t of teams) for (const d of t.drivers) {
  if (t.id === pt.id && d.num === pt.drivers[0].num) continue;
  cars.push(new __ENGINE.Car({ team: t, driver: d, isPlayer: false, id: id++ }));
}
for (const c of cars) c.ai = new __ENGINE.AIDriver(c, track, c.isPlayer ? 0.99 : c.driver.skill * 0.98);

const s = new __SESSION.Session({
  mode: 'race', track, cars, player,
  difficulty: 'pro', weather: 'dry', raceLaps: laps
});

// 模拟玩家的「鼠标 + 空格」操作：
// - 空格按住 = 全油门
// - 鼠标增量转向：由一个简易驾驶员模型产生（看弯道方向打方向）
const mouse = { steer: 0 };
function mouseDrive(car, tr) {
  // 目标点：前方 25 m 处的赛车线
  const look = 18 + car.speed * 0.55;
  const tgtS = car.s + look;
  const ti = tr.idxAt(((tgtS % tr.total) + tr.total) % tr.total);
  const tj = (ti + 1) % tr.n;
  const yaw = Math.atan2(tr.cz[tj] - tr.cz[ti], tr.cx[tj] - tr.cx[ti]);
  const nx = -Math.sin(yaw), nz = Math.cos(yaw);
  const tx = tr.cx[ti], tz = tr.cz[ti];
  // 目标点横向偏差（相对车头）
  const dx = tx - car.x, dz = tz - car.z;
  const c = Math.cos(car.yaw), sn = Math.sin(car.yaw);
  const fwd = dx * c + dz * sn;
  const side = dx * -sn + dz * c;
  // 期望转向：把车头对准目标（横向偏差 → 转向量）
  let want = Math.max(-1, Math.min(1, side / Math.max(4, look * 0.55)));
  // 模拟人手：按新方案（绝对位置映射）——把目标转向换算成鼠标归一化位置
  const DEAD = 0.08, FULL = 0.55;
  const mag = Math.min(1, Math.abs(want));
  let n = 0;
  if (mag > DEAD) {
    const t = Math.min(1, (mag - DEAD) / (FULL - DEAD));
    n = Math.sign(want) * t;
  }
  mouse.steer = n;
  return mouse.steer;
}

let offCount = 0, slipEvents = 0, maxLat = 0;
let wasOff = false, wasSlip = false;
const dt = 1 / 60;
let steps = 0;
const maxSteps = 60 * 60 * 60;
while (s.phase !== 'over' && steps < maxSteps) {
  // 玩家输入（空格油门 + 鼠标转向）
  // 提前刹车：按前方曲率算目标速度（真实玩家会做的动作）
  const ahead = track.idxAt(((player.s + Math.max(20, player.speed * 1.4)) % track.total));
  const kap = Math.abs(track.kappa[ahead] || 0);
  const vCorner = Math.sqrt(7.0 / Math.max(kap, 1e-4));
  const vTarget = Math.min(85, vCorner);
  const thr = player.speed < vTarget ? 1 : 0;
  const brk = player.speed > vTarget * 1.12 ? Math.min(1, (player.speed - vTarget) / 12) : 0;
  player.input.throttle = thr;
  player.input.brake = brk;
  const st = mouseDrive(player, track);
  // 复刻 UI 的速度自适应增益
  const spdFactor = Math.max(0.45, Math.min(1, 1 - (Math.abs(player.vLong) - 14) / 110));
  const st2 = st * spdFactor;
  player.input.steer += (st2 - player.input.steer) * Math.min(1, dt * 18);

  s.update(dt);
  steps++;

  const off = !!player.offTrack;
  if (off && !wasOff) offCount++;
  wasOff = off;
  maxLat = Math.max(maxLat, Math.abs(player.lat || 0));

  const slip = player.tcActive || player.escActive;
  if (slip && !wasSlip) slipEvents++;
  wasSlip = slip;
}

console.log(`\n=== 鼠标操控专项 · ${trackId} · ${laps} 圈 ===`);
console.log(`完成圈数 : ${player.lap}`);
console.log(`出界次数 : ${offCount}`);
console.log(`最大横向偏差: ${maxLat.toFixed(1)} m`);
console.log(`TC/ESC 介入次数: ${slipEvents}`);
console.log(`末圈速   : ${Math.round(player.speed * 3.6)} km/h`);
console.log(`轮胎磨损 : ${(player.tyre.wear * 100).toFixed(1)}%  剩余 ${player.tyre.remainingLaps().toFixed(1)} 圈`);
console.log(`燃油     : ${Math.round(player.fuel)} kg`);
console.log(`阶段     : ${s.phase}  用时 ${Math.round(s.clock)}s`);
