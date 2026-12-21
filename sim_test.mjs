// 无头仿真台架：脱离浏览器直接跑 AI 圈速 / 出界率标定
// 用法: node f1_race_build/sim_test.mjs [trackId] [laps]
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

/** 到赛车线的最近距离（局部窗口暴力搜索） */
function distToLine(tr, x, z, hint) {
  let best = 1e9, bi = hint, bs = 0;
  const n = tr.n;
  for (let d = -50; d <= 50; d++) {
    const i = ((hint + d) % n + n) % n, j = (i + 1) % n;
    const ax = tr.lx[i], az = tr.lz[i], bx = tr.lx[j], bz = tr.lz[j];
    const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz;
    let t = L2 ? ((x - ax) * dx + (z - az) * dz) / L2 : 0;
    t = Math.max(0, Math.min(1, t));
    const px = ax + dx * t, pz = az + dz * t;
    const dd = Math.hypot(x - px, z - pz);
    if (dd < best) { best = dd; bi = i; }
  }
  return { dist: best, i: bi };
}

/** 带符号的横向误差（相对赛车线，正=赛车线左侧） */
function signedLineErr(tr, x, z, hint) {
  const d = distToLine(tr, x, z, hint);
  const i = d.i, j = (i + 1) % tr.n;
  const ang = Math.atan2(tr.lz[j] - tr.lz[i], tr.lx[j] - tr.lx[i]);
  const nx = -Math.sin(ang), nz = Math.cos(ang);
  const px = tr.lx[i], pz = tr.lz[i];
  return { e: (x - px) * nx + (z - pz) * nz, dist: d.dist };
}

