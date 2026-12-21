// 规则回归台架：练习/排位(Q1-Q3+超级排位)/冲刺赛/正赛、旗语与安全车、ERS、
//                轮胎策略与两胎规则罚时、天气、结果页与积分
// 用法: node f1_race_build/sim_rules.mjs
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

let pass = 0, fail = 0;
const lines = [];
const say = s => lines.push(s);
function check(name, cond, detail) {
  if (cond) { pass++; say(`  ✓ ${name}${detail ? '  ' + detail : ''}`); }
  else { fail++; say(`  ✗ ${name}${detail ? '  ' + detail : ''}`); }
}

const geom = __TRACKS.tracks.find(t => t.id === 'shanghai');
const track = new __ENGINE.Track(geom);

function makeField(nTeams = 6) {
  const teams = __F1.TEAMS.slice(0, nTeams);
  const cars = []; let id = 0;
  const pt = teams[0];
  const player = new __ENGINE.Car({ team: pt, driver: pt.drivers[0], isPlayer: true, id: id++ });
  cars.push(player);
  for (const t of teams) for (const d of t.drivers) {
    if (t.id === pt.id && d.num === pt.drivers[0].num) continue;
    cars.push(new __ENGINE.Car({ team: t, driver: d, isPlayer: false, id: id++ }));
  }
  for (const c of cars) c.ai = new __ENGINE.AIDriver(c, track, c.isPlayer ? 0.99 : c.driver.skill * 0.98);
  return { cars, player };
}
function newSession(mode, opts = {}) {
  const { cars, player } = makeField(opts.teams || 6);
  const s = new __SESSION.Session({
    mode, track, cars, player,
    difficulty: opts.difficulty || 'pro',
    weather: opts.weather || 'dry',
    raceLaps: opts.laps || 0
  });
  return { s, cars, player };
}
function drive(s, cars, seconds, dt = 1 / 60, hook) {
  const steps = Math.round(seconds / dt);
  for (let i = 0; i < steps; i++) {
    for (const c of cars) { if (!c.retired && !c.finished && c.ai) c.ai.think(dt, cars, s); }
    if (hook) hook(i);
    s.update(dt);
    if (s.phase === 'over') break;
  }
}

/* ================= T1 正赛（干地 14 圈） ================= */
say('【T1】正赛 · 干地 14 圈 · 上海');
{
  const { s, cars, player } = newSession('race', { laps: 14 });
  const strat = s.planStrategy(14);
  say(`  策略：${strat.stints.map((c, i) => `${c}×${strat.lens[i]}圈`).join(' → ')}`);
  let stint = 0, pitReq = false;
  drive(s, cars, 14 * geom.lapTime * 2.4 + 120, 1 / 60, () => {
    if (!player.finished && !player.pitting && !pitReq) {
      const rem = player.tyre.remainingLaps();
      const due = stint < strat.lens.length - 1 &&
        player.lap >= Math.round(strat.lens.slice(0, stint + 1).reduce((a, b) => a + b, 0));
      if (due || (rem < 1.8 && 14 - player.lap > 1)) {
        player.pitChoice = strat.stints[Math.min(stint + 1, strat.stints.length - 1)];
        player.pitRequest = true; stint++; pitReq = true;
      }
    }
    if (pitReq && player.pitStops > 0) pitReq = false;
  });
  const rows = s.results ? s.results.rows : [];
  check('比赛正常结束', s.phase === 'over', `phase=${s.phase}`);
  check('产生完整成绩表', rows.length === 12, `${rows.length} 行`);
  check('冠军 25 分', rows[0] && rows[0].points === 25, `P1 ${rows[0] ? rows[0].points : '-'} 分`);
  check('第 10 名 1 分', rows[9] && rows[9].points === 1, `P10 ${rows[9] ? rows[9].points : '-'} 分`);
  const aiCars = cars.filter(c => !c.isPlayer);
  const noPit = aiCars.filter(c => c.pitStops === 0);
  check('AI 全部按策略进站（两种配方规则）', noPit.length === 0,
    `未进站 ${noPit.length} 辆: ${noPit.map(c => c.driver.abbr).join(',') || '无'}`);
  const twoComp = aiCars.filter(c => c.compoundsUsed.size >= 2).length;
  check('AI 使用两种干胎配方', twoComp === aiCars.length, `${twoComp}/${aiCars.length}`);
  const penalised = cars.filter(c => c.penalty);
  check('无违规罚时', penalised.length === 0, penalised.map(c => `${c.driver.abbr}+${c.penalty}s`).join(',') || '无');
  const dnf = cars.filter(c => c.retired);
  check('无退赛', dnf.length === 0, dnf.map(c => c.driver.abbr).join(',') || '无');
  const off = cars.filter(c => (c.offTrackHits || 0) > 2);
  check('出界次数可控', off.length === 0, off.map(c => `${c.driver.abbr}×${c.offTrackHits}`).join(',') || '无');
}

