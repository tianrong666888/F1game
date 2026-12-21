/* ==========================================================================
   F1 2026 · 赛事流程引擎
   练习 / 排位(Q1-Q3+超级排位) / 冲刺赛 / 正赛
   轮胎策略 · 进站 · 安全车 · 旗 · 积分 · 排位榜
   ========================================================================== */

const F1_SESSION = (() => {

  const R = F1.RULES;

  function fmtTime(t) {
    if (!isFinite(t) || t <= 0) return '--:--.---';
    const m = Math.floor(t / 60), s = t - m * 60;
    return m + ':' + (s < 10 ? '0' : '') + s.toFixed(3);
  }
  function fmtGap(t) {
    if (!isFinite(t)) return '--';
    if (t >= 60) return '+' + Math.floor(t / 60) + ':' + ((t % 60) < 10 ? '0' : '') + (t % 60).toFixed(3);
    return '+' + t.toFixed(3);
  }
  function fmtClock(sec) {
    const s = Math.max(0, Math.floor(sec));
    return Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + (s % 60);
  }

  class Session {
    constructor(opts) {
      this.mode = opts.mode;                  // practice | qualifying | sprint | race
      this.track = opts.track;
      this.cars = opts.cars;                  // 含玩家车
      this.player = opts.player;
      this.difficulty = opts.difficulty || 'pro';
      this.weather = opts.weather || Session.randomWeather(this.track.id);   // dry | light | heavy
      this.raceLaps = opts.raceLaps || 0;
      this.totalLaps = this.mode === 'race' || this.mode === 'sprint'
        ? Math.max(1, this.raceLaps) : 0;
      this.phase = 'grid';
      this.clock = 0;
      this.sessionClock = 0;
      this.messages = [];
      this.flag = null;            // null | 'yellow' | 'sc' | 'vsc' | 'red'
      this.flagSector = -1;
      this.scLaps = 0;
      this.redTimer = 0;            // 红旗剩余秒数（75 秒后重新发车）
      this.redUsed = false;         // 一场最多一次红旗
      this.redRestarted = false;    // 是否已重新发车过一次
      this.lights = 5;
      this.lightTimer = 0;
      this.started = false;
      this.finished = false;
      this.results = null;
      this.pitWindowOpen = true;
      this.nextEvent = 25 + Math.random() * 30;
      this.safetyCarRelease = 0;
      this.lappedAllowed = false;
      this.standings = [];
      this.eventLog = [];
      this.qPhase = 0;             // 0=Q1 1=Q2 2=Q3 3=超级排位 4=结束
      this.qTimes = [[], [], []];
      this.qEliminated = [];
      this.shootoutTime = 200;      // 超级排位时长（秒，足够从静止跑完一圈）
      this.rain = this.weather === 'dry' ? 0 : (this.weather === 'light' ? 0.35 : 0.75);
      // 干地正赛/冲刺赛：必须使用两种不同干胎配方（2026  Sporting R3.19）
      this.requireTwoCompounds = (this.mode === 'race' || this.mode === 'sprint') && this.rain < 0.2;
      this.startOrder = [];
      this.pitStopTime = 2.4;      // 秒（停站计时）
      this.tyreChoices = this.pickTyreChoices();
      this.aiPlan = new Map();
      // 轮胎归一化尺度：单圈公里数 + 赛道退化系数（决定磨损速度）
      const lapKm = Math.max(1.5, this.track.length / 1000);
      const deg = this.trackDeg();
      for (const c of this.cars) { c.tyre.lapKm = lapKm; c.tyre.degFactor = deg; }
      this.buildGrid();
      this.buildAIPlans();
      this.setupPlayerTyre();
    }

    /* ---------- 玩家起跑轮胎 ---------- */
    setupPlayerTyre() {
      const pl = this.cars.find(c => c.isPlayer);
      if (!pl) return;
      let start = 'soft';
      if (this.rain > 0.5) start = 'wet';
      else if (this.rain > 0.2) start = 'inter';
      else if (this.totalLaps > 0) {
        const strat = this.planStrategy(this.totalLaps);
        start = strat.stints[0];
        this.playerStrategy = strat;
      }
      pl.tyre.setCompound(start, 0);
      pl.tyre.lapKm = Math.max(1.5, this.track.length / 1000);
      pl.tyre.degFactor = this.trackDeg();
      pl.compoundsUsed.add(start);
    }

    /* ---------- 轮胎选择 ---------- */
    pickTyreChoices() {
      // 每站三种干胎配方（2026 倍耐力 C1-C5 选三）
      const sets = [
        ['hard', 'medium', 'soft'],
        ['hard', 'medium', 'soft'],
        ['hard', 'medium', 'soft']
      ];
      return sets[this.track.id.length % 3];
    }

    /* ---------- 天气：赛会总监随机分配（不可手动选择） ----------
       依据各站真实气候倾向加权抽样；返回 {v, name, prob, bias} */
    static randomWeather(trackId) {
      const bias = (F1.WEATHER_BIAS && F1.WEATHER_BIAS[trackId]) || { w: [0.65, 0.25, 0.10], label: '多变' };
      const r = Math.random();
      const [pDry, pLight, pHeavy] = bias.w;
      let v = 'dry';
      if (r >= pDry && r < pDry + pLight) v = 'light';
      else if (r >= pDry + pLight) v = 'heavy';
      return v;
    }

    static weatherName(v) {
      return v === 'dry' ? '干地' : (v === 'light' ? '小雨' : '大雨');
    }

    /* 赛前预报：显示天气概率分布（预报有误差，实际天气可能与预报不同） */
    static forecast(trackId) {
      const bias = (F1.WEATHER_BIAS && F1.WEATHER_BIAS[trackId]) || { w: [0.65, 0.25, 0.10], label: '多变' };
      const [pDry, pLight, pHeavy] = bias.w;
      // 预报带噪声：概率在实际倾向基础上扰动 ±12%
      const j = () => (Math.random() - 0.5) * 0.24;
      let d = Math.max(0.05, pDry + j()), l = Math.max(0.05, pLight + j()), h = Math.max(0.05, pHeavy + j());
      const sum = d + l + h;
      return {
        label: bias.label,
        dry: d / sum, light: l / sum, heavy: h / sum,
        dominant: d >= l && d >= h ? 'dry' : (l >= h ? 'light' : 'heavy')
      };
    }

    /* ---------- 发车格 ---------- */
    buildGrid() {
      // 依据此前排位结果（无则按车手实力排）
      const order = this.cars.slice().sort((a, b) => {
        if (a.isPlayer && this.playerGridPos) return -1;
        if (b.isPlayer && this.playerGridPos) return 1;
        return (b.driver.skill + (b.poleScore || 0)) - (a.driver.skill + (a.poleScore || 0));
      });
      this.startOrder = order;
      order.forEach((car, i) => {
        const slot = this.track.gridSlot(i);
        car.reset(slot.x, slot.z, slot.yaw);
        car.gridPos = i + 1;
        car.lap = 0;
        const near = this.track.nearest(slot.x, slot.z, 0);
        car.s = near ? near.s : 0;
        car.prevS = car.s;
        car.hintIdx = near ? near.i : 0;
        car.pitStops = 0;
        car.compoundsUsed = new Set();
        // 起跑油量：按比赛总长 + 一次进站余量（2026 规则上限 110kg）
        car.fuel = this.startFuel();
        car.fuelStart = car.fuel;
      });
      this.standings = order.slice();
    }

    /* 跑完 N 圈所需燃油 kg（含 12% 余量）。
       起跑油量 / 进站加油量 / AI 燃油判据必须同源，否则 AI 会误判「燃油不足」反复进站。 */
    fuelNeed(laps) {
      return Math.max(0, laps) * F1.RULES.fuelPerLapKg * 1.12;
    }

    /* 起跑油量 kg：够跑完全程，但不超过 FIA 燃油上限（110 kg，超长赛程必须进站加油） */
    startFuel() {
      const R = F1.RULES;
      if (this.totalLaps <= 0) return R.fuelMaxKg;
      return Math.min(R.fuelMaxKg, Math.max(20, this.fuelNeed(this.totalLaps)));
    }

    /* 每圈燃油消耗 kg：油量越少消耗越慢（FIA 燃油流量规则，接近见底时降耗） */
    fuelBurn(car) {
      const R = F1.RULES;
      const base = R.fuelPerLapKg;
      const low = car.fuel < 12 ? 0.72 : (car.fuel < 25 ? 0.88 : 1.0);
      return base * low;
    }

    /* ---------- 轮胎策略：按有效寿命分段 ---------- */
    /* 赛道退化系数（低退化赛道胎更耐用） */
    trackDeg() {
      const c = F1.CIRCUITS[this.track.id];
      return (c && c.deg) ? c.deg : 1.0;
    }
    /* 计入打滑与安全余量后的有效寿命（圈） */
    effLife(id) {
      const km = (F1.COMPOUNDS[id].km * this.trackDeg() * 0.92);
      return km / Math.max(1.5, this.track.length / 1000);
    }

    /* 返回 {stints:[配方...], lens:[每段圈数...]} */
    planStrategy(total) {
      const eff = id => this.effLife(id);
      let stints;
      if (total <= eff('soft')) stints = ['soft'];
      else if (total <= eff('medium')) stints = ['medium'];
      else if (total <= eff('hard')) stints = ['hard'];
      else if (total <= eff('hard') + eff('soft')) stints = ['hard', 'soft'];
      else if (total <= eff('hard') + eff('medium')) stints = ['hard', 'medium'];
      else stints = ['hard', 'medium', 'soft'];
      // 干地正赛/冲刺赛必须使用两种不同干胎配方 → 至少一次进站
      if (this.requireTwoCompounds && stints.length === 1) {
        const pairs = [['soft', 'medium'], ['medium', 'soft'], ['medium', 'hard'], ['hard', 'medium'], ['hard', 'soft'], ['soft', 'hard']];
        for (const [a, b] of pairs) {
          const l1 = Math.min(eff(a), Math.max(1, Math.round(total * 0.55)));
          const l2 = total - l1;
          if (l2 >= 1 && l1 <= eff(a) && l2 <= eff(b)) {
            return { stints: [a, b], lens: [l1, l2] };
          }
        }
      }
      // 从最后一段往前分配圈数：每段不超过其有效寿命
      const lens = new Array(stints.length).fill(0);
      let rem = total;
      for (let i = stints.length - 1; i >= 0; i--) {
        const take = (i === 0) ? rem : Math.min(eff(stints[i]), Math.max(1, rem - 1));
        lens[i] = Math.max(1, take);
        rem -= lens[i];
      }
      // 若有效寿命总和不足，追加一段（极端长距离）
      let guard = 0;
      while (rem > 0.5 && stints.length < 4 && guard++ < 4) {
        const c = stints[stints.length - 1];
        const take = Math.min(eff(c), rem);
        stints.push(c); lens.push(take); rem -= take;
      }
      return { stints, lens };
    }

    /* 湿地策略：全程同一种湿地胎；寿命不够则 inter → wet 两段 */
    planWetStrategy(total, wet) {
      const life = id => this.effLife(id);
      if (total <= life(wet)) return { stints: [wet], lens: [total] };
      const l1 = Math.max(1, Math.min(life('inter'), Math.round(total * 0.55)));
      return { stints: ['inter', wet], lens: [l1, Math.max(1, total - l1)] };
    }

    /* ---------- AI 进站计划（以轮胎寿命为核心依据） ---------- */
    buildAIPlans() {
      const total = this.totalLaps || 20;
      for (const car of this.cars) {
        if (car.isPlayer) continue;
        // 雨战：必须用湿地胎（inter / wet），干胎在湿地抓地骤降
        const wet = this.rain > 0.5 ? 'wet' : (this.rain > 0.2 ? 'inter' : null);
        const strat = wet ? this.planWetStrategy(total, wet) : this.planStrategy(total);
        const plan = {
          stints: strat.stints, lens: strat.lens,
          pitLaps: [], maxStops: Math.max(0, strat.stints.length - 1), stops: 0,
          reserve: 0.9, strategy: strat.stints.length === 1 ? 'no-stop' : (strat.stints.length === 2 ? 'one-stop' : 'two-stop')
        };
        let acc = 0;
        for (let i = 0; i < strat.lens.length - 1; i++) { acc += strat.lens[i]; plan.pitLaps.push(Math.max(1, Math.round(acc))); }
        this.aiPlan.set(car, plan);
        car.tyre.setCompound(plan.stints[0], 0);
        car.compoundsUsed.add(plan.stints[0]);
      }
    }

    /* ---------- 消息 ---------- */
    pushMsg(text, kind) {
      this.messages.push({ text, kind: kind || 'info', t: this.sessionClock, life: 6 });
      if (this.messages.length > 40) this.messages.shift();
      this.eventLog.unshift({ text, kind, t: this.sessionClock });
    }

    /* ---------- 主更新 ---------- */
    update(dt) {
      if (this.phase === 'over') return;
      this.sessionClock += dt;

      if (this.mode === 'qualifying') return this.updateQualifying(dt);
      if (this.mode === 'practice') return this.updatePractice(dt);

      // 排位灯
      if (this.phase === 'grid') {
        this.lightTimer += dt;
        if (this.lights < 5) {
          if (this.lightTimer > 1.0) { this.lightTimer = 0; this.lights++; }
        } else if (this.lightTimer > 1.5) {
          this.phase = 'racing';
          this.started = true;
          this.pushMsg('🏁 绿灯！比赛开始', 'green');
        }
        // 起步前车辆静止
        for (const c of this.cars) { c.input.throttle = 0; c.input.brake = 1; c.input.steer = 0; }
        // 抢跑检测：红灯未熄时给油 → 罚时 10 秒并重置起跑灯（2026 FIA  Sporting R25）
        if (this.lights >= 5 && !this.started) {
          for (const c of this.cars) {
            if (c.isPlayer && c.input.throttle > 0.25 && !c.jumpStartFlagged) {
              c.jumpStartFlagged = true;
              c.penalty += R.jumpStartPenalty;
              this.pushMsg(`🚫 ${c.driver.abbr} 抢跑！罚时 ${R.jumpStartPenalty} 秒`, 'danger');
              // 重置起跑灯：熄灯后重新亮起
              this.lights = 0; this.lightTimer = 0;
              this.pushMsg('起跑灯重置', 'warn');
            }
          }
        }
        this.updateStandings();
        return;
      }

      this.clock += dt;

      // 赛事总监事件
      this.updateRaceControl(dt);
      // 随机事故（爆胎 / 机械故障 / 空气动力损坏）
      this.updateIncidents(dt);

      // 车辆更新
      this.updateCars(dt);

      // 完赛判定
      this.checkFinish();
      this.updateStandings();
    }

    /* ---------- 练习赛 ---------- */
    updatePractice(dt) {
      this.clock += dt;
      // 同样走起跑灯流程
      if (this.phase === 'grid') {
        this.lightTimer += dt;
        if (this.lights < 5) {
          if (this.lightTimer > 1.0) { this.lightTimer = 0; this.lights++; }
        } else if (this.lightTimer > 1.5) {
          this.phase = 'racing'; this.started = true;
          this.pushMsg('绿灯！练习赛开始', 'green');
        }
        for (const c of this.cars) { c.input.throttle = 0; c.input.brake = 1; c.input.steer = 0; }
        this.updateStandings();
        return;
      }
      this.updateCars(dt);
      this.updateStandings();
    }

    /* 换段重置车位（保留已记录的圈速成绩） */
    resetToSlot(car, slot) {
      const keep = { bestLap: car.bestLap, bestLapStr: car.bestLapStr, lapTimes: car.lapTimes.slice() };
      car.reset(slot.x, slot.z, slot.yaw);
      car.bestLap = keep.bestLap; car.bestLapStr = keep.bestLapStr; car.lapTimes = keep.lapTimes;
      car.lapStart = this.sessionClock;      // 重新计时
    }

    /* ---------- 排位赛 ---------- */
    updateQualifying(dt) {
      this.clock += dt;
      const limits = [R.q1Min * 60, R.q2Min * 60, R.q3Min * 60];
      this.updateCars(dt);
      this.updateStandings();

      if (this.phase === 'grid') {
        this.lightTimer += dt;
        if (this.lights < 5) {
          if (this.lightTimer > 1.0) { this.lightTimer = 0; this.lights++; }
        } else if (this.lightTimer > 1.5) {
          this.phase = 'racing'; this.started = true; this.pushMsg('绿灯！排位赛开始', 'green');
        }
        for (const c of this.cars) { c.input.throttle = 0; c.input.brake = 1; c.input.steer = 0; }
        return;
      }
      if (this.phase === 'shootout') {
        if (this.clock > this.shootoutTime) this.endQualifying();
        return;
      }
      const limit = limits[this.qPhase];
      if (this.clock >= limit) this.advanceQualifying();
    }

    advanceQualifying() {
      const ranked = this.standings.filter(c => !c.retired && isFinite(c.bestLap))
        .sort((a, b) => a.bestLap - b.bestLap);
      this.qTimes[this.qPhase] = ranked.slice();
      if (this.qPhase === 0) {
        const elim = ranked.slice(-R.q1Elim);
        this.qEliminated.push(...elim);
        this.pushMsg(`Q1 结束：${elim.map(c => c.abbr || c.driver.abbr).join('、')} 淘汰`, 'warn');
        this.qPhase = 1; this.clock = 0;
        this.prepareNextPhase();
      } else if (this.qPhase === 1) {
        const elim = ranked.slice(-R.q2Elim);
        this.qEliminated.push(...elim);
        this.pushMsg(`Q2 结束：${elim.map(c => c.driver.abbr).join('、')} 淘汰`, 'warn');
        this.qPhase = 2; this.clock = 0;
        this.prepareNextPhase();
      } else if (this.qPhase === 2) {
        // 前三进入超级排位
        const top3 = ranked.slice(0, 3);
        this.shootoutCars = top3;
        this.qPhase = 3; this.phase = 'shootout'; this.clock = 0;
        for (const c of top3) {
          const slot = this.track.gridSlot(top3.indexOf(c));
          this.resetToSlot(c, slot);
          c.shootoutLap = 0; c.shootoutBest = Infinity;
          c.tyre.setCompound('soft', 0);
          // 飞驰圈：直接带速度出场（与 Q3 圈速可比，符合真实 F1 超级排位）
          c.vLong = 48; c.vLat = 0; c.yawRate = 0; c.speed = 48;
        }
        this.pushMsg('超级排位：杆位争夺战（Q3 前三名）', 'info');
      }
    }

    prepareNextPhase() {
      // 未出局的赛车回场，按排位顺序
      const alive = this.standings.filter(c => !this.qEliminated.includes(c));
      alive.sort((a, b) => (isFinite(a.bestLap) ? a.bestLap : 1e9) - (isFinite(b.bestLap) ? b.bestLap : 1e9));
      alive.forEach((c, i) => {
        const slot = this.track.gridSlot(i);
        this.resetToSlot(c, slot);
        c.tyre.setCompound('soft', 0);
      });
      this.standings = alive.concat(this.qEliminated);
    }

    endQualifying() {
      // 超级排位成绩
      const so = (this.shootoutCars || []).slice().sort((a, b) => a.shootoutBest - b.shootoutBest);
      this.shootoutOrder = so;
      // 正赛发车位：超级排位前三 -> Q3 其余 -> 未进 Q3 者按最好圈
      const q3 = this.qTimes[2].slice();
      const grid = [];
      so.forEach(c => grid.push(c));
      q3.forEach(c => { if (!grid.includes(c)) grid.push(c); });
      const rest = this.cars.filter(c => !grid.includes(c))
        .sort((a, b) => (isFinite(a.bestLap) ? a.bestLap : 1e9) - (isFinite(b.bestLap) ? b.bestLap : 1e9));
      grid.push(...rest);
      grid.forEach((c, i) => { c.gridPos = i + 1; c.qualifyingPos = i + 1; });
      this.grid = grid;
      this.phase = 'over';
      const timeOf = (c) => {
        const si = so.indexOf(c);
        return (si >= 0 && isFinite(c.shootoutBest)) ? c.shootoutBest : c.bestLap;
      };
      const poleT = timeOf(grid[0]);
      this.results = {
        type: 'qualifying',
        rows: grid.map((c, i) => {
          const si = so.indexOf(c);
          const t = timeOf(c);
          return {
            pos: i + 1, car: c, time: t, best: isFinite(t) ? fmtTime(t) : c.bestLapStr,
            gap: (i === 0 || !isFinite(t) || !isFinite(poleT)) ? 0 : t - poleT,
            shootout: si >= 0 ? si + 1 : null
          };
        })
      };
    }

    /* 维修区是否关闭（2026 FIA：仅红旗期间关闭维修区；
       黄旗 / 安全车 / VSC 下维修区仍开放，只是进站需减速通过） */
    pitBlocked() {
      if (!R.pitUnderFlagBlock) return false;
      return this.flag === 'red';
    }

    /* ---------- 赛事总监 ---------- */
    updateRaceControl(dt) {
      this.nextEvent -= dt;
      if (this.flag === 'sc') {
        this.scLaps -= dt;
        if (this.scLaps <= 0) {
          this.flag = null;
          this.pushMsg('安全车结束，绿灯恢复', 'green');
          this.phase = 'racing';
          for (const c of this.cars) c.pitAllowed = true;
        }
      } else if (this.flag === 'yellow') {
        this.flagTimer -= dt;
        if (this.flagTimer <= 0) {
          this.flag = null; this.flagSector = -1;
          this.pushMsg('黄旗解除', 'green');
        }
      } else if (this.flag === 'red') {
        // 红旗：比赛暂停，75 秒后重新发车（成绩作废）
        this.redTimer -= dt;
        if (this.redTimer <= 0) {
          if (this.redRestarted) {
            // 已经重新发车过一次 → 再次红旗则缩短赛程（再跑 3 圈后结束）
            this.pushMsg('🏁 再次红旗，本场比赛缩短赛程', 'danger');
            this.totalLaps = Math.min(this.totalLaps, Math.max(1, this.cars[0].lap + 3));
            this.finishRaceAsRedFlag();
          } else {
            this.redRestarted = true;
            this.flag = null;
            this.phase = 'racing';
            this.redTimer = 0;
            this.pushMsg('🚩 红旗解除，重新发车！', 'green');
            /* 真实 F1：在最后的安全点重启，圈数保留，但该赛段成绩作废。
               这里保留圈数与已完成圈速，只把「未完成的这一圈」重新开始。 */
            for (const c of this.cars) {
              c.input.throttle = 0; c.input.brake = 1;
              c.prevS = undefined;          // 打断圈数统计，避免误判过线
              c.lapStart = this.sessionClock;
            }
          }
        }
      } else if (this.nextEvent <= 0 && this.phase === 'racing') {
        const p = this.difficulty === 'rookie' ? 0.10 : this.difficulty === 'pro' ? 0.16 : 0.24;
        if (Math.random() < p * 0.65) {
          this.flag = 'yellow';
          this.flagSector = Math.floor(Math.random() * 3);
          this.flagTimer = 18 + Math.random() * 30;
          this.pushMsg(`⚠ 第 ${this.flagSector + 1} 赛段黄旗`, 'warn');
        } else if (Math.random() < p * 0.2) {
          this.flag = 'sc'; this.scLaps = 26; this.phase = 'safetycar';
          this.pushMsg('🚨 安全车出动！', 'danger');
        } else if (Math.random() < p * 0.04 && !this.redUsed) {
          // 红旗：极少数情况下触发（严重事故），一场最多一次
          this.flag = 'red';
          this.phase = 'redflag';
          this.redTimer = 75;
          this.redUsed = true;
          this.pushMsg('🚨🚨 红旗！比赛暂停，成绩作废', 'danger');
          for (const c of this.cars) { c.input.throttle = 0; c.input.brake = 1; }
        }
        this.nextEvent = 45 + Math.random() * 70;
      }
    }

    /* 红旗停赛：按当前圈数与名次结算成绩 */
    finishRaceAsRedFlag() {
      this.phase = 'over';
      for (const c of this.cars) {
        if (!c.finished) {
          c.finished = true;
          c.dnfReason = c.retired ? c.dnfReason : '红旗停赛';
        }
      }
      const pts = this.mode === 'sprint' ? R.sprintPoints : R.points;
      const rows = this.standings.map((c, i) => {
        const p = pts[i] || 0;
        c.points = (c.points || 0) + p;
        return {
          pos: i + 1, car: c, points: p,
          time: (c.lapTimes.length ? c.bestLapStr : '--:--.---'),
          gap: 0, status: c.retired ? 'DNF' : 'FIN', dnf: c.dnfReason
        };
      });
      this.results = { type: this.mode === 'sprint' ? 'sprint' : 'race', redFlag: true, rows };
      this.pushMsg('最终成绩按红旗前排名公布', 'danger');
    }

    /* ---------- 车辆推进 ---------- */
    updateCars(dt) {
      const tr = this.track;
      const sub = 2, h = dt / sub;
      for (let k = 0; k < sub; k++) {
        for (const car of this.cars) {
          if (car.retired) continue;
          // 已完赛：减速停靠，不再计圈
          if (car.finished) {
            car.input.throttle = 0; car.input.brake = 1; car.input.steer = 0;
            car.vLong = Math.max(-25, Math.min(112, car.vLong * 0.985));
            car.vLat *= 0.9; car.yawRate *= 0.9;
            continue;
          }
          // 定位
          const near = tr.nearest(car.x, car.z, car.hintIdx);
          if (near) {
            car.hintIdx = near.i;
            car.s = near.s; car.lat = near.lat; car.surface = near.surface;
            car.offTrack = !near.onTrack;
            car.trackHead = near.head;
            car.kappa = near.kappa;
            car.rain = this.rain;
          }
          // 圈数：只认「从终点线之前正向穿过终点线」这一种过线方式。
          // 用 s 的跳变判断会把赛会救援归位、进站切入、碰撞推离的瞬移误判成过线（产生假圈与假圈速）。
          // 额外物理闸门：除起步圈外，本圈必须确实跑完 >= 85% 的赛道里程才算数，
          // 否则终点线附近被撞一下造成的「越线—被推回—再越线」会多记一圈并产生假圈速。
          if (car.prevS !== undefined) {
            const gate = Math.min(150, tr.total * 0.05);
            if (car.prevS > tr.total - gate && car.s < gate) {
              if (car.lap === 0 || (car.lapDist || 0) >= tr.total * 0.85) {
                car.lap++; this.onLap(car);
                car.lapDist = 0;
              }
            }
          }
          car.prevS = car.s;
          // 本圈已行驶里程（用于上面的物理闸门）
          car.lapDist = (car.lapDist || 0) + car.speed * h;

          /* 卡车救援：车辆极低速且持续一段时间（碰撞纠缠 / 撞墙卡住）→ 自动归位。
             真实 F1 有赛会救援（marshal），这里做同样的事：车回到最近的赛道点，
             朝向赛道方向，给一个合理初速。 */
          if (car.speed < 4 && !car.finished && !car.retired && !car.pitting) {
            car._stuckT = (car._stuckT || 0) + h;
            if (car._stuckT > 4.0) {
              car._stuckT = 0;
              const idx = tr.idxAt(car.s);
              const j = (idx + 1) % tr.n;
              const yaw = Math.atan2(tr.cz[j] - tr.cz[idx], tr.cx[j] - tr.cx[idx]);
              car.x = tr.cx[idx]; car.z = tr.cz[idx]; car.yaw = yaw;
              car.vLong = Math.min(Math.max(car.vLong, 0), 22);
              car.vLat = 0; car.yawRate = 0;
              if (car.isPlayer) this.pushMsg('↩ 车辆卡住，赛会救援已将其归位', 'warn');
            }
          } else {
            car._stuckT = 0;
          }

          // 进站（按子步长计时，避免双倍计时）
          this.updatePit(car, h);

          // 物理（维修区除 'entry' 阶段外，均由进站脚本接管位置与速度）
          if (car.pitting && car.pitPhase !== 'entry') {
            car.input.throttle = 0; car.input.brake = 1; car.input.steer = 0;
            car.vLat *= 0.9; car.yawRate *= 0.9;
          } else {
            const wasSurface = car.surface;
            car.step(h, tr, this);
            if (wasSurface !== 'track' && car.surface === 'track' && car.offTrackTime === undefined) { }
            // 冲出赛道边界（护栏）→ 自动归位，避免飞出地图
            if (car.lat !== undefined && Math.abs(car.lat) > 48) {
              const idx = tr.idxAt(car.s);
              const j = (idx + 1) % tr.n;
              const yaw = Math.atan2(tr.cz[j] - tr.cz[idx], tr.cx[j] - tr.cx[idx]);
              car.x = tr.cx[idx]; car.z = tr.cz[idx]; car.yaw = yaw;
              car.vLong = Math.min(Math.max(car.vLong, 0), 22);
              car.vLat = 0; car.yawRate = 0;
              car.offTrackHits = (car.offTrackHits || 0) + 1;
              if (car.isPlayer) this.pushMsg('↩ 冲出赛道边界，已由赛事救援归位', 'warn');
            }
            // 陷车回收：低速滞留超过 5 秒（草地/沙地打滑无法脱困）→ 赛事救援拖回
            if (car.surface !== 'track' && car.speed < 7) {
              car.stuckTime = (car.stuckTime || 0) + h;
              if (car.stuckTime > 5) {
                car.stuckTime = 0;
                const idx = tr.idxAt(car.s);
                const j = (idx + 1) % tr.n;
                const yaw = Math.atan2(tr.cz[j] - tr.cz[idx], tr.cx[j] - tr.cx[idx]);
                car.x = tr.cx[idx]; car.z = tr.cz[idx]; car.yaw = yaw;
                car.vLong = 18; car.vLat = 0; car.yawRate = 0;
                if (car.isPlayer) this.pushMsg('↩ 车辆陷车，已由赛事救援拖回赛道', 'warn');
              }
            } else car.stuckTime = 0;
          }
          // 安全车限速
          if (this.flag === 'sc' && car.speed > 78) { car.vLong = 78; }
          if (this.flag === 'vsc' && car.speed > 100) { car.vLong = 100; }
          // 罚时
          if (car.penaltyTimer > 0) { car.penaltyTimer -= dt; if (car.penaltyTimer <= 0) { car.penalty = 0; } }
          // 轮胎告警（玩家）
          if (car.isPlayer && !car.pitting) {
            const st = car.tyre.status();
            if (st.urgent && !car._tyreWarned) {
              car._tyreWarned = true;
              this.pushMsg(`⚠ 轮胎${st.text}，建议尽快进站换胎`, 'danger');
            } else if (!st.urgent) car._tyreWarned = false;
          }
        }
        this.resolveCollisions();
      }
    }

    resolveCollisions() {
      const cars = this.cars;
      for (let i = 0; i < cars.length; i++) {
        for (let j = i + 1; j < cars.length; j++) {
          const a = cars[i], b = cars[j];
          if (a.retired || b.retired) continue;
          // 已完赛车停在场边，不参与碰撞（避免连锁推挤导致速度发散）
          if (a.finished || b.finished) continue;
          const dx = b.x - a.x, dz = b.z - a.z;
          const d2 = dx * dx + dz * dz;
          const minD = 3.4;
          if (d2 > minD * minD || d2 < 1e-6) continue;
          const d = Math.sqrt(d2);
          const nx = dx / d, nz = dz / d;
          // 未碰撞的车对清除解卡计数
          if (this._collideStreak) {
            const pk = a.id < b.id ? (a.id + '_' + b.id) : (b.id + '_' + a.id);
            if (this._collideStreak[pk]) this._collideStreak[pk] = 0;
          }
          const overlap = (minD - d) * 0.5;
          a.x -= nx * overlap; a.z -= nz * overlap;
          b.x += nx * overlap; b.z += nz * overlap;
          /* ---------- 碰撞：非弹性碰撞，不再把车"弹飞" ----------
             旧版会给两车一个沿连线的侧向分离速度（sepSpeed / kick），
             看起来就像撞一下被弹飞出去。真实 F1 碰撞是耗散动能：
             车头撞瘪、速度掉下来，而不是横向弹开。
             这里改为沿碰撞法线的非弹性冲量 + 纯位置分离。 */
          const ca = Math.cos(a.yaw), sa = Math.sin(a.yaw);
          const cb = Math.cos(b.yaw), sb = Math.sin(b.yaw);
          const avx = a.vLong * ca - a.vLat * sa;
          const avz = a.vLong * sa + a.vLat * ca;
          const bvx = b.vLong * cb - b.vLat * sb;
          const bvz = b.vLong * sb + b.vLat * cb;
          // 法向接近速度（vn < 0 表示正在撞上）
          const vn = (bvx - avx) * nx + (bvz - avz) * nz;
          const impact = Math.max(0, -vn);
          if (vn < 0) {
            const e = 0.04;                       // 恢复系数几乎为 0（车身是塑性变形）
            const j = -(1 + e) * vn * 0.5;        // 等质量：各承担一半
            // 只沿法线施加冲量，切向速度保留 —— 车会擦着滑开，而不是被弹飞
            const jax = -j * nx, jaz = -j * nz;
            const jbx =  j * nx, jbz =  j * nz;
            a.vLong += jax * ca + jaz * sa;
            a.vLat  += -jax * sa + jaz * ca;
            b.vLong += jbx * cb + jbz * sb;
            b.vLat  += -jbx * sb + jbz * cb;
            // 碰撞额外耗散：撞得越重掉速越多
            const loss = Math.min(0.55, impact * 0.012);
            a.vLong *= (1 - loss); b.vLong *= (1 - loss);
          }
          a.vLong = Math.max(-12, Math.min(112, a.vLong));
          b.vLong = Math.max(-12, Math.min(112, b.vLong));
          a.vLat = Math.max(-20, Math.min(20, a.vLat));
          b.vLat = Math.max(-20, Math.min(20, b.vLat));
          /* 解卡：仅做位置分离，不再给速度 kick。
             速度 kick 正是"撞一下就飞出去"的元凶；位置推开不会凭空产生动能。 */
          const pairKey = a.id < b.id ? (a.id + '_' + b.id) : (b.id + '_' + a.id);
          this._collideStreak = this._collideStreak || {};
          const streak = (this._collideStreak[pairKey] || 0) + 1;
          this._collideStreak[pairKey] = streak;
          if (streak > 90) {                       // 约 1.5 秒（60Hz × 1.5）
            const push = 1.9;
            a.x -= nx * push; a.z -= nz * push;
            b.x += nx * push; b.z += nz * push;
            a.vLong *= 0.94; b.vLong *= 0.94;
            this._collideStreak[pairKey] = 0;
            if (a.isPlayer || b.isPlayer) this.pushMsg('⚠ 车辆纠缠，已强制分开', 'warn');
          }
          a.collided = b.collided = 1;
          /* ---------- 伤害判定：任何有速度的接触都会造成损坏 ----------
             不再要求「接近正面 + 高速」才掉血：F1 里侧擦也会毁前翼/悬挂。
             撞击越重，部件损坏越多；损坏会真实影响操控，需要进站更换。 */
          const sev = Math.min(1, Math.max(0, (impact - 2.5) / 34));
          if (sev > 0.02) {
            const nowT = this.sessionClock;
            if (!a._lastDamage || nowT - a._lastDamage > 0.6) {
              // 谁在撞谁：沿法线的速度分量
              const aToward = avx * nx + avz * nz;
              const bToward = -(bvx * nx + bvz * nz);
              // 切向相对速度大于法向 → 侧面擦碰，伤底板与悬挂
              const tx = -nz, tz = nx;
              const vtan = Math.abs((bvx - avx) * tx + (bvz - avz) * tz);
              if (vtan > Math.abs(vn) * 0.8) {
                this.damagePart(a, 'floor', sev * 0.55);
                this.damagePart(b, 'floor', sev * 0.55);
                this.damagePart(a, 'susp', sev * 0.40);
                this.damagePart(b, 'susp', sev * 0.40);
              } else if (aToward >= bToward) {
                this.damagePart(a, 'front', sev * 0.90);
                this.damagePart(b, 'rear', sev * 0.70);
              } else {
                this.damagePart(b, 'front', sev * 0.90);
                this.damagePart(a, 'rear', sev * 0.70);
              }
              if (sev > 0.72) {
                this.damagePart(a, 'engine', sev * 0.30);
                this.damagePart(b, 'engine', sev * 0.30);
              }
              a._lastDamage = nowT; b._lastDamage = nowT;
              // 播报节流：同一对车 10 秒内只播报一次，避免刷屏
              const msgKey = pairKey + '_msg';
              if (!this._collideMsg || this.sessionClock - this._collideMsg[msgKey] > 10) {
                this._collideMsg = this._collideMsg || {};
                this._collideMsg[msgKey] = this.sessionClock;
                if (a.isPlayer || b.isPlayer) {
                  const other = a.isPlayer ? b : a;
                  const hurt = this.damagedParts(a.isPlayer ? a : b).map(k => F1_ENGINE.PARTS[k].name).join('/');
                  this.pushMsg(`⚔ 与 ${other.driver.abbr} 碰撞${hurt ? ' · ' + hurt + '受损' : ''}`, 'warn');
                } else {
                  this.broadcast(`${a.driver.abbr} 与 ${b.driver.abbr} 碰撞`, 'warn');
                }
              }
            }
          } else if (impact > 1.5 && (a.isPlayer || b.isPlayer)) {
            // 轻微擦碰做节流，避免消息刷屏
            const now = this.sessionClock;
            if (!this._lastScuffMsg || now - this._lastScuffMsg > 12) {
              this._lastScuffMsg = now;
              this.pushMsg('⚔ 轻微擦碰', 'info');
            }
          }
        }
      }
    }

    /* ---------- F1 转播式播报 ----------
       真实 F1 解说会报「SECTOR 2, VER 车辆失控」这样的信息。
       这里用赛段编号 + 车手 + 事件描述，让事故信息更醒目也更有代入感。 */
    broadcast(text, kind) {
      const sec = (this.flagSector >= 0 && this.flagSector < 3) ? (this.flagSector + 1) : (Math.floor(Math.random() * 3) + 1);
      this.pushMsg(`📡 第 ${sec} 赛段 · ${text}`, kind || 'warn');
    }

    /* ---------- 事故：部件损坏 ---------- */
    /** 损坏某个部件 —— 每个部件独立影响性能，可进站更换 */
    damagePart(car, key, amount) {
      if (!car || car.retired || !F1_ENGINE.PARTS[key]) return;
      car.parts = car.parts || { front: 0, rear: 0, floor: 0, susp: 0, engine: 0 };
      const before = car.parts[key] || 0;
      car.parts[key] = Math.min(1, before + amount);
      if (car.isPlayer && before < 0.6 && car.parts[key] >= 0.6) {
        this.pushMsg(`🔧 ${F1_ENGINE.PARTS[key].name}严重损坏，按 P 进站更换`, 'danger');
      }
      if (key === 'susp' && amount > 0.10) car.partBiasDir = Math.random() < 0.5 ? -1 : 1;
      // 整车损坏度 = 各部件按重要性加权
      const P = car.parts;
      car.damage = Math.min(1,
        (P.front || 0) * 0.20 + (P.rear || 0) * 0.18 + (P.floor || 0) * 0.24 +
        (P.susp || 0) * 0.20 + (P.engine || 0) * 0.18);
      // 兼容旧字段（渲染层 / 旧逻辑可能读取）
      if (key === 'engine') car.engineDamage = Math.max(car.engineDamage || 0, car.parts[key]);
      if (key === 'front' || key === 'rear') {
        car.wingDamage = Math.max(car.wingDamage || 0, (P.front || 0) * 0.5 + (P.rear || 0) * 0.5);
      }
      car.damageBias = (Math.random() - 0.5) * car.damage * 0.10;
    }

    /** 列出损坏超过阈值的部件 key */
    damagedParts(car, threshold) {
      const th = threshold == null ? 0.12 : threshold;
      const P = (car && car.parts) || {};
      return Object.keys(F1_ENGINE.PARTS).filter(k => (P[k] || 0) >= th);
    }

    /** 更换这些部件需要的额外停站时间（秒） */
    repairTime(keys) {
      if (!keys || !keys.length) return 0;
      return keys.reduce((sum, k) => sum + (F1_ENGINE.PARTS[k] ? F1_ENGINE.PARTS[k].time : 0), 0);
    }

    /** 进站时选择要更换的部件：玩家用面板勾选，AI 按损坏程度自动判断 */
    pickRepairs(car) {
      const hurt = this.damagedParts(car, car.isPlayer ? 0.12 : 0.32);
      if (car.isPlayer) {
        // 面板未勾选时默认更换所有受损部件
        return Array.isArray(car.pitRepairChoice) ? car.pitRepairChoice.filter(k => hurt.includes(k)) : hurt;
      }
      return hurt;
    }

    applyDamage(car, impact, other) {
      this.damagePart(car, 'floor', Math.min(0.6, impact * 0.006));
    }

    /* ---------- 事故：机械故障退赛 ---------- */
    retireCar(car, reason) {
      if (car.retired) return;
      car.retired = true;
      car.finished = true;
      car.dnfReason = reason;
      car.vLong = 0; car.vLat = 0; car.yawRate = 0;
      this.pushMsg(`🏁 ${car.driver.abbr} 退赛：${reason}`, 'danger');
      // 严重事故触发红旗（真实 F1 中严重事故常导致停赛）；玩家车事故不中断比赛
      if (!car.isPlayer && (car.damage || 0) > 0.9 && !this.redUsed) {
        this.flag = 'red';
        this.phase = 'redflag';
        this.redTimer = 90;
        this.pushMsg('🚨🚨 严重事故！红旗！比赛暂停，成绩作废', 'danger');
        for (const c of this.cars) { c.input.throttle = 0; c.input.brake = 1; }
      }
    }

    /* ---------- 事故：随机机械故障（按难度与比赛进程） ---------- */
    updateIncidents(dt) {
      this.incidentTimer = (this.incidentTimer || 0) - dt;
      if (this.incidentTimer > 0) return;
      // 每 60~150 秒检查一次
      this.incidentTimer = 60 + Math.random() * 90;
      if (this.phase !== 'racing') return;
      const pBase = this.difficulty === 'rookie' ? 0.06 : this.difficulty === 'pro' ? 0.11 : 0.16;
      if (Math.random() > pBase) return;
      // 选一台未完赛的车
      const alive = this.cars.filter(c => !c.retired && !c.finished);
      if (!alive.length) return;
      const car = alive[Math.floor(Math.random() * alive.length)];
      const roll = Math.random();
      if (roll < 0.42) {
        this.blowOut(car);                       // 爆胎
      } else if (roll < 0.78) {
        this.mechanicalFailure(car);            // 动力/变速箱故障
      } else {
        this.wingDamage(car);                   // 空气动力学部件损坏
      }
    }

    /* 爆胎：抓地骤降 + 偏向力矩，难以继续比赛 */
    blowOut(car) {
      car.tyreBlowout = true;
      car.tyre.wear = 1.35;
      car.tyreBias = (Math.random() < 0.5 ? -1 : 1) * 0.55;   // 车辆被拉向一侧
      this.broadcast(`${car.driver.abbr} 爆胎`, 'danger');
      if (car.isPlayer) this.pushMsg('车辆失控 —— 减速驶回维修区（R 键回到赛道）', 'warn');
      // 爆胎后必须进站换胎
      if (!car.pitting && !car.pitRequest && !car.pitPending) {
        if (car.isPlayer) {
          car.pitRequest = true;
          car.pitChoice = car.tyre.id;
          car.pitMandatory = true;   // 强制进站（爆胎）
        } else {
          car.pitPending = true;     // AI 立即标记待进站
        }
        car.pitFuelTarget = this.pitFuelTarget(car);
      }
    }

    /* 动力单元故障：动力大幅衰减，严重则退赛 */
    mechanicalFailure(car) {
      /* 动力单元故障不再直接退赛 —— 真实 F1 里动力单元问题通常是
         「降功率 + 进站更换」，而不是当场退赛。玩家/AI 都会被要求进站换件。 */
      const sev = 0.45 + Math.random() * 0.5;
      this.damagePart(car, 'engine', sev);
      car.engineDamage = sev;
      this.broadcast(`${car.driver.abbr} 动力单元故障（动力 -${Math.round(sev * 55)}%）`, 'danger');
      if (car.isPlayer) this.pushMsg('动力单元故障，请进站更换（P）', 'danger');
      if (!car.pitting && !car.pitRequest && !car.pitPending) {
        if (car.isPlayer) {
          car.pitRequest = true;
          car.pitChoice = car.tyre.id;
          car.pitMandatory = true;
          car.pitRepairChoice = ['engine'];
        } else {
          car.pitPending = true;
          car.pitReason = 'repair';
        }
        car.pitFuelTarget = this.pitFuelTarget(car);
      }
    }

    /* 空气动力学部件损坏：高速抓地与极速下降 */
    wingDamage(car) {
      const key = Math.random() < 0.5 ? 'front' : 'rear';
      this.damagePart(car, key, 0.3 + Math.random() * 0.45);
      this.broadcast(`${car.driver.abbr} ${F1_ENGINE.PARTS[key].name}损坏`, 'warn');
    }

    /* ---------- 进站 ---------- */
    updatePit(car, dt) {
      const tr = this.track;
      const plan = this.aiPlan.get(car);
      // 玩家请求进站（配方可由 HUD 选择）：进入 900 m 窗口后开始进站流程
      if (car.pitRequest && !car.pitting) {
        const toEntry = this.distToIdx(car.s, tr.pitEntryIdx);
        // 2026 规则：红旗/黄旗期间维修区关闭，禁止进站
        if (this.pitBlocked()) {
          if (!car.pitWaitMsg) {
            car.pitWaitMsg = true;
            this.pushMsg('⛔ 红旗期间维修区关闭，暂不能进站', 'danger');
          }
        } else if (toEntry > 0 && toEntry < 900) {
          car.pitting = true; car.pitRequest = false; car.pitWaitMsg = false;
          car.pitPhase = 'entry';
          // 爆胎强制进站：用 pitChoice（当前配方换新胎）；否则按 3 种配方上限与策略
          car.pitTarget = car.pitMandatory ? (car.pitChoice || car.tyre.id)
                                          : this.chooseCompound(car);
          car.pitMandatory = false;
          car.pitFuelTarget = this.pitFuelTarget(car);
          this.pushMsg(`进站中：${F1.COMPOUNDS[car.pitTarget].cn}`, 'info');
        } else if (!car.pitWaitMsg) {
          car.pitWaitMsg = true;
          this.pushMsg(toEntry > 0 ? `等待进站窗口（还有 ${Math.round(toEntry)} m）` : '已错过本圈进站窗口', 'warn');
        }
      }
      // AI 进站：按策略计划，或轮胎/燃油告急（真正进站要等到维修区窗口）
      if (plan && !car.pitting && !car.pitPending) {
        let due = false, reason = '';
        // 1) 策略圈数到了 → 按计划换胎（必须推进 plan.stops，否则会每圈重复进站）
        if (plan.stops < plan.pitLaps.length && car.lap >= plan.pitLaps[plan.stops]) { due = true; reason = 'strategy'; }
        // 2) 轮胎只剩不到 reserve 圈且还要跑 → 紧急进站
        const rem = car.tyre.remainingLaps();
        if (!due && rem < plan.reserve && (this.totalLaps - car.lap) > 1) { due = true; reason = 'tyre'; }
        // 3) 燃油不足以跑完剩余赛程 → 进站加油（胎还好就只加油不换胎）
        if (!due && this.totalLaps > 0) {
          const need = this.fuelNeed(this.totalLaps - car.lap) * 0.99;
          if (car.fuel < need && (plan.fuelStops || 0) < 2) { due = true; reason = 'fuel'; }
        }
        // 4) 关键部件严重损坏 → 进站更换（每场最多一次）
        if (!due && !plan.repairStops && this.damagedParts(car, 0.65).length) {
          due = true; reason = 'repair';
        }
        if (due) { car.pitPending = true; car.pitReason = reason; }
      }
      if (car.pitPending && !car.pitting) {
        const toEntry = this.distToIdx(car.s, tr.pitEntryIdx);
        // 燃油紧急时窗口放宽到 900 m（否则会等太久而断油）
        const win = (this.totalLaps > 0 && car.fuel < (this.totalLaps - car.lap) * this.fuelBurn(car) * 1.15) ? 900 : 520;
        if (toEntry > 0 && toEntry < win) {
          car.pitPending = false;
          car.pitting = true; car.pitPhase = 'entry';
          const reason = car.pitReason || 'tyre';
          const needLaps = Math.max(0, this.totalLaps - car.lap);
          if (reason === 'repair') {
            // 换件进站：保留当前配方，只记录一次换件停站，不消耗策略停站次数
            car.pitTarget = car.tyre.id;
            if (plan) plan.repairStops = 1;
          } else if (reason === 'fuel') {
            // 只加油不换胎：轮胎还能跑完，没必要浪费一次换胎
            car.pitTarget = car.tyre.id;
            if (plan) plan.fuelStops = (plan.fuelStops || 0) + 1;
          } else if (plan && plan.stops < plan.stints.length - 1) {
            // 策略到点或轮胎告急 → 换到计划的下一个配方
            car.pitTarget = plan.stints[plan.stops + 1];
            plan.stops++;
          } else {
            // 计划已用完 → 选一个能跑完剩余圈数的配方
            car.pitTarget = this.pickCompoundFor(car, needLaps);
          }
          // 兜底：确保新胎能跑完剩余圈数，否则改用更耐久的配方
          if (this.effLife(car.pitTarget) < needLaps) car.pitTarget = this.pickCompoundFor(car, needLaps);
          car.pitFuelTarget = this.pitFuelTarget(car);
        }
      }

      /* ---------- 进站脚本：entry → lane → stop → exit → merge ---------- */
      if (car.pitting) {
        const lane = tr.pitLane;
        if (car.pitPhase === 'entry') {
          // 正常驾驶至维修区引道入口，接近时按物理制动曲线收油
          const dEntry = this.distToIdx(car.s, tr.pitEntryIdx);   // 到白线的前向距离
          const dLane = dEntry - tr.pitLaneLead;                  // 到通道引道起点的距离
          if (dLane < 900) {
            const vEnd = 15;                                     // 进通道目标速度 m/s(54km/h)
            const aBrake = 7.5;                                  // 可用减速度 m/s²
            const vLim = Math.min(78, Math.sqrt(vEnd * vEnd + 2 * aBrake * Math.max(0, dLane)));
            if (car.speed > vLim) { car.input.throttle = 0; car.input.brake = Math.min(1, car.input.brake + 0.8); }
          }
          if (dLane <= 3) {
            // 切入维修区通道：弧长与当前位置对齐，不做位置瞬移
            car.pitPhase = 'lane';
            car.pitLaneS = tr.pitLaneSAtRel(-dEntry);
            car.pitLaneV = Math.min(Math.max(car.speed, 6), 18);
            const p0 = tr.pitLanePose(car.pitLaneS);
            car.x = p0.x; car.z = p0.z; car.yaw = p0.yaw;
            car.s = p0.s; car.lat = p0.lat;
            car.vLong = car.pitLaneV; car.vLat = 0; car.yawRate = 0;
          }
        } else if (car.pitPhase === 'lane') {
          // 沿通道减速滑向维修位（通道限速 80 km/h，按 v=√(2ar) 制动曲线收油）
          const remain = Math.max(0, tr.pitLaneStopS - car.pitLaneS);
          const vAllow = remain < 0.05 ? 0 : Math.sqrt(2 * 4.0 * remain);
          const want = Math.min(18, car.pitLaneV, vAllow);
          car.pitLaneV += (want - car.pitLaneV) * Math.min(1, dt * 5);
          car.pitLaneS = Math.min(tr.pitLaneStopS, car.pitLaneS + car.pitLaneV * dt);
          const p = tr.pitLanePose(car.pitLaneS);
          car.x = p.x; car.z = p.z; car.yaw = p.yaw;
          car.s = p.s; car.lat = p.lat;
          car.vLong = car.pitLaneV; car.vLat = 0; car.yawRate = 0;
          if (car.pitLaneS >= tr.pitLaneStopS - 0.02 && car.pitLaneV < 0.6) {
            car.pitPhase = 'stop';
            // 进站时确定要更换的部件（玩家面板勾选 / AI 自动判断）
            car.pitRepair = this.pickRepairs(car);
            const repairS = this.repairTime(car.pitRepair);
            // 停站时长 = 换胎基准 + 换件时间 + 加油时间（受 FIA 燃油流量限制）
            const refill = Math.max(0, (car.pitFuelTarget || 0) - car.fuel);
            car.pitStopTimer = this.pitStopTime + repairS + refill / R.fuelRefuelRate;
            car.pitRefuelKg = refill;
            car.pitRepairTime = repairS;
            car.vLong = 0;
          }
        } else if (car.pitPhase === 'stop') {
          car.vLong = 0; car.vLat = 0; car.yawRate = 0;
          car.pitStopTimer -= dt;
          // 加油：按流量限制逐步注入
          if (car.pitRefuelKg > 0) {
            const add = Math.min(car.pitRefuelKg, R.fuelRefuelRate * dt);
            car.fuel += add;
            car.pitRefuelKg -= add;
          }
          if (car.pitStopTimer <= 0) {
            // 换胎完成
            car.tyre.setCompound(car.pitTarget, 0);
            car.tyre.lapKm = tr.length / 1000;
            car.tyre.degFactor = this.trackDeg();
            car.compoundsUsed.add(car.pitTarget);
            car.pitStops++;
            car.fuelStart = car.fuel;
            car.pitPhase = 'exit';
            car.pitLaneV = 0;
            const fuelTxt = (car.pitFuelTarget > 0) ? `，加注 ${Math.round(car.pitFuelTarget)}kg 燃油` : '';
            // 更换部件（损坏度归零，性能恢复）
            if (car.pitRepair && car.pitRepair.length) {
              for (const key of car.pitRepair) {
                if (car.parts) car.parts[key] = 0;
              }
              if (car.parts && car.parts.engine === 0) car.engineDamage = 0;
              if (car.parts && car.parts.front === 0 && car.parts.rear === 0) car.wingDamage = 0;
              if (car.parts && car.parts.susp === 0) { car.damageBias = 0; car.partBiasDir = 1; }
              const P = car.parts || {};
              car.damage = Math.min(1,
                (P.front || 0) * 0.20 + (P.rear || 0) * 0.18 + (P.floor || 0) * 0.24 +
                (P.susp || 0) * 0.20 + (P.engine || 0) * 0.18);
              const names = car.pitRepair.map(k => F1_ENGINE.PARTS[k].name).join('/');
              this.pushMsg(`🔧 ${car.driver.abbr} 更换 ${names}（+${car.pitRepairTime.toFixed(1)}s）`, 'info');
            }
            car.pitRepair = null;
            this.pushMsg(`${car.driver.abbr} 完成进站（${F1.COMPOUNDS[car.pitTarget].cn}${fuelTxt}）`, 'info');
          }
        } else if (car.pitPhase === 'exit') {
          // 加速驶出通道
          car.pitLaneV = Math.min(23, car.pitLaneV + 4.5 * dt);
          car.pitLaneS = Math.min(tr.pitLaneLen, car.pitLaneS + car.pitLaneV * dt);
          const p = tr.pitLanePose(car.pitLaneS);
          car.x = p.x; car.z = p.z; car.yaw = p.yaw;
          car.s = p.s; car.lat = p.lat;
          car.vLong = car.pitLaneV; car.vLat = 0; car.yawRate = 0;
          if (car.pitLaneS >= tr.pitLaneLen - 0.02) {
            car.pitPhase = 'merge';
            car.pitMergeT = 0;
            car.pitMergeS = 0;
          }
        } else if (car.pitPhase === 'merge') {
          // 并线回赛道（横向平滑过渡，避免瞬移）
          car.pitMergeT += dt;
          car.pitLaneV = Math.min(24, car.pitLaneV + 3.5 * dt);
          car.pitMergeS += car.pitLaneV * dt;
          const k = Math.min(1, car.pitMergeT / 2.2);
          const ease = 1 - (k * k * (3 - 2 * k));       // smoothstep：1 → 0
          const lat = tr.pitLat * ease;
          const sAbs = tr.cum[tr.pitExitIdx] + car.pitMergeS;
          const sMod = ((sAbs % tr.total) + tr.total) % tr.total;
          const ii = tr.idxAt(sMod);
          const jj = (ii + 1) % tr.n;
          const yaw = Math.atan2(tr.cz[jj] - tr.cz[ii], tr.cx[jj] - tr.cx[ii]);
          const nx = -Math.sin(yaw), nz = Math.cos(yaw);
          car.x = tr.cx[ii] + nx * lat; car.z = tr.cz[ii] + nz * lat;
          car.yaw = yaw;
          car.s = sMod; car.lat = lat;
          car.vLong = car.pitLaneV; car.vLat = 0; car.yawRate = 0;
          if (k >= 1) {
            car.pitting = false; car.pitPhase = null; car.pitChoice = null;
            car.s = sMod; car.prevS = undefined;
          }
        }
        // 进站期间物理不跑，速度/档位需手动刷新（否则 HUD 停在进站前的数值）
        car.speed = Math.hypot(car.vLong, car.vLat);
        car.updateGearbox(Math.max(0, car.vLong));
      }
      // 规则：干地正赛必须使用两种不同干胎配方
      this.checkTwoCompoundRule(car);
    }

    /* 两胎规则校验：干地正赛/冲刺赛至少使用两种干胎配方，否则罚时 5 秒 */
    checkTwoCompoundRule(car) {
      if (this.mode !== 'race' && this.mode !== 'sprint') return;
      if (this.rain >= 0.2) return;
      if (car.compoundsUsed.size >= 2) return;
      if (car.twoCompoundFlagged) return;
      if (!car.finished) return;      // 仅对完赛车判定（退赛/DNF 不判罚）
      car.twoCompoundFlagged = true;
      car.penalty += R.twoCompoundPenalty;
      this.pushMsg(`${car.driver.abbr} 未使用两种轮胎配方，罚时 ${R.twoCompoundPenalty} 秒`, 'danger');
    }

    /* 为剩余 needLaps 圈挑一个能跑完的配方（并遵守每站 3 种配方上限） */
    pickCompoundFor(car, needLaps) {
      const maxTypes = R.maxCompoundTypes;
      const used = car.compoundsUsed || new Set();
      const order = needLaps > 12 ? ['hard', 'medium', 'soft']
        : (needLaps > 6 ? ['medium', 'hard', 'soft'] : ['soft', 'medium', 'hard']);
      const allowed = c => !(used.size >= maxTypes && !used.has(c));
      for (const c of order) if (allowed(c) && this.effLife(c) >= needLaps) return c;
      for (const c of order) if (allowed(c)) return c;
      return car.tyre.id;
    }

    chooseCompound(car) {
      // 2026 规则：每站最多使用 3 种轮胎配方（倍耐力 C1–C5 中选三）
      const maxTypes = R.maxCompoundTypes;
      let c = car.pitChoice;                                  // 玩家手动指定
      if (!c) {
        if (this.rain > 0.5) c = 'wet';
        else if (this.rain > 0.2) c = 'inter';
        else {
          const remaining = this.totalLaps - car.lap;
          if (remaining > 30) c = 'hard';
          else if (remaining > 16) c = 'medium';
          else c = 'soft';
        }
      }
      // 已用满 3 种 → 不能再换新配方，只能继续用同一种（实际会被罚，但游戏内不卡死）
      if (car.compoundsUsed.size >= maxTypes && !car.compoundsUsed.has(c)) {
        const arr = Array.from(car.compoundsUsed);
        return arr[arr.length - 1];
      }
      return c;
    }

    /* 进站目标油量 kg：按剩余圈数所需（不超过规则上限） */
    pitFuelTarget(car) {
      const remain = Math.max(1, this.totalLaps - car.lap);
      return Math.min(R.fuelMaxKg, Math.max(car.fuel, this.fuelNeed(remain)));
    }

    distToIdx(s, idx) {
      // 前向距离：从 s 沿行驶方向到索引 idx 还要走多少米（取值 [0, total)）
      const tr = this.track;
      let d = tr.cum[idx] - s;
      if (d < 0) d += tr.total;
      if (d >= tr.total) d -= tr.total;
      return d;
    }

    /* ---------- 计时圈 ---------- */
    onLap(car) {
      if (car.lap <= 0) return;
      const now = this.sessionClock;
      const lapTime = now - (car.lapStart || 0);
      car.lapStart = now;
      // 超级排位：单圈成绩直接决定杆位（第一圈即可记成绩）
      if (this.phase === 'shootout' && lapTime > 15 && lapTime < car.shootoutBest) {
        car.shootoutBest = lapTime;
        car.shootoutLap = car.lap;
        this.pushMsg(`⚡ ${car.driver.abbr} 超级排位 ${fmtTime(lapTime)}`, 'purple');
      }
      // 圈速有效性下限（按赛道标称圈速的 60% 过滤，避免假过线产生的假圈速被记为最快圈）
      const minLap = Math.max(30, (this.track.modelLap || 90) * 0.60);
      if (car.lap > 1 && lapTime > minLap) {
        car.lastLapTime = lapTime;
        car.lapTimes.push(lapTime);
        if (lapTime < car.bestLap) {
          car.bestLap = lapTime;
          car.bestLapStr = fmtTime(lapTime);
          if (this.mode === 'race' || this.mode === 'sprint') {
            this.pushMsg(`⚡ ${car.driver.abbr} 最快圈 ${fmtTime(lapTime)}`, 'purple');
          }
        }
      }
      // 轮胎圈数
      car.tyre.laps = car.lap;

      /* 燃油结算：过线时按本圈消耗扣油（2026 FIA：燃油流量随油量降低而减少） */
      if (this.mode === 'race' || this.mode === 'sprint') {
        const burn = this.fuelBurn(car);
        car.fuel = Math.max(0, car.fuel - burn);
        // 低油量告警（剩 3 圈用量）
        const lapsLeft = Math.max(0, car.fuel) / burn;
        if (lapsLeft < 3 && !car.fuelWarned) {
          car.fuelWarned = true;
          this.pushMsg(`⛽ ${car.driver.abbr} 燃油不足（剩 ${lapsLeft.toFixed(1)} 圈）`, 'warn');
        }
        if (lapsLeft > 6) car.fuelWarned = false;
        // 燃油耗尽 → 停车退赛
        if (car.fuel <= 0.05 && !car.retired) {
          car.retired = true;
          car.dnfReason = '燃油耗尽';
          car.finished = true;
          this.pushMsg(`🏁 ${car.driver.abbr} 因燃油耗尽退赛`, 'danger');
        }
      }
    }

    /* ---------- 完赛 ---------- */
    checkFinish() {
      if (this.mode !== 'race' && this.mode !== 'sprint') return;
      const leader = this.cars.filter(c => !c.retired).sort((a, b) => b.lap - a.lap || b.s - a.s)[0];
      if (leader && leader.lap >= this.totalLaps && !leader.finished) {
        leader.finished = true;
        leader.finishTime = this.clock;
        this.finishOrder = this.finishOrder || [];
        this.finishOrder.push(leader);
        // 停到赛道边，避免阻挡后续车流
        const idx = this.track.idxAt(leader.s);
        const j = (idx + 1) % this.track.n;
        const yaw = Math.atan2(this.track.cz[j] - this.track.cz[idx], this.track.cx[j] - this.track.cx[idx]);
        leader.x += -Math.sin(yaw) * 6.0;
        leader.z += Math.cos(yaw) * 6.0;
        leader.vLong = 0; leader.vLat = 0; leader.yawRate = 0;
        if (leader.isPlayer) this.pushMsg('🏁 你完成了比赛', 'green');
      }
      for (const c of this.cars) {
        if (c.finished || c.retired) continue;
        const winner = this.finishOrder && this.finishOrder[0];
        if (winner && (winner.lap - c.lap) > 1) {
          // 被套圈
          c.lapped = true;
        }
      }
      if (this.finishOrder && this.finishOrder.length >= this.cars.filter(c => !c.retired).length) {
        this.endRace();
      }
    }

    endRace() {
      this.phase = 'over';
      // 终检：两胎规则（最后完赛的车在赛末统一校验）
      for (const c of this.cars) this.checkTwoCompoundRule(c);
      const pts = this.mode === 'sprint' ? R.sprintPoints : R.points;
      const rows = this.cars.slice()
        .filter(c => !c.retired)
        .sort((a, b) => {
          if (a.finished !== b.finished) return a.finished ? -1 : 1;
          if (a.finished && b.finished) return a.finishTime - b.finishTime;
          return (b.lap - a.lap) || (b.s - a.s);
        });
      rows.forEach((c, i) => {
        c.classifiedPos = i + 1;
        c.points = i < pts.length ? pts[i] : 0;
      });
      this.results = {
        type: this.mode, rows: rows.map((c, i) => ({
          pos: i + 1, car: c, points: c.points || 0,
          time: c.finished ? c.finishTime : null,
          best: c.bestLapStr, status: c.retired ? 'DNF' : (c.finished ? 'FIN' : 'DNF')
        }))
      };
      this.pushMsg('🏁 比赛结束', 'green');
    }

    /* ---------- 排名 ---------- */
    updateStandings() {
      const cars = this.cars.filter(c => !c.retired);
      if (this.mode === 'qualifying') {
        cars.sort((a, b) => {
          const av = isFinite(a.bestLap) ? a.bestLap : 1e9;
          const bv = isFinite(b.bestLap) ? b.bestLap : 1e9;
          if (av !== bv) return av - bv;
          return b.lap - a.lap;
        });
      } else {
        cars.sort((a, b) => {
          if (a.finished !== b.finished) return a.finished ? -1 : 1;
          if (a.finished && b.finished) return a.finishTime - b.finishTime;
          return (b.lap - a.lap) || (b.s - a.s);
        });
      }
      this.standings = cars;
      cars.forEach((c, i) => { c.pos = i + 1; });
      // 差距
      for (let i = 0; i < cars.length; i++) {
        const c = cars[i];
        if (i === 0) { c.gapAhead = 0; c.gapBehind = cars.length > 1 ? this.gapBetween(cars[0], cars[1]) : 0; }
        else {
          c.gapAhead = this.gapBetween(cars[i - 1], c);
          c.gapBehind = i + 1 < cars.length ? this.gapBetween(c, cars[i + 1]) : 0;
        }
      }
    }

    gapBetween(a, b) {
      // a 在 b 前方（standings 已按 (圈数, s) 排序），d 即「a 领先 b 的距离（米）」
      const tr = this.track;
      let d = (a.lap - b.lap) * tr.length + (a.s - b.s);
      if (d < 0) d += tr.total;        // 兜底：a 刚过起跑线而 b 尚未到线
      return d / Math.max(20, b.speed);   // 换算为秒
    }
  }

  return { Session, fmtTime, fmtGap, fmtClock };
})();
