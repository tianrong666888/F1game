// 单步追踪：打印 AI 决策与车辆状态，用于定位转向控制器问题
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

const trackId = process.argv[2] || 'shanghai';
const N = +(process.argv[3] || 240);
const geom = __TRACKS.tracks.find(t => t.id === trackId);
const tr = new __ENGINE.Track(geom);
const team = { name: 'T', color: '#fff', color2: '#000' };
const car = new __ENGINE.Car({ team, driver: { name: 'AI', num: 1 }, isPlayer: false, id: 0 });
const ai = new __ENGINE.AIDriver(car, tr, 1.0);
ai.mistakeTimer = 1e9;

const p0 = tr.racingPoint(0);
car.x = p0.x; car.z = p0.z;
const n0 = tr.nearest(p0.x, p0.z, -1);
const j0 = (n0.i + 1) % tr.n;
car.yaw = Math.atan2(tr.lz[j0] - tr.lz[n0.i], tr.lx[j0] - tr.lx[n0.i]);
car.s = n0.s; car.hintIdx = n0.i;

const dt = 1 / 60;
let hint = n0.i;
let out = [];
for (let step = 0; step < N; step++) {
  ai.think(dt, [car], null);
  const inp = { ...car.input };
  car.step(dt, tr, null);
  const near = tr.nearest(car.x, car.z, hint);
  hint = near.i; car.hintIdx = near.i; car.s = near.s;
  out.push({
    t: +(step * dt).toFixed(2),
    s: +near.s.toFixed(1),
    spd: +(car.speed * 3.6).toFixed(1),
    lat: +near.lat.toFixed(2),
    kappa: +tr.kappa[near.i].toFixed(5),
    vref: +(tr.targetSpeed(near.s) * 3.6).toFixed(0),
    steer: +inp.steer.toFixed(3),
    thr: +inp.throttle.toFixed(2),
    brk: +inp.brake.toFixed(2),
    ePerp: +(ai.dbg?.ePerp ?? 0).toFixed(2),
    Ld: +(ai.dbg?.Ld ?? 0).toFixed(1),
    kCmd: +(ai.dbg?.kappaCmd ?? 0).toFixed(5),
    Kst: +(ai.dbg?.Ksteer ?? 0).toFixed(1),
    dlt: +(ai.dbg?.delta ?? 0).toFixed(4),
    vLat: +car.vLat.toFixed(2),
    yawR: +car.yawRate.toFixed(3),
    ttemp: Math.round(car.tyre.temp),
    twear: Math.round(car.tyre.wear * 100),
    mu: +car.tyre.grip('track', car.rain).toFixed(2),
    surf: near.surface,
  });
}
const rows = out.filter((_, i) => i % Math.max(1, Math.floor(N / 40)) === 0);
console.log('t      s      spd    lat    kappa   vref  steer thr  brk  ePerp    Ld    kCmd    Kst    dlt   vLat  yawR  temp wear   mu  surf');
for (const r of rows) {
  console.log(
    String(r.t).padStart(5), String(r.s).padStart(6), String(r.spd).padStart(6),
    String(r.lat).padStart(6), String(r.kappa).padStart(8), String(r.vref).padStart(5),
    String(r.steer).padStart(6), String(r.thr).padStart(4), String(r.brk).padStart(4),
    String(r.ePerp).padStart(6), String(r.Ld).padStart(6), String(r.kCmd).padStart(8),
    String(r.Kst).padStart(6), String(r.dlt).padStart(7), String(r.vLat).padStart(6),
    String(r.yawR).padStart(6), String(r.ttemp).padStart(5), String(r.twear).padStart(4),
    String(r.mu).padStart(5), r.surf);
}
