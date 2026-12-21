// 排位赛 22 车验证：Q1/Q2 淘汰 → Q3 → 超级排位 → 正赛发车顺序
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
const R = __F1.RULES;

const geom = __TRACKS.tracks.find(t => t.id === 'shanghai');
const track = new __ENGINE.Track(geom);
const teams = __F1.TEAMS;                 // 11 队 → 22 车
const cars = []; let id = 0;
const pt = teams[0];
const player = new __ENGINE.Car({ team: pt, driver: pt.drivers[0], isPlayer: true, id: id++ });
cars.push(player);
for (const t of teams) for (const d of t.drivers) {
  if (t.id === pt.id && d.num === pt.drivers[0].num) continue;
  cars.push(new __ENGINE.Car({ team: t, driver: d, isPlayer: false, id: id++ }));
}
for (const c of cars) c.ai = new __ENGINE.AIDriver(c, track, c.isPlayer ? 0.99 : c.driver.skill * 0.98);
const s = new __SESSION.Session({ mode: 'qualifying', track, cars, player, difficulty: 'pro', weather: 'dry' });

console.log(`参赛车辆 ${cars.length} 辆`);
const dt = 1 / 60;
function drive(sec) {
  const n = Math.round(sec / dt);
  for (let i = 0; i < n; i++) {
    for (const c of cars) if (c.ai && !c.finished) c.ai.think(dt, cars, s);
    s.update(dt);
    if (s.phase === 'over') break;
  }
}
drive(420);
console.log(`Q1 有效圈速 ${cars.filter(c => isFinite(c.bestLap)).length} 辆`);
s.clock = R.q1Min * 60; s.update(dt);
console.log(`Q1 结束 → qPhase=${s.qPhase}  淘汰 ${s.qEliminated.length} 人`);
drive(420);
s.clock = R.q2Min * 60; s.update(dt);
console.log(`Q2 结束 → qPhase=${s.qPhase}  累计淘汰 ${s.qEliminated.length} 人`);
drive(420);
s.clock = R.q3Min * 60; s.update(dt);
console.log(`Q3 结束 → 超级排位 ${(s.shootoutCars || []).length} 车`);
drive(280);
const rows = s.results ? s.results.rows : [];
console.log(`排位完成 phase=${s.phase}  成绩表 ${rows.length} 行`);
console.log('前 6 位：');
rows.slice(0, 6).forEach(r => console.log(
  `  P${r.pos} ${(r.car.driver.abbr || '').padEnd(4)} ${r.best.padEnd(11)} ${r.shootout ? '超级排位 P' + r.shootout : 'Q3'}`));
console.log('末 3 位：');
rows.slice(-3).forEach(r => console.log(`  P${r.pos} ${(r.car.driver.abbr || '').padEnd(4)} ${r.best}`));
const ok = rows.length === 22 && rows.every((r, i) => r.pos === i + 1) && rows.every(r => isFinite(r.time));
console.log(ok ? '\n✓ 22 车排位表完整、发车顺序连续、成绩有效' : '\n✗ 排位表异常');
process.exit(ok ? 0 : 1);
