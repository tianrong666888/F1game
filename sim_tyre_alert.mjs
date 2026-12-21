// 轮胎告警链路检查：磨损告警 / 告急 / 消息栏 / HUD 状态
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

const geom = __TRACKS.tracks.find(t => t.id === 'shanghai');
const track = new __ENGINE.Track(geom);
const teams = __F1.TEAMS.slice(0, 4);
const cars = []; let id = 0;
const pt = teams[0];
const player = new __ENGINE.Car({ team: pt, driver: pt.drivers[0], isPlayer: true, id: id++ });
cars.push(player);
for (const t of teams) for (const d of t.drivers) {
  if (t.id === pt.id && d.num === pt.drivers[0].num) continue;
  cars.push(new __ENGINE.Car({ team: t, driver: d, isPlayer: false, id: id++ }));
}
for (const c of cars) c.ai = new __ENGINE.AIDriver(c, track, 0.99);
const s = new __SESSION.Session({ mode: 'race', track, cars, player, difficulty: 'pro', weather: 'dry', raceLaps: 10 });

const dt = 1 / 60;
const out = [];
// 跑 30 秒
for (let i = 0; i < 1800; i++) {
  for (const c of cars) if (c.ai && !c.finished) c.ai.think(dt, cars, s);
  s.update(dt);
}
out.push(`起步胎 ${player.tyre.id}  剩余 ${player.tyre.remainingLaps().toFixed(1)} 圈  状态「${player.tyre.status().text}」`);

// 人为把磨损推到 90%（剩 1~2 圈）→ 应触发「告急」并进消息栏
player.tyre.wear = 0.90;
player._tyreWarned = false;
out.push(`磨损 90% → 剩余 ${player.tyre.remainingLaps().toFixed(1)} 圈  状态「${player.tyre.status().text}」 urgent=${player.tyre.status().urgent}`);
for (let i = 0; i < 120; i++) { for (const c of cars) if (c.ai && !c.finished) c.ai.think(dt, cars, s); s.update(dt); }
const warn = s.eventLog.find(e => /轮胎/.test(e.text));
out.push(`告警消息：${warn ? warn.text : '（无）'}`);

// 再推到磨平
player.tyre.wear = 1.05;
player._tyreWarned = false;
for (let i = 0; i < 120; i++) { for (const c of cars) if (c.ai && !c.finished) c.ai.think(dt, cars, s); s.update(dt); }
out.push(`磨损 105% → 状态「${player.tyre.status().text}」 胎面磨平`);

// 抓地随磨损下降
const g0 = player.tyre.grip('track', 0);
player.tyre.wear = 0;
const gNew = player.tyre.grip('track', 0);
out.push(`抓地：全新 ${gNew.toFixed(3)} → 磨平 ${g0.toFixed(3)}（下降 ${((1 - g0 / gNew) * 100).toFixed(0)}%）`);
console.log(out.join('\n'));
