/* ================= 像素风渲染器（Canvas 2D，零外部依赖） =================
   设计要点：
   · 内部使用 400×225 的低分辨率像素缓冲，CSS 以 image-rendering:pixelated 放大 → 真·像素风
   · 唯一机位：俯视图。相机固定在赛车上方并随车速升高（视野变宽），
     画面按车辆朝向旋转，车头恒指向屏幕上方
   · 赛道用矢量路径绘制（低分辨率缓冲内即为像素），车辆用程序生成的像素精灵
   · 不渲染任何周围环境：只有赛道、路肩、起跑线、维修区与车辆 */
const F1_SCENE = (() => {
  const VW = 400, VH = 225;        // 内部像素缓冲
  const CAR_PX = 0.6;              // 车辆精灵：1 精灵像素 = 0.6 m
  const CAR_W = 5, CAR_H = 9;      // 精灵宽 × 高（像素）

  const PAL = {
    grass: '#2b4a2a', grassDot: '#244020',
    asphalt: '#3b4048', asphaltDot: '#333840',
    kerbR: '#c93a3c', kerbW: '#e9e5d9',
    line: '#e6ecf4',
    pit: '#474d56', pitLine: '#c9b463',
    startW: '#e9edf3', startB: '#20242a',
    carbon: '#171b22', tyreNew: '#232830', tyreOld: '#6d6359'
  };

  let canvas = null, ctx = null;
  let buf = null, bctx = null;           // 离屏像素缓冲
  let track = null, cars = [], session = null, player = null;
  let paths = null;                       // 赛道路径缓存
  let spriteCache = new Map();
  let marks = [];                         // 刹车痕（世界坐标）
  let smoke = [];                         // 轮胎烟雾粒子
  let showroom = { team: null, driver: null, t: 0 };

  const cam = { x: 0, z: 0, rot: 0, zoom: 2.0, yaw: 0, init: false };
  const CAM = { base: 2.35, fast: 0.45, k: 0.0060, ahead: 0.30 };
  window.__cam = CAM;

  /* ---------------- 初始化 ---------------- */
  function init(cv) {
    canvas = cv;
    ctx = cv.getContext('2d');
    buf = document.createElement('canvas');
    buf.width = VW; buf.height = VH;
    bctx = buf.getContext('2d');
    bctx.imageSmoothingEnabled = false;
    ctx.imageSmoothingEnabled = false;
    canvas.style.imageRendering = 'pixelated';
    resize();
    if (!init._bound) { window.addEventListener('resize', resize); init._bound = true; }
  }

  function resize() {
    if (!canvas) return;
    const w = window.innerWidth, h = window.innerHeight;
    canvas.width = w; canvas.height = h;
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    ctx.imageSmoothingEnabled = false;
    // 低分辨率缓冲 → 主画布，最近邻放大
    ctx.drawImage(buf, 0, 0, VW, VH, 0, 0, w, h);
  }

  /* ---------------- 赛道路径 ---------------- */
  function buildTrack(tr) {
    track = tr;
    marks = []; smoke = [];
    const n = tr.n;
    const half = tr.width / 2;
    const KERB_W = 1.7;

    // 法向（用于左右边缘与路肩偏移）
    const nx = new Float64Array(n), nz = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const p = (i - 1 + n) % n, q = (i + 1) % n;
      let dx = tr.cx[q] - tr.cx[p], dz = tr.cz[q] - tr.cz[p];
      const L = Math.hypot(dx, dz) || 1;
      dx /= L; dz /= L;
      nx[i] = -dz; nz[i] = dx;
    }
    const offPath = (lat, stride) => {
      const p = new Path2D();
      for (let i = 0; i < n; i += stride) {
        const x = tr.cx[i] + nx[i] * lat, z = tr.cz[i] + nz[i] * lat;
        i === 0 ? p.moveTo(x, z) : p.lineTo(x, z);
      }
      p.closePath();
      return p;
    };
    const center = offPath(0, 2);
    const edgeL = offPath(half, 2);
    const edgeR = offPath(-half, 2);

    // 路肩：仅弯道段（左右两侧）
    const kerbL = new Path2D(), kerbR = new Path2D();
    let run = [];
    const flush = () => {
      if (run.length > 3) {
        for (let k = 0; k < run.length; k++) {
          const i = run[k], lat = half + KERB_W / 2;
          const x = tr.cx[i] + nx[i] * lat, z = tr.cz[i] + nz[i] * lat;
          k === 0 ? kerbL.moveTo(x, z) : kerbL.lineTo(x, z);
          const x2 = tr.cx[i] - nx[i] * lat, z2 = tr.cz[i] - nz[i] * lat;
          k === 0 ? kerbR.moveTo(x2, z2) : kerbR.lineTo(x2, z2);
        }
      }
      run = [];
    };
    for (let i = 0; i < n; i++) {
      if (Math.abs(tr.kappa[i]) > 0.0022) run.push(i);
      else flush();
    }
    flush();

    // 维修区通道（只画已与主赛道分离的部分，引道段与赛道重合不画）
    const pit = new Path2D();
    const pitDash = new Path2D();
    let dashFirst = true, bandFirst = true;
    for (let k = 0; k < tr.pitLane.length; k++) {
      const p = tr.pitLane[k];
      if (p.rel > 6) {                      // 已越过入口白线并横向分离
        bandFirst ? (pit.moveTo(p.x, p.z), bandFirst = false) : pit.lineTo(p.x, p.z);
        if (p.rel > 22) {
          dashFirst ? (pitDash.moveTo(p.x, p.z), dashFirst = false) : pitDash.lineTo(p.x, p.z);
        }
      }
    }
    // 维修位（沿通道中段的小方格，位置与进站脚本的停站点一致）
    const pitBoxes = [];
    {
      const relMax = tr.pitLane[tr.pitLane.length - 1].rel;
      const relBox = Math.max(20, relMax * 0.45);
      for (let k = 0; k < tr.pitLane.length; k += 4) {
        const p = tr.pitLane[k];
        if (p.rel < relBox - 26 || p.rel > relBox + 90) continue;
        const q = tr.pitLane[Math.min(tr.pitLane.length - 1, k + 1)];
        const yaw = Math.atan2(q.z - p.z, q.x - p.x);
        pitBoxes.push({ x: p.x, z: p.z, yaw });
      }
    }

    // 起跑线（棋盘格）
    const si = tr.startIdx;
    const checker = [];
    for (let k = 0; k < 10; k++) {
      const t = k / 10;
      const i = si, j = (i + 1) % n;
      const dx = tr.cx[j] - tr.cx[i], dz = tr.cz[j] - tr.cz[i];
      const L = Math.hypot(dx, dz) || 1;
      const ux = dx / L, uz = dz / L;
      const lat0 = -half + (2 * half) * t, lat1 = lat0 + (2 * half) / 10;
      checker.push({
        x0: tr.cx[i] + nx[i] * lat0, z0: tr.cz[i] + nz[i] * lat0,
        x1: tr.cx[i] + nx[i] * lat1, z1: tr.cz[i] + nz[i] * lat1,
        ux, uz, dark: k % 2 === 1
      });
    }

    // 维修区进出白线（横跨赛道，提示进站点）
    const pitMarks = [];
    for (const mi of [tr.pitEntryIdx, tr.pitExitIdx]) {
      const j = (mi + 1) % n;
      const dx = tr.cx[j] - tr.cx[mi], dz = tr.cz[j] - tr.cz[mi];
      const L = Math.hypot(dx, dz) || 1;
      const ux = dx / L, uz = dz / L;
      const lat0 = -half - 0.6, lat1 = half + 0.6;
      pitMarks.push({
        x0: tr.cx[mi] + nx[mi] * lat0, z0: tr.cz[mi] + nz[mi] * lat0,
        x1: tr.cx[mi] + nx[mi] * lat1, z1: tr.cz[mi] + nz[mi] * lat1,
        ux, uz
      });
    }

    // 沥青颗粒（确定性伪随机，制造像素质感）
    const grain = [];
    let seed = 20260319;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    for (let i = 0; i < n; i += 3) {
      grain.push({
        x: tr.cx[i] + (rnd() - 0.5) * (tr.width - 1.2),
        z: tr.cz[i] + (rnd() - 0.5) * (tr.width - 1.2),
        s: rnd() < 0.5 ? 0.34 : 0.62
      });
    }

    // DRS（主动空力）激活区：仅直道区段
    const drs = new Path2D();
    for (const z of (tr.zones || [])) {
      const a = z[0], b = z[1];
      let first = true;
      for (let k = 0; k <= 60; k++) {
        const i = (a + Math.round((b - a) * k / 60)) % n;
        const x = tr.cx[i], zc = tr.cz[i];
        first ? (drs.moveTo(x, zc), first = false) : drs.lineTo(x, zc);
      }
    }

    paths = { trackId: tr.id, center, edgeL, edgeR, kerbL, kerbR, pit, pitDash, pitBoxes, pitMarks, checker, grain, drs, KERB_W, half, nx, nz };
  }

  /* ---------------- 车辆精灵 ---------------- */
  /* 9 行 × 5 列俯视像素车：B=车身色 A=涂装辅色 C=座舱 T=轮胎 */
  const SPRITE = [
    'BBBBB',
    '..A..',
    '.TBT.',
    '.TBT.',
    '..C..',
    '.TBT.',
    '.TBT.',
    '..B..',
    'BBBBB'
  ];
  function makeSprite(team, wear) {
    const c = document.createElement('canvas');
    c.width = CAR_W + 2; c.height = CAR_H + 2;
    const g = c.getContext('2d');
    // 1) 暗色描边：把车身像素膨胀 1 px，提升在沥青上的辨识度
    g.fillStyle = '#0b0e13';
    for (let r = 0; r < CAR_H; r++) {
      const row = SPRITE[r];
      for (let col = 0; col < CAR_W; col++) {
        if (row[col] === '.') continue;
        g.fillRect(col, r, 3, 3);
      }
    }
    // 2) 本体
    const body = team.color || '#ffffff';
    const accent = team.accent || '#ffffff';
    const tyre = mix(PAL.tyreNew, PAL.tyreOld, Math.max(0, Math.min(1, wear)));
    for (let r = 0; r < CAR_H; r++) {
      const row = SPRITE[r];
      for (let col = 0; col < CAR_W; col++) {
        const ch = row[col];
        if (ch === '.') continue;
        let col2 = body;
        if (ch === 'A') col2 = accent;
        else if (ch === 'C') col2 = PAL.carbon;
        else if (ch === 'T') col2 = tyre;
        g.fillStyle = col2;
        g.fillRect(col + 1, r + 1, 1, 1);
      }
    }
    return c;
  }
  function mix(a, b, t) {
    const pa = hex(a), pb = hex(b);
    const r = Math.round(pa[0] + (pb[0] - pa[0]) * t);
    const g = Math.round(pa[1] + (pb[1] - pa[1]) * t);
    const bl = Math.round(pa[2] + (pb[2] - pa[2]) * t);
    return 'rgb(' + r + ',' + g + ',' + bl + ')';
  }
  function hex(h) {
    const v = parseInt(h.slice(1), 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }
  function spriteFor(car) {
    const bucket = Math.min(5, Math.floor((car.tyre ? car.tyre.wear : 0) * 5));
    const key = car.team.id + ':' + bucket;
    let s = spriteCache.get(key);
    if (!s) { s = makeSprite(car.team, bucket / 5); spriteCache.set(key, s); }
    return s;
  }

  function buildCars(list) {
    cars = list || [];
    spriteCache.clear();
  }

  /* ---------------- 相机 ---------------- */
  function setCameraMode() { return { id: 'top', name: '俯视图' }; }
  function nextCamera() { return setCameraMode(); }

  function updateCamera(dt, p) {
    if (!p) return;
    const speed = Math.max(0, p.speed);
    const yaw = p.yaw;
    if (!cam.init) { cam.yaw = yaw; cam.init = true; }
    // 朝向平滑，避免转弯时画面抖动
    let dy = yaw - cam.yaw;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    cam.yaw += dy * Math.min(1, dt * 7);
    // 速度越快视野越宽
    const tz = CAM.base - Math.min(CAM.fast, speed * CAM.k);
    cam.zoom += (tz - cam.zoom) * Math.min(1, dt * 2.2);
    // 相机中心 = 车辆前方 ahead 米（车辆因此落在画面下方 68% 处）
    const ahead = (CAM.ahead * VH) / cam.zoom;
    cam.x = p.x + Math.cos(cam.yaw) * ahead;
    cam.z = p.z + Math.sin(cam.yaw) * ahead;
    cam.rot = cam.yaw + Math.PI / 2;
  }

  function project(x, z) {
    const dx = x - cam.x, dz = z - cam.z;
    const c = Math.cos(cam.rot), s = Math.sin(cam.rot);
    return {
      x: VW * 0.5 + (dx * c + dz * s) * cam.zoom,
      y: VH * 0.5 + (-dx * s + dz * c) * cam.zoom
    };
  }
  function worldTransform() {
    const c = Math.cos(cam.rot) * cam.zoom, s = Math.sin(cam.rot) * cam.zoom;
    return {
      a: c, b: -s, c: s, d: c,
      e: VW * 0.5 - cam.zoom * (cam.x * Math.cos(cam.rot) + cam.z * Math.sin(cam.rot)),
      f: VH * 0.5 + cam.zoom * (cam.x * Math.sin(cam.rot) - cam.z * Math.cos(cam.rot))
    };
  }

  /* ---------------- 每帧渲染 ---------------- */
  function update(dt, s, tr, p) {
    session = s; player = p;
    if (!tr) return;
    if (!paths || paths.trackId !== tr.id) buildTrack(tr);
    updateCamera(dt, p);
    updateEffects(dt, s);

    const g = bctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.imageSmoothingEnabled = false;

    // 草地底色
    g.fillStyle = PAL.grass;
    g.fillRect(0, 0, VW, VH);

    const M = worldTransform();
    g.setTransform(M.a, M.b, M.c, M.d, M.e, M.f);

    // 草地颗粒（世界锁定，8 m 网格）
    g.fillStyle = PAL.grassDot;
    const cell = 9;
    const x0 = Math.floor((cam.x - VW / cam.zoom) / cell) - 1;
    const x1 = Math.floor((cam.x + VW / cam.zoom) / cell) + 1;
    const z0 = Math.floor((cam.z - VH / cam.zoom) / cell) - 1;
    const z1 = Math.floor((cam.z + VH / cam.zoom) / cell) + 1;
    for (let i = x0; i <= x1; i++) {
      for (let j = z0; j <= z1; j++) {
        const h = (i * 73856093) ^ (j * 19349663);
        if ((h & 7) !== 0) continue;
        g.fillRect(i * cell + ((h >> 3) & 7), j * cell + ((h >> 6) & 7), 1, 1);
      }
    }

    // 沥青
    g.lineCap = 'round'; g.lineJoin = 'round';
    g.strokeStyle = PAL.asphalt;
    g.lineWidth = tr.width;
    g.stroke(paths.center);

    // 沥青颗粒
    g.fillStyle = PAL.asphaltDot;
    for (const gr of paths.grain) g.fillRect(gr.x, gr.z, gr.s, gr.s);

    // 路肩（红白交替）
    g.lineWidth = paths.KERB_W;
    g.setLineDash([]);
    g.strokeStyle = PAL.kerbR;
    g.stroke(paths.kerbL); g.stroke(paths.kerbR);
    g.setLineDash([3.2, 3.2]);
    g.lineDashOffset = 3.2;
    g.strokeStyle = PAL.kerbW;
    g.stroke(paths.kerbL); g.stroke(paths.kerbR);
    g.setLineDash([]);
    g.lineDashOffset = 0;

    // 白色边线
    g.strokeStyle = PAL.line;
    g.lineWidth = 0.35;
    g.stroke(paths.edgeL); g.stroke(paths.edgeR);

    // DRS（主动空力）激活区提示（仅直道）
    if (tr.zones && tr.zones.length) {
      g.strokeStyle = 'rgba(70,213,255,.34)';
      g.lineWidth = 0.8;
      g.setLineDash([5, 5]);
      g.stroke(paths.drs);
      g.setLineDash([]);
    }

    // 维修区
    g.strokeStyle = PAL.pit;
    g.lineWidth = 10;
    g.stroke(paths.pit);
    g.strokeStyle = PAL.pitLine;
    g.lineWidth = 0.4;
    g.setLineDash([2, 2]);
    g.stroke(paths.pitDash);
    g.setLineDash([]);
    // 维修位
    g.fillStyle = 'rgba(201,180,99,.45)';
    for (const b of paths.pitBoxes) {
      const nx2 = -Math.sin(b.yaw), nz2 = Math.cos(b.yaw);
      g.fillRect(b.x - 1.6, b.z - 1.6, 3.2, 3.2);
    }
    // 维修区进出白线
    g.strokeStyle = 'rgba(235,240,248,.85)';
    g.lineWidth = 0.5;
    for (const m of paths.pitMarks) {
      g.beginPath();
      g.moveTo(m.x0, m.z0);
      g.lineTo(m.x1, m.z1);
      g.stroke();
    }

    // 刹车痕
    if (marks.length) {
      g.fillStyle = 'rgba(18,18,22,.55)';
      for (const m of marks) g.fillRect(m.x, m.z, 0.5, 0.5);
    }

    // 起跑线棋盘格
    for (const c of paths.checker) {
      g.fillStyle = c.dark ? PAL.startB : PAL.startW;
      const len = 1.4;
      g.beginPath();
      g.moveTo(c.x0, c.z0);
      g.lineTo(c.x0 + c.ux * len, c.z0 + c.uz * len);
      g.lineTo(c.x1 + c.ux * len, c.z1 + c.uz * len);
      g.lineTo(c.x1, c.z1);
      g.closePath();
      g.fill();
    }

    // 轮胎烟雾（世界空间）
    for (const sm of smoke) {
      g.globalAlpha = sm.life / sm.max;
      g.fillStyle = sm.cold ? '#dfe6ef' : '#c9ced6';
      const sz = sm.sz;
      g.fillRect(sm.x, sm.z, sz, sz);
    }
    g.globalAlpha = 1;

    // 车辆（屏幕空间绘制，保证像素对齐）
    g.setTransform(1, 0, 0, 1, 0, 0);
    drawCars(g, s, p);

    // 雨
    if (s && s.rain > 0.05) drawRain(g, s.rain, dt);

    // 输出到主画布
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(buf, 0, 0, VW, VH, 0, 0, canvas.width, canvas.height);
  }

  function drawCars(g, s, p) {
    const list = s && s.cars ? s.cars : cars;
    for (const car of list) {
      const pr = project(car.x, car.z);
      if (pr.x < -30 || pr.x > VW + 30 || pr.y < -30 || pr.y > VH + 30) continue;
      const spr = spriteFor(car);
      const w = (CAR_W + 2) * CAR_PX * cam.zoom, h = (CAR_H + 2) * CAR_PX * cam.zoom;
      let ang = car.yaw - cam.yaw;
      while (ang > Math.PI) ang -= Math.PI * 2;
      while (ang < -Math.PI) ang += Math.PI * 2;
      g.save();
      g.translate(Math.round(pr.x * 4) / 4, Math.round(pr.y * 4) / 4);
      if (car.isPlayer) ang = 0;          // 玩家车头恒朝上
      else g.rotate(ang);
      g.imageSmoothingEnabled = false;
      g.drawImage(spr, -w / 2, -h / 2, w, h);
      g.restore();
      // 玩家标记
      if (car.isPlayer) {
        g.fillStyle = '#ffd23f';
        const my = pr.y - h * 0.9;
        g.beginPath();
        g.moveTo(pr.x, my + 4); g.lineTo(pr.x - 3.5, my); g.lineTo(pr.x + 3.5, my);
        g.closePath(); g.fill();
      }
    }
  }

  /* ---------------- 特效 ---------------- */
  function updateEffects(dt, s) {
    if (!s) return;
    // 烟雾与刹车痕
    for (const car of s.cars) {
      const slip = car.slipPower || 0;
      if (slip > 9000 && car.speed > 6) {
        if (Math.random() < 0.55) {
          const back = Math.atan2(car.yaw, 0);
          smoke.push({
            x: car.x - Math.cos(car.yaw) * 1.8 + (Math.random() - 0.5) * 1.6,
            z: car.z - Math.sin(car.yaw) * 1.8 + (Math.random() - 0.5) * 1.6,
            vx: (Math.random() - 0.5) * 3, vz: (Math.random() - 0.5) * 3,
            life: 0.9, max: 0.9, sz: 0.6 + Math.random() * 0.8
          });
        }
        if (marks.length < 900 && Math.random() < 0.4) {
          marks.push({ x: car.x, z: car.z });
        }
      }
    }
    for (let i = smoke.length - 1; i >= 0; i--) {
      const sm = smoke[i];
      sm.life -= dt; sm.x += sm.vx * dt; sm.z += sm.vz * dt; sm.vx *= 0.94; sm.vz *= 0.94;
      sm.sz += dt * 1.6;
      if (sm.life <= 0) smoke.splice(i, 1);
    }
    if (marks.length > 900) marks.splice(0, marks.length - 900);
  }

  function drawRain(g, rain, dt) {
    g.save();
    g.globalAlpha = Math.min(0.5, 0.18 + rain * 0.4);
    g.strokeStyle = '#8fc7e8';
    g.lineWidth = 1;
    const n = Math.round(20 + rain * 60);
    for (let i = 0; i < n; i++) {
      const x = (i * 97 + ((i * 13) % 7) * 11) % VW;
      const y = (i * 53 + ((i * 7) % 11) * 17) % VH;
      g.beginPath();
      g.moveTo(x, y); g.lineTo(x - 2, y + 6);
      g.stroke();
    }
    g.restore();
  }

  /* ---------------- 车库展示 ---------------- */
  function buildShowroom(team, driver) {
    showroom.team = team; showroom.driver = driver;
  }
  function updateShowroom(dt) {
    if (!bctx || !showroom.team) return;
    const g = bctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.imageSmoothingEnabled = false;
    g.fillStyle = '#0b0e13';
    g.fillRect(0, 0, VW, VH);
    // 车库地面网格
    g.fillStyle = 'rgba(120,150,190,.07)';
    for (let i = 0; i < VW; i += 16) g.fillRect(i, 0, 1, VH);
    for (let j = 0; j < VH; j += 16) g.fillRect(0, j, VW, 1);
    // 车辆像素图（放大展示）
    const spr = makeSprite(showroom.team, 0);
    const sc = 8;
    const w = (CAR_W + 2) * sc, h = (CAR_H + 2) * sc;
    const ox = Math.round((VW - w) / 2), oy = Math.round((VH - h) / 2) - 4;
    g.drawImage(spr, ox, oy, w, h);
    // 车队色条
    g.fillStyle = showroom.team.color || '#ffffff';
    g.fillRect(ox, oy + h + 4, w, 3);
    g.fillStyle = 'rgba(255,255,255,.08)';
    g.fillRect(ox, oy - 6, w, 2);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(buf, 0, 0, VW, VH, 0, 0, canvas.width, canvas.height);
  }

  return {
    init, buildTrack, buildCars, update, resize, setCameraMode, nextCamera,
    buildShowroom, updateShowroom,
    get camera() { return cam; },
    get viewport() { return { w: VW, h: VH }; }
  };
})();
