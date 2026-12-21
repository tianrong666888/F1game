// 事故系统专项台架：验证爆胎 / 机械故障 / 碰撞损伤 / 红旗 都能正常触发且不连锁失控
// 用法: node f1_race_build/sim_incident.mjs [赛道] [圈数]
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
const laps = parseInt(process.argv[3] || '12', 10);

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

const dt = 1 / 60;
let steps = 0;
const kinds = { blowout: 0, mech: 0, wing: 0, damage: 0, retire: 0, redflag: 0, sc: 0, yellow: 0 };
let seen = new Set();

while (s.phase !== 'over' && steps < 60 * 60 * 90) {
  // AI 驾驶（必须显式调用，否则车是"无人驾驶"状态，跑不动）
  for (const c of cars) {
    if (c.retired || c.finished) continue;
    if (c.ai) c.ai.think(dt, cars, s);
  }
  s.update(dt);
  steps++;
  for (const c of cars) {
    if (c.tyreBlowout && !seen.has(c.driver.abbr + 'bo')) { seen.add(c.driver.abbr + 'bo'); kinds.blowout++; }
    if ((c.engineDamage || 0) > 0 && !seen.has(c.driver.abbr + 'me')) { seen.add(c.driver.abbr + 'me'); kinds.mech++; }
    if ((c.wingDamage || 0) > 0 && !seen.has(c.driver.abbr + 'wi')) { seen.add(c.driver.abbr + 'wi'); kinds.wing++; }
    if ((c.damage || 0) > 0.3 && !seen.has(c.driver.abbr + 'da')) { seen.add(c.driver.abbr + 'da'); kinds.damage++; }
    if (c.retired && !seen.has(c.driver.abbr + 're')) { seen.add(c.driver.abbr + 're'); kinds.retire++; }
  }
  if (s.flag === 'red' && !seen.has('rf' + Math.round(s.clock / 30))) { seen.add('rf' + Math.round(s.clock / 30)); kinds.redflag++; }
  if (s.flag === 'sc' && !seen.has('sc' + Math.round(s.clock / 30))) { seen.add('sc' + Math.round(s.clock / 30)); kinds.sc++; }
  if (s.flag === 'yellow' && !seen.has('ye' + Math.round(s.clock / 30))) { seen.add('ye' + Math.round(s.clock / 30)); kinds.yellow++; }
}

console.log(`\n=== 事故系统专项 · ${trackId} · ${laps} 圈 ===`);
console.log(`爆胎        : ${kinds.blowout}`);
console.log(`动力故障    : ${kinds.mech}`);
console.log(`空气动力损坏: ${kinds.wing}`);
console.log(`碰撞损伤    : ${kinds.damage}`);
console.log(`退赛        : ${kinds.retire}`);
console.log(`红旗        : ${kinds.redflag}`);
console.log(`安全车      : ${kinds.sc}`);
console.log(`黄旗        : ${kinds.yellow}`);
console.log('--- 终局 ---');
console.log(`阶段: ${s.phase}  用时 ${Math.round(s.clock)}s`);
console.log(`完赛: ${cars.filter(c => c.finished && !c.retired).length}/${cars.length}  退赛: ${cars.filter(c => c.retired).length}`);
const rows = (s.results && s.results.rows) ? s.results.rows : [];
console.log(`成绩表行数: ${rows.length}`);
if (rows.length) {
  console.log('前 3: ' + rows.slice(0, 3).map(r => `${r.pos}.${r.car.driver.abbr}${r.status === 'DNF' ? '(DNF)' : ''}`).join('  '));
}
console.log('\n--- 各车进度 ---');
for (const c of cars) console.log(`  ${c.driver.abbr.padEnd(4)} lap=${c.lap} s=${Math.round(c.s)} kmh=${Math.round(c.speed * 3.6)} tyre=${c.tyre.id} dmg=${(c.damage || 0).toFixed(2)} fuel=${Math.round(c.fuel || 0)} retired=${c.retired} finished=${c.finished} blow=${!!c.tyreBlowout} pitting=${c.pitting}`);
console.log('\n--- 事故/旗语消息抽样 ---');
s.eventLog.filter(e => /碰撞|爆胎|故障|损坏|红旗|安全车|黄旗|退赛/.test(e.text)).slice(0, 8)
  .forEach(e => console.log(`  ${e.t.toFixed(0)}s ${e.text}`));
