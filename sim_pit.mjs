// 进站流程台架：强制进站，验证「切入通道 → 停站换胎 → 驶出并线」全链路
// 用法: node f1_race_build/sim_pit.mjs [trackId]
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
const geom = __TRACKS.tracks.find(t => t.id === trackId);
const track = new __ENGINE.Track(geom);

console.log(`赛道 ${geom.name}  长度 ${geom.length} m  维修区入口 idx=${track.pitEntryIdx} (s=${Math.round(track.cum[track.pitEntryIdx])})  出口 idx=${track.pitExitIdx} (s=${Math.round(track.cum[track.pitExitIdx])})`);
console.log(`维修区通道长度 ${track.pitLaneLen.toFixed(1)} m  停站位置 s=${track.pitLaneStopS.toFixed(1)} m`);

const teams = __F1.TEAMS.slice(0, 3);
const cars = [];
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
  mode: 'race', track, cars, player, difficulty: 'pro', weather: 'dry', raceLaps: 12
});

const dt = 1 / 60;
let steps = 0;
const maxSteps = 60 * 60 * 12;      // 最多 12 分钟仿真
let requested = false;
const log = [];
let lastPhase = null;
let tyreBefore = null, lifeBefore = 0;

while (session.phase !== 'over' && steps < maxSteps) {
  for (const c of cars) {
    if (c.retired || c.finished) continue;
    if (c.ai) c.ai.think(dt, cars, session);
  }
  // 第 2 圈开始时请求进站（换软胎）
  if (!requested && player.lap >= 1) {
    requested = true;
    tyreBefore = player.tyre.id;
    lifeBefore = player.tyre.remainingLaps();
    player.pitRequest = true;
    player.pitChoice = 'soft';
    console.log(`>> 请求进站（换软胎）  当前 ${player.tyre.id} 剩余 ${lifeBefore.toFixed(1)} 圈  距入口 ${Math.round(session.distToIdx(player.s, track.pitEntryIdx))} m`);
  }
  session.update(dt);
  steps++;
  const ph = player.pitPhase;
  if (ph !== lastPhase) {
    const d = session.distToIdx(player.s, track.pitEntryIdx);
    log.push(`  t=${(steps * dt).toFixed(1)}s  阶段=${ph || '(无)'}  胎=${player.tyre.id}  剩余=${player.tyre.remainingLaps().toFixed(1)}圈  磨损=${(player.tyre.wear * 100).toFixed(0)}%  速度=${(player.speed * 3.6).toFixed(0)}km/h  横向=${player.lat.toFixed(1)}m  距入口=${Math.round(d)}m`);
    lastPhase = ph;
  }
}
console.log(log.join('\n'));
console.log('\n--- 结果 ---');
console.log(`初始胎: ${tyreBefore}  剩余 ${lifeBefore.toFixed(1)} 圈`);
console.log(`当前胎: ${player.tyre.id}  剩余 ${player.tyre.remainingLaps().toFixed(1)} 圈  磨损 ${(player.tyre.wear * 100).toFixed(1)}%  胎温 ${player.tyre.temp.toFixed(0)}°`);
console.log(`进站次数: ${player.pitStops}  使用配方: ${[...player.compoundsUsed].join(',')}`);
console.log(`最终状态: phase=${session.phase}  圈数=${player.lap}  停车=${player.finished}`);
console.log(`停站总耗时(含进出站通道): 见上方阶段时间线`);
