/* ==========================================================================
   F1 2026 · 核心引擎
   赛道运行时 / 车辆物理 / 轮胎与能量 / AI 车手 / 赛事流程
   ========================================================================== */

const F1_ENGINE = (() => {

  const R = F1.RULES;

  /* ---------------- 物理常量（2026 规格推算） ---------------- */
  const PHYS = {
    m: 798,                 // kg（干重：含车手，不含燃油；燃油重量动态叠加）
    mDry: 752,              // kg，最轻状态（油箱空）质量
    fuelMassFactor: 1.0,    // 1 kg 燃油 = 1 kg 质量
    Iz: 1150,               // kg·m² 偏航惯量
    a: 1.87,                // 质心到前轴 (m)  轴距 3.4m，前轴载荷约 45%
    b: 1.53,                // 质心到后轴 (m)  后轴载荷约 55%
    g: 9.81,
    rho: 1.225,
    kDown: 1.90,            // 下压力系数 N/(m/s)²  (2026 车约 300km/h 时 1.5 倍自重)
    cdA: 1.02,              // 弯道模式风阻 (m²)
    cdAStraight: 0.64,      // 直道模式（主动空力 X-Mode）风阻
    brakeMax: 1.05,
    rollC: 0.014,
    steerLow: 0.52,         // rad @ 低速
    steerHigh: 0.115,       // rad @ 高速
    Cf: 9.5,                // 前胎侧偏刚度
    Cr: 10.5,               // 后胎侧偏刚度
    gearSpeeds: [[0, 96], [96, 138], [138, 178], [178, 216], [216, 250], [250, 281], [281, 310], [310, 356]],
    rpmIdle: 1200, rpmMax: 15000,
    shiftUp: 14200, shiftDown: 9400
  };

  /* 车身部件：碰撞会按撞击位置损坏对应部件，进站可更换。
     time = 更换该部件额外增加的停站时间（秒）。 */
  const PARTS = {
    front:  { name: '前翼',     en: 'FRONT WING', time: 1.8, icon: '▽' },
    rear:   { name: '尾翼',     en: 'REAR WING',  time: 1.8, icon: '△' },
    floor:  { name: '底板',     en: 'FLOOR',      time: 2.6, icon: '▭' },
    susp:   { name: '悬挂',     en: 'SUSPENSION', time: 3.0, icon: '⌁' },
    engine: { name: '动力单元', en: 'POWER UNIT', time: 5.0, icon: '⚙' }
  };

  const SURFACE = {
    track: { grip: 1.00, drag: 1.00, name: '赛道' },
    kerb:  { grip: 0.93, drag: 1.03, name: '路肩' },
    pit:   { grip: 0.86, drag: 1.35, name: '维修区' },
    grass: { grip: 0.55, drag: 4.60, name: '草地' },
    gravel:{ grip: 0.44, drag: 8.20, name: '砂石区' }
  };

  /* ---------------- 赛道运行时 ---------------- */
  class Track {
    constructor(geom) {
      this.id = geom.id;
      this.name = geom.name; this.nameEn = geom.nameEn;
      this.country = geom.country; this.flag = geom.flag; this.city = geom.city;
      this.length = geom.length; this.laps = geom.laps; this.width = geom.width;
      this.zones = geom.zones || [];
      this.refLap = geom.refLap || geom.lapTime;
      this.modelLap = geom.lapTime;
      this.speedCal = 1;   // 速度剖面直接来自物理模型，不再放大（避免目标速度超过车辆极限）

      const c = geom.c, l = geom.l;
      this.n = c.length;
      this.cx = new Float64Array(this.n); this.cz = new Float64Array(this.n);
      this.lx = new Float64Array(this.n); this.lz = new Float64Array(this.n);
      this.segLen = new Float64Array(this.n);
      this.cum = new Float64Array(this.n + 1);
      this.kappa = new Float64Array(this.n);
      this.vref = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) {
        this.cx[i] = c[i][0]; this.cz[i] = c[i][1];
        this.lx[i] = l[i][0]; this.lz[i] = l[i][1];
        this.kappa[i] = geom.k[i];
        this.vref[i] = geom.v[i] * this.speedCal;
      }
      for (let i = 0; i < this.n; i++) {
        const j = (i + 1) % this.n;
        this.segLen[i] = Math.hypot(this.cx[j] - this.cx[i], this.cz[j] - this.cz[i]);
        this.cum[i + 1] = this.cum[i] + this.segLen[i];
      }
      this.total = this.cum[this.n];
      // 赛车线弧长比例（用于把中心线 s 映射到赛车线 s）
      this.lineCum = new Float64Array(this.n + 1);
      for (let i = 0; i < this.n; i++) {
        const j = (i + 1) % this.n;
        this.lineCum[i + 1] = this.lineCum[i] + Math.hypot(this.lx[j] - this.lx[i], this.lz[j] - this.lz[i]);
      }
      this.lineTotal = this.lineCum[this.n];
      // 空间索引（网格哈希）
      this.cell = 60;
      this.grid = new Map();
      for (let i = 0; i < this.n; i++) {
        const j = (i + 1) % this.n;
        const x0 = Math.min(this.cx[i], this.cx[j]), x1 = Math.max(this.cx[i], this.cx[j]);
        const z0 = Math.min(this.cz[i], this.cz[j]), z1 = Math.max(this.cz[i], this.cz[j]);
        for (let gx = Math.floor(x0 / this.cell); gx <= Math.floor(x1 / this.cell); gx++)
          for (let gz = Math.floor(z0 / this.cell); gz <= Math.floor(z1 / this.cell); gz++) {
            const key = gx + ',' + gz;
            let arr = this.grid.get(key);
            if (!arr) { arr = []; this.grid.set(key, arr); }
            arr.push(i);
          }
      }
      // 起跑线方向 & 网格
      this.startIdx = 0;
      this.startDir = Math.atan2(this.lz[1] - this.lz[0], this.lx[1] - this.lx[0]);
      // 直道模式（主动空力）激活区索引集合
      this.activation = new Set();
      for (const z of this.zones) for (let i = z[0]; i <= z[1]; i++) this.activation.add(i % this.n);
      // 维修区：起点直道左侧
      this.pitEntryIdx = 0; this.pitExitIdx = 0;
      this.buildPit();
    }

    buildPit() {
      // 在起跑线前后找一段足够长的直道作为维修区
      let straight = [];
      let cur = [];
      for (let i = 0; i < this.n; i++) {
        if (Math.abs(this.kappa[i]) < 0.0022) cur.push(i);
        else { if (cur.length > straight.length) straight = cur; cur = []; }
      }
      if (cur.length > straight.length) straight = cur;
      this.straightIdx = straight;
      const len = straight.length;
      this.pitEntryIdx = straight[Math.max(0, Math.floor(len * 0.25))];
      this.pitExitIdx = straight[Math.min(len - 1, Math.floor(len * 0.80))];
      this.pitLane = [];
      const a = this.pitEntryIdx, b = this.pitExitIdx;
      // 通道引道：起点前移到入口之前（车辆在此段仍走主赛道路线，便于自然切入，不做瞬移）
      const lead = 140;                                  // 引道长度（米）
      const segLen0 = this.segLen[this.pitEntryIdx] || 4;
      const pre = Math.max(1, Math.round(lead / Math.max(1, segLen0)));
      const startIdx = ((this.pitEntryIdx - pre) % this.n + this.n) % this.n;
      const span = ((b - startIdx) % this.n + this.n) % this.n;
      const steps = 48;
      const entryS = this.cum[this.pitEntryIdx];
      const pitLat = -(this.width / 2 + 5.5);            // 维修通道横向偏移（左）
      const half = this.total * 0.5;
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        const i = (startIdx + Math.round(span * t)) % this.n;
        const j = (i + 1) % this.n;
        const dx = this.cx[j] - this.cx[i], dz = this.cz[j] - this.cz[i];
        const L = Math.hypot(dx, dz) || 1;
        const nx = -dz / L, nz = dx / L;     // 左法向
        // rel：相对维修区入口白线的前向距离（负=入口之前）
        let rel = this.cum[i] - entryS;
        if (rel < -half) rel += this.total;
        if (rel > half) rel -= this.total;
        // 横向渐变：越过入口白线之后才开始偏移，引道段与主赛道完全重合
        const ramp = rel <= 0 ? 0 : Math.min(1, rel / 55);
        const lat = pitLat * ramp;
        this.pitLane.push({ x: this.cx[i] + nx * lat, z: this.cz[i] + nz * lat, s: this.cum[i], lat, rel });
      }
      // 通道弧长（进站脚本沿通道行驶用）
      this.pitLaneCum = [0];
      for (let k = 1; k < this.pitLane.length; k++) {
        const p = this.pitLane[k - 1], q = this.pitLane[k];
        this.pitLaneCum.push(this.pitLaneCum[k - 1] + Math.hypot(q.x - p.x, q.z - p.z));
      }
      this.pitLaneLen = this.pitLaneCum[this.pitLaneCum.length - 1];
      // 维修位：位于入口白线与出口白线之间的 ~45% 处（不含前方引道）
      const relMax = this.pitLane[this.pitLane.length - 1].rel;
      const relBox = Math.max(20, relMax * 0.45);
      let bi = 0, bd = Infinity;
      for (let k = 0; k < this.pitLane.length; k++) {
        const d = Math.abs(this.pitLane[k].rel - relBox);
        if (d < bd) { bd = d; bi = k; }
      }
      this.pitLaneStopS = this.pitLaneCum[Math.max(2, bi)];
      // 引道长度：通道起点到入口白线的距离（车辆在此之前不可进入通道）
      this.pitLaneLead = Math.max(10, -this.pitLane[0].rel);
      this.pitLat = pitLat;
      // 维修区范围掩码（处理索引环绕）
      this.pitMask = new Uint8Array(this.n);
      for (let k = this.pitEntryIdx; ; k = (k + 1) % this.n) {
        this.pitMask[k] = 1;
        if (k === this.pitExitIdx) break;
      }
    }

    /** 维修区通道：沿通道弧长取点位与朝向 */
    pitLanePose(sAlong) {
      const lane = this.pitLane, cum = this.pitLaneCum;
      const s = Math.max(0, Math.min(this.pitLaneLen, sAlong || 0));
      let k = 1;
      while (k < cum.length - 1 && cum[k] < s) k++;
      const seg = Math.max(1e-6, cum[k] - cum[k - 1]);
      const t = Math.max(0, Math.min(1, (s - cum[k - 1]) / seg));
      const a = lane[k - 1], b = lane[k];
      return {
        x: a.x + (b.x - a.x) * t,
        z: a.z + (b.z - a.z) * t,
        yaw: Math.atan2(b.z - a.z, b.x - a.x),
        s: a.s + (b.s - a.s) * t,
        lat: a.lat + (b.lat - a.lat) * t
      };
    }

    /** 由「相对入口的前向距离」求通道弧长（用于切入时与当前位置对齐，避免瞬移） */
    pitLaneSAtRel(rel) {
      const lane = this.pitLane, cum = this.pitLaneCum;
      let best = 0, bestD = Infinity;
      for (let k = 0; k < lane.length; k++) {
        const d = Math.abs(lane[k].rel - rel);
        if (d < bestD) { bestD = d; best = k; }
      }
      return cum[best];
    }

    /** 最近点查询 → {i, seg, t, s, lat, head, kappa, onTrack} */
    nearest(x, z, hint) {
      let best = null, bestD = Infinity;
      const cands = [];
      if (hint >= 0) {
        for (let d = -12; d <= 12; d++) cands.push(((hint + d) % this.n + this.n) % this.n);
      }
      const gx = Math.floor(x / this.cell), gz = Math.floor(z / this.cell);
      for (let ax = -1; ax <= 1; ax++) for (let az = -1; az <= 1; az++) {
        const arr = this.grid.get((gx + ax) + ',' + (gz + az));
        if (arr) for (const i of arr) cands.push(i);
      }
      for (const i of cands) {
        const j = (i + 1) % this.n;
        const ax = this.cx[i], az = this.cz[i];
        const bx = this.cx[j], bz = this.cz[j];
        const dx = bx - ax, dz = bz - az;
        const L2 = dx * dx + dz * dz;
        let t = L2 > 0 ? ((x - ax) * dx + (z - az) * dz) / L2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const px = ax + dx * t, pz = az + dz * t;
        const d = (x - px) * (x - px) + (z - pz) * (z - pz);
        if (d < bestD) { bestD = d; best = { i, t, px, pz, dx, dz, L2 }; }
      }
      if (!best) return null;
      const { i, t, px, pz } = best;
      const j = (i + 1) % this.n;
      const L = this.segLen[i] || 1;
      const head = Math.atan2(this.cz[j] - this.cz[i], this.cx[j] - this.cx[i]);
      const nx = -Math.sin(head), nz = Math.cos(head);
      const lat = (x - px) * nx + (z - pz) * nz;
      const s = this.cum[i] + t * L;
      const kappa = this.kappa[i] * (1 - t) + this.kappa[j] * t;
      const halfW = this.width / 2;
      let onTrack = true, surface = 'track';
      if (Math.abs(lat) > halfW + 0.9) {
        onTrack = false;
        // 维修区通道：维修区范围内的专用路面（其余为草地）
        surface = (this.pitMask && this.pitMask[i] && Math.abs(lat) < halfW + 9) ? 'pit' : 'grass';
      }
      else if (Math.abs(lat) > halfW - 1.4) { surface = 'kerb'; }
      return { i, t, s, lat, head, kappa, onTrack, surface, px, pz };
    }

    /** 中心线 s → 索引 */
    idxAt(s) {
      s = ((s % this.total) + this.total) % this.total;
      let lo = 0, hi = this.n;
      while (lo < hi - 1) { const mid = (lo + hi) >> 1; if (this.cum[mid] <= s) lo = mid; else hi = mid; }
      return lo;
    }

    /** 赛车线上 s 处的目标速度 (m/s) */
    targetSpeed(s) {
      const i = this.idxAt(s);
      return this.vref[i];
    }

    /** 赛车线上的点（s 按中心线总长归一化） */
    linePoint(s) {
      const f = ((s % this.total) + this.total) % this.total / this.total * this.n;
      const i = Math.floor(f) % this.n, t = f - Math.floor(f);
      const j = (i + 1) % this.n;
      return {
        x: this.lx[i] + (this.lx[j] - this.lx[i]) * t,
        z: this.lz[i] + (this.lz[j] - this.lz[i]) * t
      };
    }

    /** 赛车线弧长 → 索引（二分，段长不均时必须用查找而非平均比例） */
    idxAtLine(s) {
      s = ((s % this.lineTotal) + this.lineTotal) % this.lineTotal;
      let lo = 0, hi = this.n;
      while (lo < hi - 1) { const mid = (lo + hi) >> 1; if (this.lineCum[mid] <= s) lo = mid; else hi = mid; }
      return lo;
    }

    /**
     * 中心线弧长 s → 赛车线上的点。
     * 赛车线比中心线短（切弯），因此先按索引把中心线弧长映射到赛车线弧长，
     * 再在赛车线上取点，避免 AI 前视距离被系统性拉长。
     */
    /* 赛车线上的点；margin > 0 时把目标点向中心线收缩，保留赛道余量
       （赛车线在弯心会贴到赛道边缘，AI 照抄会直接冲出赛道） */
    racingPoint(s, margin) {
      const sMod = ((s % this.total) + this.total) % this.total;
      const i = this.idxAt(sMod);
      const j = (i + 1) % this.n;
      const Lc = this.segLen[i] || 1;
      const t = Math.max(0, Math.min(1, (sMod - this.cum[i]) / Lc));
      const rs = this.lineCum[i] + (this.lineCum[i + 1] - this.lineCum[i]) * t;
      const a = this.idxAtLine(rs);
      const b = (a + 1) % this.n;
      const La = this.lineCum[a + 1] - this.lineCum[a];
      const u = La > 1e-6 ? Math.max(0, Math.min(1, (rs - this.lineCum[a]) / La)) : 0;
      let x = this.lx[a] + (this.lx[b] - this.lx[a]) * u;
      let z = this.lz[a] + (this.lz[b] - this.lz[a]) * u;
      if (margin > 0) {
        const cxp = this.cx[a] + (this.cx[b] - this.cx[a]) * u;
        const czp = this.cz[a] + (this.cz[b] - this.cz[a]) * u;
        const dx = x - cxp, dz = z - czp;
        const d = Math.hypot(dx, dz);
        const maxD = Math.max(0, this.width / 2 - margin);
        if (d > maxD && d > 1e-6) { const k = maxD / d; x = cxp + dx * k; z = czp + dz * k; }
      }
      return { x, z };
    }

    /** 赛车线在索引 i 处的横向偏移（已向中心线收缩 margin） */
    racingLat(i, margin) {
      const j = (i + 1) % this.n;
      const dx = this.cx[j] - this.cx[i], dz = this.cz[j] - this.cz[i];
      const L = Math.hypot(dx, dz) || 1;
      const nx = -dz / L, nz = dx / L;
      const lat = (this.lx[i] - this.cx[i]) * nx + (this.lz[i] - this.cz[i]) * nz;
      const maxD = Math.max(0, this.width / 2 - (margin || 1.8));
      return Math.max(-maxD, Math.min(maxD, lat));
    }

    /** 起点网格位（staggered） */
    /* 发车格：以「中心线」为基准（赛车线本身已偏离中心线，用它会导致车手站到草地），
       并参考赛车线在该处的横向位置排布，使车手起跑就接近赛车线、同时保证在赛道内。
       排布方向：自起跑线向「后」方延伸（P1 最靠近起跑线，P22 最后），
       弧长 s 递减（s=0 为起跑线），格间距 8 m。 */
    gridSlot(pos) {
      const SPACING = 8.0;   // 相邻发车格间距（m）
      const BACK = 14.0;     // P1 距起跑线距离（m）
      const sGrid = this.total - BACK - SPACING * pos;
      const i = this.idxAt(sGrid);
      const j = (i + 1) % this.n;
      const dx = this.cx[j] - this.cx[i], dz = this.cz[j] - this.cz[i];
      const L = Math.hypot(dx, dz) || 1;
      const nx = -dz / L, nz = dx / L;
      // 赛车线相对中心线在该索引处的横向偏移（保留余量）
      const lineLat = this.racingLat(i, 2.4);
      const side = (pos % 2 === 0 ? 1 : -1);
      const maxLat = Math.max(1.2, this.width / 2 - 2.3);   // 保证两列都在赛道内
      const lat = Math.max(-maxLat, Math.min(maxLat, lineLat + side * 2.6));
      return {
        x: this.cx[i] + nx * lat,
        z: this.cz[i] + nz * lat,
        yaw: Math.atan2(dz, dx)
      };
    }
  }

  /* ---------------- 轮胎 ----------------
     磨损模型：轮胎寿命是「里程」概念 —— 一条配方可跑 lifeKm 公里（再乘赛道退化系数），
     打滑显著加速磨损，过热同样加速磨损；磨平（wear ≥ 1）后抓地继续下降。
     温度模型：平衡温度随车速与滑移升高；偏离工作温度窗口会损失抓地。 */
  class Tyre {
    constructor(compound) {
      this.lapKm = 5.45;                // 单圈公里数（Session 初始化时按赛道设置）
      this.degFactor = 1.0;             // 赛道退化系数（低退化赛道胎更耐用）
      this.setCompound(compound, 0);
    }
    setCompound(id, age) {
      const c = F1.COMPOUNDS[id];
      this.id = id; this.def = c;
      this.age = age || 0;              // 已用圈数
      this.wear = 0;                    // 0..1 磨损（1 = 设计寿命用尽）
      this.temp = 55;                   // °C
      this.laps = 0;
      this.degFactor = this.degFactor || 1.0;
      this.heatFlag = false;
    }
    get color() { return this.def.band; }
    /** 设计寿命里程（km） */
    lifeKm() { return this.def.km * this.degFactor; }
    /** 设计寿命（圈） */
    lifeLaps() { return this.lifeKm() / Math.max(1.5, this.lapKm); }
    /** 剩余可用圈数 */
    remainingLaps() { return Math.max(0, this.lifeLaps() * (1 - this.wear)); }
    /** 温度偏离（正=过热） */
    tempDelta() { return this.temp - this.def.temp; }

    /** 当前抓地力系数 */
    grip(surface, rain) {
      let g = this.def.grip;
      // 磨损：线性损失（最多 -30%）；磨平后额外下降但保留基本抓地
      g *= (1 - 0.30 * Math.min(1, this.wear));
      if (this.wear > 1) g *= Math.max(0.62, 1 - (this.wear - 1) * 0.30);
      // 温度窗口：偏离最佳工作温度损失抓地（冷胎更明显）
      const dT = this.tempDelta();
      g *= 1 - Math.min(0.22, Math.max(0, Math.abs(dT) - 14) * 0.007);
      if (rain > 0) {
        if (this.id === 'wet') g *= 1.05;
        else if (this.id === 'inter') g *= 1 - 0.25 * rain;
        else g *= 1 - 0.45 * rain;
      }
      if (surface === 'kerb') g *= 0.92;
      else if (surface === 'grass') g *= 0.62;
      else if (surface === 'gravel') g *= 0.52;
      return g;
    }

    /** 磨损与温度：按里程 + 滑移 + 温度计算 */
    update(dt, slipPower, speed, surface, rain) {
      const km = speed * dt / 1000;
      const slipN = Math.min(3, slipPower / 40000);
      // 磨损：以设计寿命里程为归一化尺度
      const lifeKm = Math.max(0.5, this.lifeKm());
      // 过热加速磨损（超温 16°C 起），温度不足也略微加速
      const dT = this.tempDelta();
      const heatPen = dT > 16 ? 1 + Math.min(1.3, (dT - 16) * 0.05) : (dT < -20 ? 1.18 : 1);
      // 打滑/大侧向滑移是主要磨损来源
      const slipPen = 1 + slipN * 0.55;
      this.wear = Math.min(1.35, this.wear + (km / lifeKm) * slipPen * heatPen);

      // 温度：高速/大滑移时升温，冷却较慢（τ≈5s 升温、20s 降温）
      const target = this.def.temp * (0.72 + 0.28 * Math.min(1, speed / 50)) + slipN * 12;
      const cool = surface === 'grass' ? 0.35 : 1;
      const rate = (target > this.temp) ? 0.20 : 0.05;
      this.temp += ((target - this.temp) * cool) * Math.min(1, dt * rate);
      this.temp = Math.max(10, Math.min(150, this.temp));
      this.heatFlag = dT > 16;
    }

    /** 轮胎状态评估（HUD / 策略使用） */
    status() {
      const dT = this.tempDelta();
      const rem = this.remainingLaps();
      if (this.wear >= 1) return { key: 'wornout', text: '胎面磨平', color: '#ff4d4f', urgent: true, rem };
      if (dT > 18) return { key: 'hot', text: `过热 ${Math.round(this.temp)}°`, color: '#ff8c42', urgent: true, rem };
      if (rem < 1.2) return { key: 'critical', text: `仅剩 ${rem.toFixed(1)} 圈`, color: '#ff4d4f', urgent: true, rem };
      if (dT < -22) return { key: 'cold', text: '温度不足', color: '#4dd8ff', urgent: false, rem };
      if (rem < 2.6) return { key: 'warn', text: `剩 ${rem.toFixed(1)} 圈`, color: '#ffb020', urgent: false, rem };
      if (this.wear > 0.62) return { key: 'used', text: '磨损偏高', color: '#ffb020', urgent: false, rem };
      return { key: 'ok', text: '状态良好', color: '#43d17f', urgent: false, rem };
    }
  }

  function steerLimitAt(v) {
    return PHYS.steerLow + (PHYS.steerHigh - PHYS.steerLow) * Math.min(1, Math.max(0, v) / 75);
  }

  /* ---------------- 车辆 ---------------- */
  class Car {
    constructor(opts) {
      this.team = opts.team;
      this.driver = opts.driver;
      this.isPlayer = !!opts.isPlayer;
      this.id = opts.id;
      this.name = opts.driver.name;
      this.num = opts.driver.num;
      this.color = opts.team.color;
      this.color2 = opts.team.color2;

      this.x = 0; this.z = 0; this.yaw = 0;
      this.vLong = 0; this.vLat = 0; this.yawRate = 0;
      this.speed = 0;
      this.gear = 1; this.rpm = PHYS.rpmIdle;
      this.throttle = 0; this.brake = 0; this.steer = 0;
      this.input = { throttle: 0, brake: 0, steer: 0, straight: false, overtake: false, handbrake: false };
      this.tyre = new Tyre('soft');
      this.ers = { energy: 8.0, deploy: 0, harvest: 0, mode: false, eligible: false, window: 4.0 };
      this.lap = 0; this.lastS = 0; this.s = 0; this.lat = 0;
      this.lapTimes = []; this.bestLap = Infinity; this.bestLapStr = '--:--.---';
      this.lastLapTime = 0; this.lapStart = 0;
      this.pos = 1; this.gapAhead = 0; this.gapBehind = 0;
      this.finished = false; this.retired = false; this.dnfReason = '';
      this.pitStops = 0; this.pitStopTimer = 0; this.pitting = false; this.pitRequest = false;
      this.compoundsUsed = new Set();
      this.penalty = 0; this.penaltyTimer = 0;
      this.safetyCar = false; this.vsc = false;
      this.wrongWay = false; this.offTrack = false;
      this.slipPower = 0;
      this.straightActive = false; this.overtakeActive = false;
      this.ai = null;
      this.brakeBias = 0.55;
      this.drsZone = false;
      this.rain = 0;
      this.distance = 0;
      this.collided = 0;
      /* 车身部件损坏度：0 = 完好，1 = 完全损毁。
         每个部件独立影响性能，进站时可以单独更换。 */
      this.parts = { front: 0, rear: 0, floor: 0, susp: 0, engine: 0 };
      this.partBiasDir = 1;      // 悬挂损坏导致的跑偏方向
      this.trackLimitsWarned = 0;
      // 燃油系统（2026 规则：起跑油量上限 110kg，每圈消耗随油量递减）
      this.fuel = 0;            // 当前油量 kg
      this.fuelStart = 0;       // 本段起始油量 kg
      this.fuelUsed = 0;        // 本圈已消耗 kg
      this.fuelTarget = 0;      // 进站目标油量 kg
      this.refueling = false;   // 进站中是否正在加油
      this.fuelWarned = false;  // 低油量已告警
      // 稳定性辅助（TC / ESC）
      this.tcEnabled = true; this.tcActive = false;
      this.escEnabled = true; this.escActive = false;
      this.driveWheelSpeed = 0;
    }

    reset(x, z, yaw) {
      this.x = x; this.z = z; this.yaw = yaw;
      this.vLong = 0; this.vLat = 0; this.yawRate = 0; this.speed = 0;
      this.gear = 1; this.rpm = PHYS.rpmIdle;
      this.lap = 0; this.bestLap = Infinity; this.lapTimes = [];
      this.pitStops = 0; this.pitting = false; this.penalty = 0;
      this.ers.energy = 8.0;
      this.retired = false; this.finished = false;
    }

    /** 当前总质量（干重 + 燃油重量）kg —— 油量越重加速/制动/过弯越差 */
    get mass() { return PHYS.mDry + (this.fuel || 0) * PHYS.fuelMassFactor; }

    get pos3() {
      return { x: this.x, y: 0, z: this.z };
    }

    /** 单步物理积分 */
    step(dt, track, world) {
      const inp = this.input;
      this.throttle = inp.throttle; this.brake = inp.brake; this.steer = inp.steer;

      const v = Math.max(0, this.vLong);
      const speed = Math.hypot(this.vLong, this.vLat);

      // --- 表面 ---
      const surf = this.surface || 'track';
      const sMul = SURFACE[surf].grip;
      // 爆胎：抓地大幅下降
      const blowMul = this.tyreBlowout ? 0.62 : 1;
      const mu = this.tyre.grip(surf, this.rain) * sMul * blowMul;

      // --- 法向载荷（下压力） ---
      /* 车身部件损坏：底板承担大部分下压力，前后翼次之。
         损坏是渐进的性能损失，不会突然失控 —— 这是真实 F1 的表现。 */
      const P = this.parts || {};
      const dmgFront = P.front || 0, dmgRear = P.rear || 0;
      const dmgFloor = P.floor || 0, dmgSusp = P.susp || 0;
      const downLoss = Math.min(0.78, dmgFloor * 0.45 + dmgFront * 0.14 + dmgRear * 0.14);
      const down = PHYS.kDown * v * v * (1 - downLoss);
      const mTot = this.mass;
      const Fz = mTot * PHYS.g + down;
      const Fzf = Fz * PHYS.b / (PHYS.a + PHYS.b);
      const Fzr = Fz * PHYS.a / (PHYS.a + PHYS.b);

      // --- 转向角 ---
      const steerLimit = steerLimitAt(v);
      // 车辆受损/爆胎时的方向偏置（车被拉向一侧，驾驶更难）
      const bias = (this.damageBias || 0) + (this.tyreBias || 0) * 0.35
                 + dmgSusp * 0.28 * (this.partBiasDir || 1);
      const delta = (inp.steer + bias) * steerLimit;

      // --- 侧偏角 ---
      const vRef = Math.max(Math.abs(this.vLong), 3.0);
      const dir = this.vLong >= 0 ? 1 : -1;
      const af = Math.atan2(this.vLat + PHYS.a * this.yawRate, vRef) - delta * dir;
      const ar = Math.atan2(this.vLat - PHYS.b * this.yawRate, vRef);

      // 前翼损坏 → 推头（转向不足）；后部损坏 → 甩尾（转向过度）
      const CfEff = PHYS.Cf * (1 - dmgFront * 0.42);
      const CrEff = PHYS.Cr * (1 - dmgRear * 0.45);
      let Fyf = -mu * Fzf * Math.tanh(CfEff * af);
      let Fyr = -mu * Fzr * Math.tanh(CrEff * ar);

      // --- 纵向力 ---
      const cdA = this.straightActive ? PHYS.cdAStraight : PHYS.cdA;
      const drag = 0.5 * PHYS.rho * cdA * v * v * (surf === 'grass' || surf === 'gravel' ? SURFACE[surf].drag : 1);
      const roll = PHYS.rollC * Fz * dir;

      // 动力：内燃机优先，电机动只在超出内燃机能力时补上
      const pICE = R.powerICE * (1 - 0.12 * Math.min(1, this.rpm / PHYS.rpmMax));
      const pMUKMax = this.ersPower(v);
      // 损伤折减：动力单元故障与碰撞损伤会降低可用动力
      const engLoss = Math.max(P.engine || 0, this.engineDamage || 0);
      const dmgMul = (1 - engLoss * 0.55) * (1 - (this.damage || 0) * 0.16);
      const power = (pICE + pMUKMax) * dmgMul;
      /* ---------- TC：牵引力控制 ----------
         真实 F1 有扭矩需求限制（Torque Request Limiting）。
         轮胎能传递的力有上限（附着极限），超出部分只会变成空转 —— 损失速度、加速磨损、导致失稳。
         TC 的正确做法是「轻收油门」，而不是凭空减少驱动力：
         驱动力始终按物理上限计算（不损失可用加速），只把油门开度压低一点，
         这样既不会甩尾，AI 的圈速也不受影响。 */
      const Fmax = mu * Fzr;                                  // 驱动轮可传递的极限力
      const Fdemand = inp.throttle * power / Math.max(v, 7);   // 油门全开时的驱动力需求
      let fxDrive = Math.min(Fdemand, Fmax * 1.08);            // 物理上能传递的驱动力
      const pUsed = fxDrive * Math.max(v, 7);
      const pERSuse = Math.max(0, pUsed - pICE * inp.throttle);
      // 空转倾向 = 需求超出极限的比例
      const tcSlip = Fmax > 1 ? Math.max(0, (Fdemand - Fmax) / Fmax) : 0;
      let thrEff = inp.throttle;
      if (this.tcEnabled !== false && tcSlip > 0.25) {
        // 轻微收油：最多收 30%，避免空转又不明显影响加速
        const cut = Math.max(0.70, 1 - (tcSlip - 0.25) * 0.35);
        thrEff = inp.throttle * cut;
        fxDrive = Math.min(thrEff * power / Math.max(v, 7), Fmax * 1.08);
        this.tcActive = cut < 0.94;   // 只有真正在削油门时才亮指示灯
      } else this.tcActive = false;

      // 刹车
      let fxBrake = -inp.brake * mu * Fz * PHYS.brakeMax;
      if (this.penaltyTimer > 0) fxBrake -= 6000;

      let Fx = fxDrive + fxBrake - drag * dir - roll * dir;

      // 摩擦椭圆
      const cap = mu * Fz;
      const used = Math.hypot(Fx, Fyf + Fyr);
      if (used > cap && used > 0) {
        const k = cap / used;
        Fx *= k; Fyf *= k; Fyr *= k;
      }

      // --- 力矩与积分 ---
      let Mz = PHYS.a * Fyf * Math.cos(delta) - PHYS.b * Fyr - this.yawRate * 4200;

      /* ---------- ESC：电子稳定程序 ----------
         真实 F1 有扭矩矢量（Torque Vectoring）与电子稳定控制，防止车尾甩出。
         这里在检测到横摆角速度超出「稳定域」时，施加反向阻尼力矩并削减纵向驱动力。 */
      const yawRef = (delta * v) / (PHYS.a + PHYS.b);       // 期望横摆角速度（自行车模型）
      const yawErr = Math.abs(this.yawRate) - Math.abs(yawRef);
      // 只有车尾明显甩出（超出稳定域 0.35 rad/s 以上）才介入
      if (this.escEnabled !== false && yawErr > 0.45 && v > 12) {
        const over = Math.min(1, (yawErr - 0.45) * 0.9);
        // 反向阻尼力矩
        Mz -= Math.sign(this.yawRate) * over * 4600;
        // 轻收驱动力（让车尾先稳住，但不影响正常圈速）
        Fx *= (1 - 0.15 * over);
        this.escActive = over > 0.15;
      } else this.escActive = false;

      this.yawRate += (Mz / PHYS.Iz) * dt;
      // 物理横摆角速度上限（自行车模型）
      const yawMax = (v * Math.tan(Math.min(0.62, steerLimit)) / (PHYS.a + PHYS.b)) + 0.35;
      this.yawRate = Math.max(-yawMax, Math.min(yawMax, this.yawRate));
      this.yawRate *= (1 - 0.5 * dt);

      const aLong = Fx / mTot + Math.max(-28, Math.min(28, this.vLat * this.yawRate));
      const aLat = (Fyf * Math.cos(delta) + Fyr) / mTot - this.vLong * this.yawRate;
      this.vLong += aLong * dt;
      this.vLat += aLat * dt;
      // --- 数值安全钳制 ---
      if (!isFinite(this.vLong) || !isFinite(this.vLat)) { this.vLong = 0; this.vLat = 0; this.yawRate = 0; }
      this.vLong = Math.max(-25, Math.min(112, this.vLong));
      this.vLat = Math.max(-32, Math.min(32, this.vLat));

      /* ---------- 出界救援 ----------
         压上草地/砂石后，如果继续猛打方向只会原地打转。这里做三件事：
         1) 强制松开油门（防止二次失控）；2) 横向速度快速衰减（泥地阻力）；3) 轻微回正助力。
         目的不是「禁止出界」，而是让出界可恢复，而不是一撞就彻底失控。 */
      if (surf === 'grass' || surf === 'gravel') {
        this.offTrack = true;
        this.vLong *= (1 - Math.min(0.4, dt * 0.6));          // 渐进减速而非急停
        this.vLat *= (1 - Math.min(0.9, dt * 4.5));           // 横向速度快速衰减（防止侧滑失控）
        this.yawRate *= (1 - Math.min(0.8, dt * 5.0));
        /* 出界时不要熄火：把驱动力砍到 35%，而不是直接归零。
           归零的话车会在草地里越滑越慢、彻底停住（台架实测每次出界都会陷车），
           保留一部分动力才能自己开回赛道。 */
        if (fxDrive > 0) Fx -= fxDrive * 0.65;
        // 轻微回正：把车头朝速度方向拉一点，避免原地打转
        if (Math.abs(this.vLong) > 8) {
          const targetYaw = Math.atan2(this.vLong * Math.sin(this.yaw) + this.vLat * Math.cos(this.yaw),
                                       this.vLong * Math.cos(this.yaw) - this.vLat * Math.sin(this.yaw));
          let dy = targetYaw - this.yaw;
          while (dy > Math.PI) dy -= 2 * Math.PI;
          while (dy < -Math.PI) dy += 2 * Math.PI;
          this.yaw += dy * Math.min(1, dt * 0.8);
        }
      } else {
        this.offTrack = false;
      }


      // 滑移功率（用于轮胎磨损/温度）
      const excess = Math.max(0, fxDrive - mu * Fzr) * v;
      this.slipPower = Math.min(90000, Math.abs(Fyr * this.vLat) + Math.abs(Fyf * Math.abs(this.vLat)) + excess * 0.45);

      this.dbg = { fxDrive, drag, Fx, mu, Fz, Fzr, power, pICE, pMUK: pMUKMax, thr: inp.throttle,
                   vLat: this.vLat, yawRate: this.yawRate, rpm: this.rpm, ers: this.ers.energy };
      this.yaw += this.yawRate * dt;
      this.x += (this.vLong * Math.cos(this.yaw) - this.vLat * Math.sin(this.yaw)) * dt;
      this.z += (this.vLong * Math.sin(this.yaw) + this.vLat * Math.cos(this.yaw)) * dt;
      this.distance += Math.abs(this.vLong) * dt;
      this.speed = Math.hypot(this.vLong, this.vLat);

      // --- 变速箱 ---
      this.updateGearbox(v);
      // --- 能量回收与输出 ---
      this.updateERS(dt, v, inp, fxBrake, pERSuse);
      // --- 轮胎 ---
      this.tyre.update(dt, this.slipPower, this.speed, surf, this.rain);
    }

    updateGearbox(v) {
      const sp = PHYS.gearSpeeds;
      const kmh = v * 3.6;
      let g = this.gear;
      if (this.rpm > PHYS.shiftUp && g < PHYS.gearSpeeds.length) g++;
      else if (this.rpm < PHYS.shiftDown && g > 1) g--;
      if (g !== this.gear) { this.gear = g; }
      const [v0, v1] = sp[this.gear - 1];
      const t = Math.max(0, Math.min(1, (kmh - v0) / (v1 - v0)));
      const target = PHYS.rpmIdle + t * (PHYS.rpmMax - PHYS.rpmIdle);
      this.rpm += (target - this.rpm) * 0.25;
    }

    /** MGU-K 可用电功率（按 2026 技术规则 C5.2.8 曲线） */
    ersPower(v) {
      const kmh = v * 3.6;
      const have = this.ers.energy > 0.05;
      if (!have) return 0;
      let p;
      if (this.overtakeActive) {
        p = kmh < R.overtakeZeroKmh ? Math.min(R.powerMUK, 7100 - 20 * kmh) : 0;
      } else {
        if (kmh < R.normalFullPowerKmh) p = R.powerMUK;
        else if (kmh < R.normalZeroKmh) p = Math.min(R.powerMUK, 6900 - 20 * kmh);
        else p = 0;
      }
      return Math.max(0, p);
    }

    updateERS(dt, v, inp, fxBrake, pERSuse) {
      const e = this.ers;
      // 回收：刹车 + 抬油
      const brakePower = Math.max(0, -fxBrake) * v;
      let harvest = 0;
      if (brakePower > 1000) harvest = brakePower * 0.50 * dt / 1e6;   // MJ
      else if (inp.throttle < 0.05 && v > 20) harvest = v * 14 * dt / 1e6;
      e.harvest = harvest / Math.max(dt, 1e-4);
      e.energy = Math.min(8.0, e.energy + harvest);
      // 输出：仅补足内燃机无法提供的部分
      const dep = (pERSuse || 0) * dt / 1e6;
      e.energy = Math.max(0, e.energy - dep);
      e.deploy = dep / Math.max(dt, 1e-4);
    }
  }

  /* ---------------- AI 车手 ---------------- */
  class AIDriver {
    constructor(car, track, skill) {
      this.car = car; this.track = track; this.skill = skill;
      this.targetOffset = 0;      // 相对赛车线的横向偏移
      this.offsetTarget = 0;
      this.aggression = 0.3 + skill * 0.7;
      this.mistakeTimer = 4 + Math.random() * 20;
      this.mistakeAmount = 0;
      this.pitLap = 0;
      this.pitDone = false;
      this.lineOffset = 0;
      /* AI 不使用 TC/ESC —— AI 靠精确的车手技术控制车辆，
         电子辅助是给人类的「容错」。这样 AI 的圈速与出界率反映真实驾驶水平。 */
      car.tcEnabled = false;
      car.escEnabled = false;
    }

    think(dt, cars, session) {
      const car = this.car, tr = this.track;
      const near = tr.nearest(car.x, car.z, car.hintIdx);
      if (near) car.hintIdx = near.i;
      const s = car.s;

      // 目标速度：向前扫描 ~190 m，取「制动可行速度」的最小值
      // 制动能力按当前车速的摩擦上限打折（保守），横向需求由速度剖面本身承担
      const muB = Math.max(0.5, car.tyre.grip('track', car.rain));
      const mCar = car.mass;
      const amax = muB * (PHYS.g + PHYS.kDown * car.speed * car.speed / mCar);
      const aBrake = 0.62 * amax;
      let vTarget = 1e9;
      for (let k = 0; k < 24; k++) {
        const d = k * 8;
        const v = tr.vref[tr.idxAt(s + d)];
        const vlim = Math.sqrt(Math.max(1, v * v + 2 * aBrake * d));
        if (vlim < vTarget) vTarget = vlim;
      }
      vTarget *= (0.945 + this.skill * 0.055);
      // 轮胎状态修正：抓地下降时按 √ 比例收敛目标速度（与摩擦极限同步，避免持续滑移）
      const muNow = Math.max(0.55, car.tyre.grip('track', car.rain));
      vTarget *= Math.min(1, Math.sqrt(muNow / 1.74) * 0.97);
      /* 车身损坏修正：下压力下降 + 抓地下降，AI 按比例降速。
         不降速的话受损车会持续推头出界 —— 真实车手受损后也会收着开。 */
      const dmgP = car.parts || {};
      const dmgDown = Math.min(0.7, (dmgP.floor || 0) * 0.45 + (dmgP.front || 0) * 0.14 + (dmgP.rear || 0) * 0.14);
      const dmgGrip = Math.min(0.6, (dmgP.susp || 0) * 0.35 + (dmgP.front || 0) * 0.20 + (dmgP.rear || 0) * 0.20);
      vTarget *= Math.max(0.62, 1 - dmgDown * 0.50 - dmgGrip * 0.25);
      // 过热保护：超出工作温度窗口时主动收油
      const overT = car.tyre.temp - car.tyre.def.temp;
      if (overT > 10) vTarget *= Math.max(0.86, 1 - (overT - 10) * 0.018);

      // 超车：寻找前方车辆
      let blocker = null, blockerDist = 1e9;
      for (const o of cars) {
        if (o === car) continue;
        let ds = o.s - car.s;
        if (ds < -tr.total / 2) ds += tr.total;
        if (ds > tr.total / 2) ds -= tr.total;
        if (ds > 0 && ds < 45 && ds < blockerDist) { blocker = o; blockerDist = ds; }
      }
      if (blocker) {
        const gap = Math.max(2, blockerDist - 6.5);
        vTarget = Math.min(vTarget, blocker.speed * (0.94 + 0.06 * Math.min(1, gap / 20)));
        // 尝试换线超车（偏移量受限，保证不越出赛道）
        this.offsetTarget = (blocker.lineOffset > 0 ? -1 : 1) * 2.2 * this.aggression;
      } else {
        this.offsetTarget *= 0.98;
      }
      this.lineOffset += (this.offsetTarget - this.lineOffset) * Math.min(1, dt * 1.5);

      // 失误
      this.mistakeTimer -= dt;
      if (this.mistakeTimer <= 0) {
        this.mistakeTimer = 8 + Math.random() * 35;
        if (Math.random() > 0.55 + this.skill * 0.4) this.mistakeAmount = (Math.random() - 0.5) * 0.5;
        else this.mistakeAmount = 0;
      }
      this.mistakeAmount *= (1 - dt * 0.8);

      // ---------- 转向：轮胎滑移补偿的纯跟踪控制器 ----------
      // 关键：单纯用 δ = L·κ（运动学自行车模型）会让 AI 在高速弯严重转向不足，
      // 因为真实转角还包含轮胎侧偏所需的额外转角 K_slip·κ。
      const i0 = near ? near.i : 0;
      const kappaLine = tr.kappa[i0];
      // 前视距离：随速度增长，但在急弯中受弯道半径限制（前视 > R 会过冲）
      let look = 7 + 0.42 * car.speed;
      if (kappaLine > 1.2e-4) look = Math.min(look, 0.55 / kappaLine);
      look = Math.max(6, Math.min(look, 40));
      const tp = tr.racingPoint(s + look, 2.0);   // 带 2 m 赛道余量，避免贴边冲出
      const j0 = (i0 + 1) % tr.n;
      const lAng = Math.atan2(tr.lz[j0] - tr.lz[i0], tr.lx[j0] - tr.lx[i0]);
      const lnx = -Math.sin(lAng), lnz = Math.cos(lAng);
      const off = this.lineOffset;                 // 超车换线偏移
      const tx = tp.x + lnx * off, tz = tp.z + lnz * off;

      // 以速度方向（而非车身轴线）为基准算横向误差，自动补偿侧滑角
      const dx = tx - car.x, dz = tz - car.z;
      let vdir = car.yaw;
      if (car.speed > 2.5) {
        vdir = Math.atan2(car.vLong * Math.sin(car.yaw) + car.vLat * Math.cos(car.yaw),
                          car.vLong * Math.cos(car.yaw) - car.vLat * Math.sin(car.yaw));
      }
      const cs = Math.cos(vdir), sn = Math.sin(vdir);
      const ePerp = -dx * sn + dz * cs;            // 目标点在速度坐标系中的横向偏差
      const Ld = Math.max(6, Math.hypot(dx, dz));
      const kappaCmd = (2 * ePerp) / (Ld * Ld);    // 纯跟踪给出的曲率指令

      // 横向偏差大时收油，避免大角度修正导致冲出赛道
      if (Math.abs(ePerp) > 3) vTarget *= Math.max(0.55, 1 - (Math.abs(ePerp) - 3) * 0.10);

      // 滑移补偿：δ ≈ κ · (轴距 + m·v²/(μ·Fz·Cf))
      const Fz = mCar * PHYS.g + PHYS.kDown * car.speed * car.speed;
      const mu = Math.max(0.55, car.tyre.grip('track', car.rain));
      const kSlip = (mCar * car.speed * car.speed) / (mu * Fz * PHYS.Cf);
      const Ksteer = (PHYS.a + PHYS.b) + kSlip;
      const lim = steerLimitAt(car.speed);
      let steer = (kappaCmd * Ksteer) / lim;
      // 横摆阻尼，避免高频摆动
      steer -= car.yawRate * 0.028;
      steer = Math.max(-1, Math.min(1, steer + this.mistakeAmount * 0.22));
      if (!isFinite(steer)) steer = 0;

      // 油门刹车
      const dv = vTarget - car.speed;
      let throttle = 0, brake = 0;
      if (dv > 0.3) throttle = Math.min(1, 0.30 + dv * 0.30);
      else if (dv < -0.8) brake = Math.min(1, (-dv) * 0.26);
      else throttle = 0.45;

      // 弯中收油：横向需求与纵向牵引共享同一摩擦预算（否则弯道转向不足、出界）
      const capN = muB * (mCar * PHYS.g + PHYS.kDown * car.speed * car.speed);
      const alatNeed = car.speed * car.speed * Math.abs(kappaCmd);
      const gripUse = Math.min(1, alatNeed / Math.max(capN / mCar, 1));
      throttle = Math.max(0, throttle * (1 - 0.88 * gripUse));

      // 主动空力 / 超车模式（AI 自动管理）
      // 直道模式：在激活区且未重刹时收起尾翼（降风阻）
      car.ers.eligible = tr.activation.has(i0);
      car.input.straight = car.ers.eligible && car.speed > 40 && brake < 0.25;
      // 超车模式：需检测到前方 1 秒车距内的车辆（2026 规则）
      let otReady = false;
      for (const o of cars) {
        if (o === car) continue;
        let ds = o.s - car.s;
        if (ds < -tr.total / 2) ds += tr.total;
        if (ds > tr.total / 2) ds -= tr.total;
        if (ds > 0 && ds < Math.max(25, car.speed * 1.0)) { otReady = true; break; }
      }
      car.input.overtake = car.ers.eligible && car.speed > 45 && otReady &&
                          Math.abs(ePerp) < 6 && Math.abs(kappaCmd) < 0.012;
      car.straightActive = car.input.straight;
      car.overtakeActive = car.input.overtake && car.ers.energy > 0.25;

      // 调试量（供无头台架 / 遥测使用）
      this.dbg = { ePerp, Ld, kappaCmd, Ksteer, lim, vTarget, vdir, i0, delta: steer * lim,
                   s, look, tx, tz, cx: car.x, cz: car.z };

      /* 悬挂 / 碰撞损伤造成的跑偏：AI 会主动反打补偿。
         引擎里的 bias 是叠加在方向盘输入上的，控制器不减掉它就会一直偏出赛道。 */
      const biasNow = (car.damageBias || 0) + (car.tyreBias || 0) * 0.35
                    + (dmgP.susp || 0) * 0.28 * (car.partBiasDir || 1);
      car.input.throttle = throttle;
      car.input.brake = brake;
      car.input.steer = Math.max(-1, Math.min(1, steer - biasNow));
      car.input.handbrake = false;
    }
  }

  /* ---------------- 玩家循线辅助（与 AI 控制器同源） ----------------
     玩家不主动打方向时，由这个控制器把车带回赛道。它和 AIDriver 的
     「纯跟踪 + 轮胎滑移补偿」是同一套数学，所以高速时的转向量足够压住线。
     单独放在引擎层，是为了让无头台架（sim_*.mjs）能直接复用同一套逻辑做回归，
     避免浏览器里的表现和台架不一致。 */
  const ASSIST_CFG = {
    margin: 2.0,        // 目标点距赛道边缘的余量（m）：越大越贴中心线，越不容易蹭边
    lookBase: 7,        // 前视距离基数
    lookSpeed: 0.42,    // 前视距离的速度系数
    damp: 0.028,        // 横摆阻尼
    brakeFactor: 0.62,  // 自动刹车的制动能力折减系数
    offLook: 26,        // 出界时的最小前视距离
    gripFactor: 0.50,        // 辅助循线时：弯道目标速度占可用横向附着力的比例（越小越保守）
    gripFactorManual: 0.80   // 玩家主动打方向时：只守物理极限，允许推速度
  };

  function lineAssist(car, track) {
    const tr = track;
    const spd = Math.abs(car.vLong);
    if (!tr || car.s === undefined || spd <= 1.2) return null;
    const sMod = ((car.s % tr.total) + tr.total) % tr.total;
    const kappaLine = tr.kappa[tr.idxAt(sMod)];
    // 前视距离：随速度增长；急弯中受弯道半径限制（前视 > R 会过冲切弯）
    let look = ASSIST_CFG.lookBase + ASSIST_CFG.lookSpeed * spd;
    if (kappaLine > 1.2e-4) look = Math.min(look, 0.55 / kappaLine);
    look = Math.max(6, Math.min(look, 40));
    if (car.offTrack) look = Math.max(look, ASSIST_CFG.offLook);   // 出界时拉长前视，别打死方向
    // 目标点：赛车线上前方 look 米处（margin 越大越贴近中心线）
    const tp = tr.racingPoint(sMod + look, ASSIST_CFG.margin);
    // 以速度方向（而非车身轴线）为基准算横向偏差，自动补偿侧滑角
    const dx = tp.x - car.x, dz = tp.z - car.z;
    let vdir = car.yaw;
    if (car.speed > 2.5) {
      vdir = Math.atan2(car.vLong * Math.sin(car.yaw) + car.vLat * Math.cos(car.yaw),
                        car.vLong * Math.cos(car.yaw) - car.vLat * Math.sin(car.yaw));
    }
    const cs = Math.cos(vdir), sn = Math.sin(vdir);
    const ePerp = -dx * sn + dz * cs;              // 目标点在速度坐标系中的横向偏差
    const Ld = Math.max(6, Math.hypot(dx, dz));
    const kappaCmd = (2 * ePerp) / (Ld * Ld);      // 纯跟踪给出的曲率指令
    // 滑移补偿：δ ≈ κ·(轴距 + m·v²/(μ·Fz·Cf))，50 m/s 时 K 可达轴距的 4 倍
    const mCar = car.mass;
    const Fz = mCar * PHYS.g + PHYS.kDown * car.speed * car.speed;
    const mu = Math.max(0.55, car.tyre ? car.tyre.grip('track', car.rain) : 1);
    const kSlip = (mCar * car.speed * car.speed) / (mu * Fz * PHYS.Cf);
    const Ksteer = (PHYS.a + PHYS.b) + kSlip;
    const lim = steerLimitAt(spd);
    let steer = (kappaCmd * Ksteer) / lim;
    steer -= car.yawRate * ASSIST_CFG.damp;        // 横摆阻尼，避免高频摆动
    steer = Math.max(-0.9, Math.min(0.9, steer));
    return { steer, kappaCmd, mu, look, ePerp, kSlip, lim, kappaRaw: kappaCmd,
             capA: mu * Fz / mCar, alatReq: Math.abs(kappaCmd) * car.speed * car.speed };
  }

  /** 制动可行速度：沿 vref 速度剖面向前扫描，取当前车速还能刹住的最高速度 */
  function brakeTargetSpeed(car, track, factor, gripFactorOverride, kappaDemand) {
    const tr = track;
    if (!tr || !tr.vref || car.s === undefined) return Infinity;
    const gf = gripFactorOverride == null ? ASSIST_CFG.gripFactor : gripFactorOverride;
    const muB = Math.max(0.5, car.tyre ? car.tyre.grip('track', car.rain) : 1);
    const mCar = car.mass;
    const amax = muB * (PHYS.g + PHYS.kDown * car.speed * car.speed / mCar);
    const aBrake = (factor == null ? ASSIST_CFG.brakeFactor : factor) * amax;
    const sBase = ((car.s % tr.total) + tr.total) % tr.total;
    let vTarget = 1e9;
    for (let k = 0; k < 24; k++) {
      const d = k * 8;
      const idx = tr.idxAt(sBase + d);
      const v = tr.vref[idx];
      let vlim = Math.sqrt(Math.max(1, v * v + 2 * aBrake * d));
      /* 弯道侧向附着上限：速度不能高到过弯时横向加速度超出轮胎能给的。
         与其事后削转向（削了就推头），不如提前把车速降下来 —— 这是循线辅助
         不冲出赛道的关键。 */
      if (vlim < vTarget) vTarget = vlim;
    }
    /* 按「当前转向需求」反推可行速度。
       纯跟踪算出的曲率需求 kappa 在车偏离赛道时会暴涨（e=11 m、Ld=17 m 时 R 只有 16.7 m），
       对应的需求横向加速度可达 39 m/s²，远超轮胎附着极限。硬打方向只会推头滑出赛道；
       正确做法是先减速，把需求压到轮胎给得出的范围内，车才听得进去方向。
       这里用需求曲率反推 v <= sqrt(可用横向加速度*余量 / kappa)，
       并限制单帧最多降 40%，避免与「减速->需求变化->再减速」形成死循环。 */
    if (kappaDemand) {
      const kap = Math.abs(kappaDemand);
      if (kap > 1e-4) {
        const capA = muB * (mCar * PHYS.g + PHYS.kDown * car.speed * car.speed) / mCar;
        const vDem = Math.sqrt(Math.max(1, capA * gf / kap));
        const vFloor = car.speed * 0.6;
        vTarget = Math.min(vTarget, Math.max(vDem, vFloor));
      }
    }
    return vTarget;
  }

  return { PHYS, SURFACE, PARTS, Track, Car, Tyre, AIDriver, steerLimitAt, lineAssist, brakeTargetSpeed, ASSIST_CFG };
})();
