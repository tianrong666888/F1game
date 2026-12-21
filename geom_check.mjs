// 几何体检：赛车线相对中心线的横向偏移是否落在赛道内、速度剖面是否自洽
import fs from 'fs';
import vm from 'vm';
import path from 'path';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const src = ['src/00_data.js', 'src/10_tracks.js', 'src/20_engine.js']
  .map(p => fs.readFileSync(path.join(HERE, p), 'utf8')).join('\n');
const ctx = { console, Math, Date, JSON };
vm.createContext(ctx);
vm.runInContext(src + ';globalThis.__F1=F1;globalThis.__TRACKS=TRACK_GEOM;globalThis.__ENGINE=F1_ENGINE;', ctx);
const { __TRACKS, __ENGINE } = ctx;

console.log('id'.padEnd(14), 'len'.padStart(6), 'w'.padStart(5), '线长'.padStart(6),
  'maxLat'.padStart(7), '半宽'.padStart(6), '越界%'.padStart(6), 'vmax'.padStart(6),
  'vmin'.padStart(6), '模型圈'.padStart(7), '参考圈'.padStart(7));
for (const g of __TRACKS.tracks) {
  const tr = new __ENGINE.Track(g);
  const half = g.width / 2;
  let maxLat = 0, over = 0;
  for (let i = 0; i < tr.n; i++) {
    const j = (i + 1) % tr.n;
    const ax = tr.cx[i], az = tr.cz[i], bx = tr.cx[j], bz = tr.cz[j];
    const L = Math.hypot(bx - ax, bz - az) || 1;
    const nx = -Math.sin(Math.atan2(bz - az, bx - ax)), nz = Math.cos(Math.atan2(bz - az, bx - ax));
    const l = (tr.lx[i] - ax) * nx + (tr.lz[i] - az) * nz;
    maxLat = Math.max(maxLat, Math.abs(l));
    if (Math.abs(l) > half) over++;
  }
  let vmax = 0, vmin = 1e9;
  for (let i = 0; i < tr.n; i++) { vmax = Math.max(vmax, tr.vref[i]); vmin = Math.min(vmin, tr.vref[i]); }
  console.log(
    g.id.padEnd(14),
    String(Math.round(tr.total)).padStart(6),
    String(g.width).padStart(5),
    String(Math.round(tr.lineTotal)).padStart(6),
    maxLat.toFixed(1).padStart(7),
    half.toFixed(1).padStart(6),
    (100 * over / tr.n).toFixed(1).padStart(6),
    (vmax * 3.6).toFixed(0).padStart(6),
    (vmin * 3.6).toFixed(0).padStart(6),
    String(g.lapTime).padStart(7),
    String(g.refLap).padStart(7));
}
