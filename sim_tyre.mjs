// 轮胎模型台架：验证磨损/温度/抓地力随圈数演化的规律
// 用法: node f1_race_build/sim_tyre.mjs
import fs from 'fs';
import vm from 'vm';
import path from 'path';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const src = ['src/00_data.js', 'src/10_tracks.js', 'src/20_engine.js']
  .map(p => fs.readFileSync(path.join(HERE, p), 'utf8')).join('\n');
const ctx = { console, Math, Date, JSON };
vm.createContext(ctx);
vm.runInContext(src + `
;globalThis.__F1 = F1; globalThis.__TRACKS = TRACK_GEOM; globalThis.__ENGINE = F1_ENGINE;
`, ctx);
const { __F1, __TRACKS, __ENGINE } = ctx;

const trackId = process.argv[2] || 'shanghai';
const geom = __TRACKS.tracks.find(t => t.id === trackId);
const tr = new __ENGINE.Track(geom);
const lapKm = tr.total / 1000;
const DEG = (__F1.CIRCUITS[trackId] && __F1.CIRCUITS[trackId].deg) || 1.0;

/** 用「匀速巡航 + 稳态侧向力」模拟一圈，检查磨损/温度/抓地力的演化 */
function runStint(compound, laps, { speed = 62, slipPower = 12000, corner = 0 } = {}) {
  const car = new __ENGINE.Car({ team: { name: 'T', color: '#fff' }, driver: { name: 'X', num: 1 }, isPlayer: false, id: 0 });
  car.tyre.setCompound(compound, 0);
  car.tyre.lapKm = lapKm; car.tyre.degFactor = DEG;
  const dt = 1 / 60;
  const rows = [];
  let tAcc = 0, lapT = 0, lastS = 0;
  // 直接以运动学方式推进车辆（不跑物理），只调用 tyre.update
  const n = Math.round(laps * lapKm * 1000 / (speed * dt));
  for (let i = 0; i < n; i++) {
    const sp = slipPower * (1 + corner);
    car.tyre.update(dt, sp, speed, 'track', 0);
    tAcc += dt; lapT += dt;
    if (lapT >= lapKm * 1000 / speed) {
      lapT = 0;
      rows.push({
        lap: rows.length + 1,
        wear: +car.tyre.wear.toFixed(3),
        temp: +car.tyre.temp.toFixed(1),
        grip: +car.tyre.grip('track', 0).toFixed(4),
        remain: +car.tyre.remainingLaps().toFixed(2),
        state: car.tyre.status().text
      });
    }
  }
  return { compound, life: (__F1.COMPOUNDS[compound].km * DEG) / lapKm, rows };
}

console.log(`\n=== 轮胎模型（${geom.name}，单圈 ${lapKm.toFixed(2)} km，直道巡航 62 m/s）===`);
for (const c of ['soft', 'medium', 'hard']) {
  const r = runStint(c, 14);
  console.log(`\n【${__F1.COMPOUNDS[c].cn} ${__F1.COMPOUNDS[c].code}】设计寿命 ${r.life.toFixed(1)} 圈（${__F1.COMPOUNDS[c].km} km × deg）`);
  console.log('  圈  磨损%   胎温°C   抓地μ    剩余圈   状态');
  for (const row of r.rows) {
    console.log('  ' + String(row.lap).padStart(2) + '  ' +
      String((row.wear * 100).toFixed(1)).padStart(6) + '  ' +
      String(row.temp.toFixed(0)).padStart(7) + '  ' +
      String(row.grip.toFixed(3)).padStart(7) + '  ' +
      String(row.remain.toFixed(2)).padStart(8) + '   ' + row.state);
  }
}

/* 高滑移（频繁打滑）对比 */
const softClean = runStint('soft', 4);
const softSlip = runStint('soft', 4, { slipPower: 45000, corner: 1.4 });
console.log('\n=== 打滑对磨损的影响（软胎 4 圈）===');
const lc = softClean.rows[softClean.rows.length-1], ls = softSlip.rows[softSlip.rows.length-1];
console.log('  清洁胎面 4 圈后磨损:', lc.wear, ' 抓地', lc.grip);
console.log('  大量打滑 4 圈后磨损:', ls.wear, ' 抓地', ls.grip, ' 胎温', ls.temp + '°');

/* 温度模型 */
const t = new __ENGINE.Tyre('soft');
t.lapKm = lapKm;
console.log('\n=== 胎温平衡（软胎工作温度 ' + t.def.temp + '°C）===');
for (const v of [15, 30, 50, 70]) {
  const tt = new __ENGINE.Tyre('soft');
  tt.lapKm = 1e6;
  for (let i = 0; i < 60 * 90; i++) tt.update(1 / 60, 8000, v, 'track', 0);
  console.log(`  速度 ${String(v).padStart(2)} m/s → 平衡胎温 ${tt.temp.toFixed(1)}°C  抓地 ${tt.grip('track', 0).toFixed(3)}`);
}
const th = new __ENGINE.Tyre('soft');
th.lapKm = 1e6;
for (let i = 0; i < 60 * 90; i++) th.update(1 / 60, 60000, 60, 'track', 0);
console.log(`  高速重滑移 → 胎温 ${th.temp.toFixed(1)}°C  抓地 ${th.grip('track', 0).toFixed(3)}  (${th.status().text})`);