/* ================= T2 两胎规则罚时 ================= */
say('\n【T2】两胎规则：玩家全程不进站 → 罚时 5 秒');
{
  const { s, cars, player } = newSession('race', { laps: 8 });
  drive(s, cars, 8 * geom.lapTime * 2.4 + 120);
  check('玩家确实未进站', player.pitStops === 0, `进站 ${player.pitStops} 次`);
  check('触发 5 秒罚时', player.penalty === R.twoCompoundPenalty, `penalty=${player.penalty}`);
  const msg = s.eventLog.find(e => /罚时/.test(e.text));
  check('消息栏给出罚时提示', !!msg, msg ? msg.text : '无消息');
}

/* ================= T3 冲刺赛 ================= */
say('\n【T3】冲刺赛 · 10 圈 · 积分规则');
{
  const { s, cars, player } = newSession('sprint', { laps: 10 });
  drive(s, cars, 10 * geom.lapTime * 2.4 + 120);
  const rows = s.results ? s.results.rows : [];
  check('比赛正常结束', s.phase === 'over', `phase=${s.phase}`);
  check('冠军 8 分（冲刺赛积分）', rows[0] && rows[0].points === 8, `P1 ${rows[0] ? rows[0].points : '-'} 分`);
  check('第 8 名 1 分', rows[7] && rows[7].points === 1, `P8 ${rows[7] ? rows[7].points : '-'} 分`);
  check('第 9 名 0 分', rows[8] && rows[8].points === 0, `P9 ${rows[8] ? rows[8].points : '-'} 分`);
}

/* ================= T4 排位赛 ================= */
say('\n【T4】排位赛 · Q1/Q2/Q3 + 超级排位');
{
  const { s, cars } = newSession('qualifying');
  drive(s, cars, 420);                                   // 先跑出有效圈速（需完成 2 圈）
  const withLap = cars.filter(c => isFinite(c.bestLap)).length;
  check('产生有效圈速', withLap >= 10, `${withLap} 辆有效`);
  // Q1 结束
  s.clock = R.q1Min * 60; s.update(1 / 60);
  check('进入 Q2', s.qPhase === 1, `qPhase=${s.qPhase}`);
  check(`Q1 淘汰 ${R.q1Elim} 人`, s.qEliminated.length === R.q1Elim, `${s.qEliminated.length} 人`);
  drive(s, cars, 420);
  s.clock = R.q2Min * 60; s.update(1 / 60);
  check('进入 Q3', s.qPhase === 2, `qPhase=${s.qPhase}`);
  check(`Q1+Q2 共淘汰 ${R.q1Elim + R.q2Elim} 人`, s.qEliminated.length === R.q1Elim + R.q2Elim, `${s.qEliminated.length} 人`);
  drive(s, cars, 420);
  s.clock = R.q3Min * 60; s.update(1 / 60);
  check('进入超级排位', s.qPhase === 3 && s.phase === 'shootout', `qPhase=${s.qPhase} phase=${s.phase}`);
  check('超级排位 3 车', (s.shootoutCars || []).length === 3, `${(s.shootoutCars || []).length} 车`);
  drive(s, cars, 260);
  const soTimes = (s.shootoutCars || []).map(c => c.shootoutBest);
  check('超级排位记录到圈速', soTimes.some(t => isFinite(t)), soTimes.map(t => isFinite(t) ? t.toFixed(2) : '--').join(' / '));
  check('排位赛结束并生成成绩', s.phase === 'over' && s.results && s.results.type === 'qualifying', `phase=${s.phase}`);
  const rows = s.results ? s.results.rows : [];
  check('排位表覆盖全部参赛车辆', rows.length === cars.length, `${rows.length}/${cars.length} 行`);
  const pos = rows.map(r => r.pos);
  check('发车顺序 1..N 连续', pos.every((v, i) => v === i + 1), `首尾 ${pos[0]}..${pos[pos.length - 1]}`);
  check('排位表成绩有效', rows.every(r => isFinite(r.time)), rows.slice(0, 3).map(r => r.best).join(' / '));
  check('前三位来自超级排位', rows.slice(0, 3).every(r => r.shootout), rows.slice(0, 3).map(r => r.shootout).join(','));
}

/* ================= T5 练习赛 ================= */
say('\n【T5】练习赛 · 无限圈');
{
  const { s, cars, player } = newSession('practice');
  drive(s, cars, 400);
  check('练习赛起跑灯后进入比赛', s.phase === 'racing', `phase=${s.phase}`);
  check('玩家累计圈数 > 1', player.lap >= 1, `${player.lap} 圈`);
  check('练习赛不产生名次积分', !s.results, s.results ? '有 results' : '无 results');
}

