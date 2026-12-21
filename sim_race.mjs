// 全赛程台架：跑完整正赛，检查进站策略、轮胎生命周期、完赛与罚时
// 用法: node f1_race_build/sim_race.mjs [trackId] [laps]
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
const laps = +(process.argv[3] || 12);
const geom = __TRACKS.tracks.find(t => t.id === trackId);
const track = new __ENGINE.Track(geom);

const cars = [];
const teams = __F1.TEAMS.slice(0, 6);
let id = 0;
const playerTeam = teams[0];
const player = new __ENGINE.Car({ team: playerTeam, driver: playerTeam.drivers[0], isPlayer: true, id: id++ });
cars.push(player);
for (const t of teams) for (const d of t.drivers) {
  if (t.id === playerTeam.id && d.num === playerTeam.drivers[0].num) continue;
  cars.push(new __ENGINE.Car({ team: t, driver: d, isPlayer: false, id: id++ }));
}
for (const c of cars) c.ai = new __ENGINE.AIDriver(c, track, c.isPlayer ? 0.99 : c.driver.skill * 0.98);

const session = new __SESSION.Session({
  mode: 'race', track, cars, player, difficulty: 'pro', weather: 'dry', raceLaps: laps
});

const TRACE = process.argv[4]==='trace';
const dt = 1 / 60;
const maxSteps = Math.round((laps * geom.lapTime * 2.6 + 120) / dt);
let steps = 0;
const tyreLog = new Map();
for (const c of cars) tyreLog.set(c, []);

// 玩家策略（模拟一个会管胎的司机）
const strat = session.planStrategy(laps);
let playerStint = 0;
console.log(`玩家策略：${strat.stints.map((c, i) => `${c}×${strat.lens[i].toFixed(1)}圈`).join(' → ')}`);

while (session.phase !== 'over' && steps < maxSteps) {
  for (const c of cars) {
    if (c.retired || c.finished) continue;
    if (c.ai) c.ai.think(dt, cars, session);
  }
  // 玩家进站决策：按策略圈数 或 轮胎寿命告急
  if (!player.finished && !player.pitting) {
    const rem = player.tyre.remainingLaps();
    const due = playerStint < strat.lens.length - 1 &&
      player.lap >= Math.round(strat.lens.slice(0, playerStint + 1).reduce((a, b) => a + b, 0));
    if ((due || (rem < 1.8 && laps - player.lap > 1)) && !player.pitRequest) {
      player.pitChoice = strat.stints[Math.min(playerStint + 1, strat.stints.length - 1)];
      player.pitRequest = true;
      playerStint++;
    }
  }
  session.update(dt);
  steps++;
  if (TRACE && steps % 30 === 0 && player.ai) {
    const d = player.ai.dbg || {};
    console.log(`t=${(steps*dt).toFixed(1).padStart(7)} lap${player.lap} s=${player.s.toFixed(0).padStart(5)} lat=${(player.lat||0).toFixed(1).padStart(6)} ${(player.surface||'').padEnd(5)} v=${player.speed.toFixed(1).padStart(5)} vT=${(d.vTarget||0).toFixed(1).padStart(5)} str=${player.input.steer.toFixed(2).padStart(5)} eP=${(d.ePerp||0).toFixed(1).padStart(6)} Ld=${(d.Ld||0).toFixed(1).padStart(5)} kC=${(d.kappaCmd||0).toFixed(4).padStart(8)} look=${(d.look||0).toFixed(1).padStart(5)} thr=${player.input.throttle.toFixed(2)} brk=${player.input.brake.toFixed(2)}`);
  }
  if (steps % 60 === 0) {
    for (const c of cars) {
      const log = tyreLog.get(c);
      log.push({ t: +(steps * dt).toFixed(1), lap: c.lap, wear: +c.tyre.wear.toFixed(3), temp: +c.tyre.temp.toFixed(0), rem: +c.tyre.remainingLaps().toFixed(2), st: c.tyre.status().text });
    }
  }
}

console.log(`\n=== 全赛程（${geom.name}，${laps} 圈）耗时 ${(steps * dt).toFixed(0)}s，阶段=${session.phase} ===`);
console.log('名次 车手            轮胎      进站  完成圈  最终磨损  最终胎温  剩余圈  状态');
(session.results ? session.results.rows : session.standings).forEach((r, i) => {
  const c = r.car || r;
  console.log(
    String(i + 1).padStart(3) + '  ' +
    (c.driver.abbr || c.driver.name).padEnd(14) + ' ' +
    c.tyre.def.cn.padEnd(8) + ' ' +
    String(c.pitStops).padStart(3) + '  ' +
    String(c.lap).padStart(6) + '  ' +
    String((c.tyre.wear * 100).toFixed(0) + '%').padStart(8) + '  ' +
    String(c.tyre.temp.toFixed(0) + '°').padStart(8) + '  ' +
    c.tyre.remainingLaps().toFixed(2).padStart(7) + '  ' + c.tyre.status().text +
    (c.penalty ? '  罚时' + c.penalty : '') +
    (c.retired ? '  DNF:' + c.dnfReason : ''));
});

console.log('\n--- 玩家车轮胎时间线（每 5 秒）---');
const plog = tyreLog.get(player);
for (let i = 0; i < plog.length; i += 5) {
  const r = plog[i];
  console.log(`  t=${String(r.t).padStart(6)}s 圈${String(r.lap).padStart(3)}  磨损 ${(r.wear * 100).toFixed(0).padStart(3)}%  胎温 ${String(r.temp).padStart(4)}°  剩余 ${r.rem.toFixed(2).padStart(5)} 圈  ${r.st}`);
}

console.log('\n--- 圈速与状态 ---');
for (const c of session.standings.slice(0,6)) {
  const lt = c.lapTimes || [];
  const best = lt.length ? Math.min(...lt) : 0;
  const avg = lt.length ? lt.reduce((a,b)=>a+b,0)/lt.length : 0;
  console.log(`  ${(c.driver.abbr||'').padEnd(5)} 最好圈 ${best.toFixed(2)}s  平均 ${avg.toFixed(2)}s  圈数 ${lt.length}  出界 ${(c.offTrackHits||0)} 次  进站 ${c.pitStops}`);
}
console.log('\n--- 赛事消息（进站/轮胎相关）---');
session.eventLog.filter(e => /进站|轮胎|配方|罚时/.test(e.text)).slice(0, 24)
  .forEach(e => console.log(`  t=${e.t.toFixed(0).padStart(5)}s  ${e.text}`));