function simulate(trackId, laps, skill = 1.0, dt = 1 / 60) {
  const geom = __TRACKS.tracks.find(t => t.id === trackId);
  if (!geom) throw new Error('unknown track ' + trackId);
  const tr = new __ENGINE.Track(geom);
  const team = { name: 'T', color: '#fff', color2: '#000' };
  const car = new __ENGINE.Car({ team, driver: { name: 'AI', num: 1 }, isPlayer: false, id: 0 });
  // 标定圈速时关闭轮胎磨损（lapKm 极大 → 磨损增量趋近 0），
  // 以便单独衡量驾驶模型；轮胎衰减由 sim_tyre.mjs 单独验证。
  car.tyre.lapKm = 1e5;
  const ai = new __ENGINE.AIDriver(car, tr, skill);
  ai.mistakeAmount = 0; // 关掉随机失误，先看标称水平
  ai.mistakeTimer = 1e9;

  // 从起跑线出发
  const p0 = tr.racingPoint(0);
  const near0 = tr.nearest(p0.x, p0.z, -1);
  car.x = p0.x; car.z = p0.z;
  const j0 = (near0.i + 1) % tr.n;
  car.yaw = Math.atan2(tr.lz[j0] - tr.lz[near0.i], tr.lx[j0] - tr.lx[near0.i]);
  const n0 = tr.nearest(car.x, car.z, -1);
  car.s = n0.s; car.lastS = n0.s; car.hintIdx = n0.i; car.prevS = n0.s;

  const lapTimes = [];
  let t = 0, lapStart = 0, prevS = n0.s, hint = n0.i;
  let offTime = 0, grassTime = 0, kerbTime = 0, maxLat = 0, maxLineDev = 0, sumLineDev = 0, nSamp = 0;
  let sumSpeedRatio = 0, nSpeed = 0, sumVTarget = 0, nVT = 0;
  let sumErr = 0, sumErr2 = 0, nErr = 0, nErr3 = 0, sumAbsErr = 0;
  let errBins = new Array(10).fill(0);
  const total = Math.ceil(laps * geom.lapTime * 1.8) + 30;
  const maxSteps = Math.round(total / dt);

  for (let step = 0; step < maxSteps && lapTimes.length < laps; step++) {
    ai.think(dt, [car], null);
    car.step(dt, tr, null);
    t += dt;
    const near = tr.nearest(car.x, car.z, hint);
    if (!near) break;
    hint = near.i; car.hintIdx = near.i;
    car.s = near.s; car.lastS = near.s;
    // 圈判定：s 回绕
    const d = near.s - prevS;
    prevS = near.s;
    if (d < -tr.total / 2) {
      const lapT = t - lapStart; lapStart = t;
      if (lapT > 20) lapTimes.push(lapT);
    }
    // 统计
    if (near.surface === 'grass') { grassTime += dt; offTime += dt; }
    else if (near.surface === 'kerb') kerbTime += dt;
    maxLat = Math.max(maxLat, Math.abs(near.lat));
    const dl = distToLine(tr, car.x, car.z, hint);
    maxLineDev = Math.max(maxLineDev, dl.dist);
    sumLineDev += dl.dist; nSamp++;
    const se = signedLineErr(tr, car.x, car.z, hint);
    sumErr += se.e; sumErr2 += se.e * se.e; sumAbsErr += Math.abs(se.e); nErr++;
    if (Math.abs(se.e) > 3) nErr3++;
    errBins[Math.min(9, Math.floor(Math.abs(se.e) / 2))]++;
    if (car.speed > 5) {
      const vt = tr.targetSpeed(near.s);
      sumVTarget += vt; nVT++;
      sumSpeedRatio += car.speed / Math.max(vt, 1); nSpeed++;
    }
  }
  return {
    id: geom.id, name: geom.name, modelLap: geom.lapTime, refLap: geom.refLap,
    laps: lapTimes.map(x => +x.toFixed(2)),
    best: lapTimes.length ? +Math.min(...lapTimes).toFixed(2) : null,
    median: lapTimes.length ? +lapTimes.slice().sort((a, b) => a - b)[Math.floor(lapTimes.length / 2)].toFixed(2) : null,
    offPct: +(100 * offTime / t).toFixed(1),
    grassPct: +(100 * grassTime / t).toFixed(1),
    kerbPct: +(100 * kerbTime / t).toFixed(1),
    maxLat: +maxLat.toFixed(1),
    maxLineDev: +maxLineDev.toFixed(1),
    avgLineDev: +(nSamp ? sumLineDev / nSamp : 0).toFixed(2),
    errMean: +(nErr ? sumErr / nErr : 0).toFixed(2),
    errRms: +(nErr ? Math.sqrt(sumErr2 / nErr) : 0).toFixed(2),
    errAbs: +(nErr ? sumAbsErr / nErr : 0).toFixed(2),
    err3Pct: +(nErr ? 100 * nErr3 / nErr : 0).toFixed(1),
    errHist: errBins.map(b => +(100 * b / Math.max(1, nErr)).toFixed(1)),
    speedRatio: nSpeed ? +(sumSpeedRatio / nSpeed).toFixed(3) : 0,
    avgVTarget: nVT ? +(sumVTarget / nVT).toFixed(1) : 0,
    simTime: +t.toFixed(1),
    trackLen: Math.round(tr.total),
    width: geom.width,
  };
}

const ids = __TRACKS.tracks.map(t => t.id);
const arg = process.argv[2];
const list = arg && arg !== 'all' ? [arg] : ids;
const laps = +(process.argv[3] || 3);
const rows = [];
for (const id of list) {
  try { rows.push(simulate(id, laps)); }
  catch (e) { console.log('ERR', id, e.message); }
}
console.log('\n=== AI 标称水平（无失误）===');
console.log('赛道'.padEnd(12), '模型'.padStart(6), '实测'.padStart(7), '出界%'.padStart(6),
  '偏RMS'.padStart(7), '偏均值'.padStart(7), '|偏|>3m%'.padStart(8), '速度比'.padStart(6));
for (const r of rows) {
  console.log(
    (r.name).padEnd(12),
    String(r.modelLap).padStart(6),
    String(r.best).padStart(7),
    String(r.offPct).padStart(6),
    String(r.errRms).padStart(7),
    String(r.errMean).padStart(7),
    String(r.err3Pct).padStart(8),
    String(r.speedRatio).padStart(6));
}
if (rows[0]) console.log('\n误差直方图(每 2m 一档, %):', rows[0].id, rows[0].errHist.join(' '));
fs.writeFileSync(path.join(HERE, 'sim_report.json'), JSON.stringify(rows, null, 1));