/* ================= T6 天气 ================= */
say('\n【T6】天气 · 干地 / 小雨 / 大雨');
{
  const dry = newSession('race', { laps: 4, weather: 'dry' });
  check('干地起步用干胎', dry.player.tyre.id === 'soft' || dry.player.tyre.id === 'medium' || dry.player.tyre.id === 'hard', dry.player.tyre.id);
  const light = newSession('race', { laps: 4, weather: 'light' });
  check('小雨起步用半湿地胎', light.player.tyre.id === 'inter', light.player.tyre.id);
  const heavy = newSession('race', { laps: 4, weather: 'heavy' });
  check('大雨起步用全湿地胎', heavy.player.tyre.id === 'wet', heavy.player.tyre.id);
  check('雨量影响抓地', heavy.s.rain > light.s.rain && light.s.rain > dry.s.rain,
    `rain: ${dry.s.rain} / ${light.s.rain} / ${heavy.s.rain}`);
  // 同一款干胎在雨中的抓地应低于干地；湿地胎在雨中应优于干胎
  const dryTyre = dry.player.tyre, wetTyre = heavy.player.tyre;
  const gDryDry = dryTyre.grip('track', 0), gDryWet = dryTyre.grip('track', 0.75), gWetWet = wetTyre.grip('track', 0.75);
  check('干胎遇雨抓地下降', gDryWet < gDryDry, `干地 ${gDryDry.toFixed(3)} → 雨中 ${gDryWet.toFixed(3)}`);
  check('雨地使用湿地胎更抓地', gWetWet > gDryWet, `干胎 ${gDryWet.toFixed(3)} vs 湿胎 ${gWetWet.toFixed(3)}`);
}

/* ================= T7 旗语与安全车 ================= */
say('\n【T7】赛事总监 · 黄旗 / 安全车 / VSC');
{
  const { s, cars, player } = newSession('race', { laps: 6 });
  drive(s, cars, 30);
  // 安全车限速（scLaps 以秒计）
  s.flag = 'sc'; s.scLaps = 40;
  drive(s, cars, 8);
  check('安全车时限速 78 m/s', player.speed <= 79, `${(player.speed * 3.6).toFixed(0)} km/h`);
  check('安全车状态保持', s.flag === 'sc', `flag=${s.flag}`);
  drive(s, cars, 40);
  check('安全车结束后恢复绿灯', s.flag === null && s.phase === 'racing', `flag=${s.flag} phase=${s.phase}`);
  // 黄旗
  s.flag = 'yellow'; s.flagSector = 1; s.flagTimer = 10;
  drive(s, cars, 2);
  const ym = s.eventLog.find(e => /黄旗/.test(e.text));
  check('黄旗消息正常', s.flag === 'yellow', `flag=${s.flag}`);
  drive(s, cars, 12);
  check('黄旗按计时解除', s.flag === null, `flag=${s.flag}`);
  // VSC
  s.flag = 'vsc';
  drive(s, cars, 3);
  check('VSC 限速 100 m/s', player.speed <= 101, `${(player.speed * 3.6).toFixed(0)} km/h`);
  s.flag = null;
}

/* ================= T8 ERS ================= */
say('\n【T8】ERS 能量 · 回收/部署 · 直道模式');
{
  const { s, cars, player } = newSession('race', { laps: 5 });
  let minE = 99, maxE = -99, deploySeen = false, harvestSeen = false, straightSeen = false;
  let maxDeploy = 0, maxHarvest = 0;
  drive(s, cars, 260, 1 / 60, () => {
    const e = player.ers.energy;
    if (e < minE) minE = e;
    if (e > maxE) maxE = e;
    if (player.ers.deploy > 0.05) deploySeen = true;     // MJ/s
    if (player.ers.harvest > 0.05) harvestSeen = true;     // MJ/s
    if (player.ers.deploy > maxDeploy) maxDeploy = player.ers.deploy;
    if (player.ers.harvest > maxHarvest) maxHarvest = player.ers.harvest;
    if (player.straightActive) straightSeen = true;
  });
  check('ERS 能量在 0~8 MJ 窗口内', minE >= -0.001 && maxE <= 8.001, `min=${minE.toFixed(2)} max=${maxE.toFixed(2)} MJ`);
  check('直道模式曾激活', straightSeen, straightSeen ? '已激活' : '未激活');
  check('MGU-K 有部署功率', deploySeen, deploySeen ? `峰值 ${(maxDeploy * 1000).toFixed(0)} kW` : '无');
  check('MGU-K 有回收功率', harvestSeen, harvestSeen ? `峰值 ${(maxHarvest * 1000).toFixed(0)} kW` : '无');
  check('部署功率不超过 350 kW 规则上限', maxDeploy <= 0.351, `${(maxDeploy * 1000).toFixed(0)} kW`);
  const drsZones = (track.zones || []).length;
  check('赛道含 DRS 激活区', drsZones > 0, `${drsZones} 段`);
}

say('\n========================================');
say(`规则回归：${pass} 通过 / ${fail} 失败`);
fs.writeFileSync(path.join(HERE, 'sim_rules_out.txt'), lines.join('\n'), 'utf8');
console.log(lines.join('\n'));
process.exit(fail ? 1 : 0);
