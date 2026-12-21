/* ==========================================================================
   F1 2026 · 界面与游戏流程
   车库 / 遥测 HUD / 小地图 / 赛果 / 积分榜 / 合成音效
   ========================================================================== */

const F1_UI = (() => {

  const { fmtTime, fmtGap, fmtClock } = F1_SESSION;
  const $ = (id) => document.getElementById(id);

  const state = {
    screen: 'garage',       // garage | race | results
    sel: { team: 'mclaren', driver: 0, track: 'shanghai', mode: 'race', laps: 'short', difficulty: 'pro', weather: 'dry' },
    session: null,
    player: null,
    cars: [],
    track: null,
    camMode: 0,
    paused: false,
    started: false,
    audio: null,
    assistOn: true,       // 稳定性辅助（TC / ESC / 自动刹车）总开关，默认开启
    bestLapOverall: null,
    champ: null,
    round: 1
  };

  /* ================= 音效（Web Audio 合成，无外部文件） ================= */
  /* 引擎声默认关闭：engineOn = false；HUD 可随时切换 */
  const Audio = {
    ctx: null, master: null, oscs: [], noiseGain: null, started: false,
    engineOn: false,
    init() {
      if (this.ctx) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.32;
      this.master.connect(this.ctx.destination);
      // 引擎：粗厚低沉 —— 亚谐波/基频为主，削弱高次谐波，避免细尖
      const mix = this.ctx.createGain(); mix.gain.value = 0.0;
      // 低通压低截止，保留胸腔感的低频、削掉刺耳高频
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 1050; lp.Q.value = 1.3;
      // 低频搁架：提升 160Hz 以下，增加"厚"和"沉"
      const bass = this.ctx.createBiquadFilter();
      bass.type = 'lowshelf'; bass.frequency.value = 160; bass.gain.value = 7;
      mix.connect(lp); lp.connect(bass); bass.connect(this.master);
      // 亚谐波(0.5x)为核心厚度，基频(1x)为主体，高次谐波只留少量质感
      [
        { h: 0.5, type: 'sawtooth', g: 0.42 },
        { h: 1.0, type: 'square',   g: 0.34 },
        { h: 1.5, type: 'triangle', g: 0.14 },
        { h: 2.0, type: 'sawtooth', g: 0.08 }
      ].forEach(spec => {
        const o = this.ctx.createOscillator();
        o.type = spec.type;
        const g = this.ctx.createGain();
        g.gain.value = spec.g;
        o.connect(g); g.connect(mix); o.start();
        this.oscs.push({ o, h: spec.h });
      });
      this.mix = mix;
      // 轮胎/风噪
      const buf = this.ctx.createBuffer(1, this.ctx.sampleRate * 2, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * 0.5;
      const src = this.ctx.createBufferSource();
      src.buffer = buf; src.loop = true;
      const nf = this.ctx.createBiquadFilter(); nf.type = 'bandpass'; nf.frequency.value = 620; nf.Q.value = 0.5;
      const ng = this.ctx.createGain(); ng.gain.value = 0;
      src.connect(nf); nf.connect(ng); ng.connect(this.master); src.start();
      this.noiseGain = ng; this.noiseFilt = nf;
      this.started = true;
    },
    resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); },
    /** 切换引擎声（轮胎噪声 + 引擎谐波） */
    toggleEngine() {
      this.engineOn = !this.engineOn;
      if (this.started && !this.engineOn) {
        const now = this.ctx.currentTime;
        this.mix.gain.setTargetAtTime(0, now, 0.05);
        this.noiseGain.gain.setTargetAtTime(0, now, 0.05);
      }
      return this.engineOn;
    },
    engine(rpm, throttle, speed) {
      if (!this.started) return;
      if (!this.engineOn) {
        // 引擎声关闭：静音输出（界面提示音仍保留）
        const t = this.ctx.currentTime;
        this.mix.gain.setTargetAtTime(0, t, 0.05);
        this.noiseGain.gain.setTargetAtTime(0, t, 0.05);
        return;
      }
      // 基频整体降一个八度左右（原 *3 → *1.5），配合 0.5x 亚谐波得到低沉咆哮
      const f = Math.max(22, (rpm / 60) * 1.5);
      const now = this.ctx.currentTime;
      this.oscs.forEach(e => e.o.frequency.setTargetAtTime(f * e.h, now, 0.03));
      this.mix.gain.setTargetAtTime(0.20 + throttle * 0.28, now, 0.06);
      this.noiseGain.gain.setTargetAtTime(Math.min(0.16, speed / 340), now, 0.1);
    },
    beep(freq = 880, dur = 0.12, type = 'square', vol = 0.12) {
      if (!this.started) return;
      const o = this.ctx.createOscillator(); const g = this.ctx.createGain();
      o.type = type; o.frequency.value = freq;
      g.gain.setValueAtTime(vol, this.ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, this.ctx.currentTime + dur);
      o.connect(g); g.connect(this.master); o.start(); o.stop(this.ctx.currentTime + dur);
    }
  };

  /* ================= 背景音乐（内联 base64，无外部请求） ================= */
  const Music = {
    on: true, el: null,
    init() {
      if (this.el) return;
      this.el = $('bgm');
      if (!this.el) return;
      this.el.volume = 0.42;
      this.el.loop = true;
    },
    start() {
      this.init();
      if (!this.el || !this.on) return;
      const pr = this.el.play();
      if (pr && pr.catch) pr.catch(() => {});   // 浏览器可能拦截自动播放，等用户交互
    },
    pause() { if (this.el) this.el.pause(); },
    toggle() {
      this.on = !this.on;
      this.init();
      if (this.on) this.start(); else this.pause();
      return this.on;
    }
  };

  /* ================= 车库界面 ================= */
  /* 可选赛道 = 同时具备官方元数据(CIRCUITS)与真实几何(TRACK_GEOM)的赛道
     几何缺失的赛道无法生成 Track 实例，故不进入选择列表 */
  function availableTracks() {
    const order = F1.TRACK_ORDER;
    return TRACK_GEOM.tracks
      .filter(t => F1.CIRCUITS[t.id])
      .slice()
      .sort((a, b) => {
        const ia = order.indexOf(a.id), ib = order.indexOf(b.id);
        return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
      });
  }

  function buildGarage() {
    const teamList = $('teamList');
    teamList.innerHTML = '';
    F1.TEAMS.forEach(t => {
      const row = document.createElement('button');
      row.className = 'team-row' + (t.id === state.sel.team ? ' on' : '');
      row.innerHTML = `<i style="background:${t.color}"></i>
        <span class="tn">${t.shortCn}<em>${t.nameEn}</em></span>
        <span class="te">${t.engineCn}</span>`;
      row.onclick = () => { state.sel.team = t.id; state.sel.driver = 0; buildGarage(); buildShowroom(); Audio.beep(660, .06); };
      teamList.appendChild(row);
    });

    const team = F1.TEAMS.find(t => t.id === state.sel.team);
    const dwrap = $('driverCards');
    dwrap.innerHTML = '';
    team.drivers.forEach((d, i) => {
      const card = document.createElement('button');
      card.className = 'driver-card' + (i === state.sel.driver ? ' on' : '');
      card.innerHTML = `<div class="dnum" style="background:${team.color};color:${i === state.sel.driver ? '#10131a' : '#fff'}">${d.num}</div>
        <div class="dinfo"><b>${d.name}</b><em>${d.nameEn} · ${d.nat}</em></div>`;
      card.onclick = () => { state.sel.driver = i; buildGarage(); buildShowroom(); Audio.beep(660, .06); };
      dwrap.appendChild(card);
    });
    $('showroomMeta').innerHTML = `<b style="color:${team.color}">${team.shortCn}</b> · ${team.nameEn}<br>
      动力单元：${team.engineCn} · 车手：${team.drivers[state.sel.driver].name}（${team.drivers[state.sel.driver].num} 号）`;

    // 顶部中央
    const p2 = F1.TEAMS.find(t => t.id === state.sel.team);
    $('showNum').textContent = p2.drivers[state.sel.driver].num;
    $('showNum').style.color = p2.color;

    // 赛道
    const tgrid = $('trackGrid');
    if (!tgrid.dataset.built) {
      tgrid.innerHTML = '';
      F1.TRACK_ORDER.forEach(id => {
        const c = F1.CIRCUITS[id];
        const geo = TRACK_GEOM.tracks.find(t => t.id === id);
        if (!c || !geo) return;      // 无真实几何的赛道不提供（避免开赛崩溃）
        const btn = document.createElement('button');
        btn.className = 'track-card';
        btn.dataset.id = id;
        btn.innerHTML = `<canvas width="150" height="104" data-tid="${id}"></canvas>
          <b>${c.flag} ${c.name}</b>
          <em>${(c.length / 1000).toFixed(3)} km · ${c.laps} 圈 · ${c.country}</em>`;
        btn.onclick = () => {
          state.sel.track = id;
          [...tgrid.children].forEach(c => c.classList.remove('on'));
          btn.classList.add('on');
          updateLapsInfo();
          updateForecast();
          Audio.beep(720, .06);
        };
        tgrid.appendChild(btn);
      });
      tgrid.dataset.built = '1';
      // 画小地图
      tgrid.querySelectorAll('canvas[data-tid]').forEach(cv => {
        drawTrackOutline(cv, TRACK_GEOM.tracks.find(t => t.id === cv.dataset.tid), '#8e9ab1', 2);
      });
    }
    [...tgrid.children].forEach(c => c.classList.toggle('on', c.dataset.id === state.sel.track));
  }

  function drawTrackOutline(cv, geo, color, width) {
    if (!geo) return;
    const g = cv.getContext('2d');
    const W = cv.width, H = cv.height, pad = 10;
    const xs = geo.c.map(p => p[0]), ys = geo.c.map(p => p[1]);
    const minx = Math.min(...xs), maxx = Math.max(...xs);
    const miny = Math.min(...ys), maxy = Math.max(...ys);
    const s = Math.min((W - 2 * pad) / (maxx - minx), (H - 2 * pad) / (maxy - miny));
    const ox = (W - (maxx - minx) * s) / 2, oy = (H - (maxy - miny) * s) / 2;
    g.clearRect(0, 0, W, H);
    g.beginPath();
    geo.c.forEach((p, i) => {
      const x = ox + (p[0] - minx) * s, y = H - oy - (p[1] - miny) * s;
      i === 0 ? g.moveTo(x, y) : g.lineTo(x, y);
    });
    g.closePath();
    g.strokeStyle = color; g.lineWidth = width; g.lineJoin = 'round'; g.stroke();
  }

  /* ================= 车队生成 ================= */
  function buildField() {
    const cars = [];
    const playerTeam = F1.TEAMS.find(t => t.id === state.sel.team);
    const playerDriver = playerTeam.drivers[state.sel.driver];
    let id = 0;
    // 玩家
    const player = new F1_ENGINE.Car({ team: playerTeam, driver: playerDriver, isPlayer: true, id: id++ });
    cars.push(player);
    state.player = player;
    // AI
    F1.TEAMS.forEach(t => {
      t.drivers.forEach(d => {
        if (t.id === playerTeam.id && d.num === playerDriver.num) return;
        cars.push(new F1_ENGINE.Car({ team: t, driver: d, isPlayer: false, id: id++ }));
      });
    });
    state.cars = cars;
    return cars;
  }

  /* ================= 赛前天气预报 ================= */
  function updateForecast() {
    const el = $('weatherForecast');
    if (!el) return;
    const fc = F1_SESSION.Session.forecast(state.sel.track);
    const pc = v => Math.round(v * 100);
    el.innerHTML = `<b style="color:var(--text)">${fc.label}</b>　干 ${pc(fc.dry)}% · 小雨 ${pc(fc.light)}% · 大雨 ${pc(fc.heavy)}%<br>`
      + `<span style="color:var(--muted);font-size:10.5px">实况由赛会总监随机决定，开赛时揭晓</span>`;
  }

  /* ================= 开始比赛 ================= */
  function startSession() {
    let geo = TRACK_GEOM.tracks.find(t => t.id === state.sel.track);
    if (!geo) {                                   // 兜底：几何缺失时回落到第一条可用赛道
      const avail = availableTracks();
      geo = avail[0];
      state.sel.track = geo.id;
    }
    const track = new F1_ENGINE.Track(geo);
    state.track = track;

    const cars = buildField();
    // AI 车手
    const diffSkill = { rookie: 0.93, pro: 0.975, ace: 0.992 }[state.sel.difficulty];
    cars.forEach(c => {
      const skill = Math.min(0.999, c.driver.skill * diffSkill + (Math.random() - 0.5) * 0.006);
      c.ai = new F1_ENGINE.AIDriver(c, track, c.isPlayer ? 0.975 : skill);
    });

    // 赛程圈数
    let laps = 0;
    const mode = state.sel.mode;
    if (mode === 'race' || mode === 'sprint') {
      if (state.sel.laps === 'sprint') laps = 10;
      else if (state.sel.laps === 'short') laps = Math.max(6, Math.round(geo.laps * 0.28));
      else if (state.sel.laps === 'mid') laps = Math.max(10, Math.round(geo.laps * 0.55));
      else laps = geo.laps;
    }

    const session = new F1_SESSION.Session({
      mode, track, cars, player: state.player,
      difficulty: state.sel.difficulty, raceLaps: laps   // 天气由赛会总监随机分配
    });
    // 排位：玩家从 P20 起步练习；正赛：按实力排位（无历史排位时）
    state.session = session;

    // 场景
    F1_SCENE.buildTrack(track);
    F1_SCENE.buildCars(cars);
    F1_SCENE.setCameraMode(0);

    $('garage').classList.add('hidden');
    $('results').classList.add('hidden');
    $('hud').classList.remove('hidden');
    state.screen = 'race';
    state.paused = false;
    $('pause').classList.add('hidden');
    Audio.init(); Audio.resume();
    state.started = true;
    // 开始按钮失焦，避免空格/回车再次触发「开始比赛」（会重开一局）
    const sb = $('startBtn'); if (sb && sb.blur) sb.blur();
    // 让画布获得焦点，键盘输入直接作用于游戏
    const cv = $('gl'); if (cv && cv.focus) { try { cv.focus({ preventScroll: true }); } catch (e) { cv.focus(); } }
    // 开赛时揭晓实际天气
    const wn = F1_SESSION.Session.weatherName(session.weather);
    const wIcon = session.weather === 'dry' ? '☀' : (session.weather === 'light' ? '🌦' : '🌧');
    session.pushMsg(`${wIcon} 比赛实测天气：${wn}`, session.weather === 'dry' ? 'info' : 'warn');
  }

  /* ================= 输入 ================= */
  /* 所有按钮点击后立即失焦：否则空格键会再次触发被聚焦的按钮 */
  function blurButtons() {
    document.querySelectorAll('button').forEach(b => { if (b.blur) b.blur(); });
  }
  document.addEventListener('click', blurButtons, true);
  /* 操控方案：
     · 鼠标 —— 左右移动控制转向（绝对位置映射：鼠标离屏幕中心越远转向越大，回中即直行，不会累积失控）
     · 空格 —— 油门（按住加速）
     · 鼠标左键 —— 刹车
     · 键盘：↑ 加速 / ↓ 刹车 / ←→ 转向（W/S/A/D 等效）；按任意方向键或 WASD 即接管，
       再按鼠标左键可切回鼠标方案
     · Shift —— 直道模式（主动空力）    E —— 超车模式    P —— 进站    R —— 回到赛道 */
  const keys = {};
  const mouse = {
    steer: 0,          // 当前鼠标转向量 -1..1
    lastX: 0,          // 上次鼠标 X
    active: false,     // 鼠标是否正在控制
    leftDown: false,   // 左键是否按下（刹车）
    useMouse: true,    // 是否使用鼠标转向（键盘操作后自动切换为 false）
    kbdSteer: 0,       // 键盘转向量（接管后生效）
    posNorm: 0         // 鼠标相对屏幕中心的归一化位置 -1..1
  };

  /* 鼠标转向映射参数：
     · 死区 —— 中心 ±8% 内不转向，避免抖动
     · 满舵区 —— 离中心 55% 即满舵
     这样鼠标位置直接对应转向量，不会像增量式那样累积失控。 */
  const MOUSE_DEAD = 0.08;
  const MOUSE_FULL = 0.55;

  function bindInput() {
    window.addEventListener('keydown', e => {
      const k = e.key.toLowerCase();
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
      if (keys[k]) return;
      keys[k] = true;
      // 使用键盘驾驶（含 ↑↓←→ / WASD）即切换为键盘操控方案，避免鼠标残留位置继续转向
      if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
        mouse.useMouse = false; mouse.active = false;
      }
      if (state.screen !== 'race') {
        if (k === 'escape') { if (state.screen === 'results') toGarage(); }
        return;
      }
      if (k === 'escape') togglePause();
      if (k === 'p' && state.player) {
        openPitPanel();
      }
      if (k === 'r' && state.player) {
        resetToTrack();
      }
      if (k === 'tab') { $('tower').classList.toggle('wide'); e.preventDefault(); }
      if (k === 'h' || k === '?') { toggleHelp(); }
    });
    window.addEventListener('keyup', e => { keys[e.key.toLowerCase()] = false; });
    window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; mouse.leftDown = false; });

    /* ---- 鼠标操控 ---- */
    const canvas = $('gl');
    window.addEventListener('mousemove', e => {
      mouse.lastX = e.clientX;
      if (state.screen !== 'race') return;
      if (!mouse.useMouse) return;
      mouse.active = true;
      // 绝对位置映射：鼠标相对视口中心的偏移 → 转向量
      const cx = (window.innerWidth || 1280) / 2;
      const half = Math.max(120, (window.innerWidth || 1280) * 0.5);
      let n = (e.clientX - cx) / half;                 // -1..1
      if (n < -1) n = -1; else if (n > 1) n = 1;
      mouse.posNorm = n;
      // 死区 → 线性映射
      const mag = Math.abs(n);
      let s = 0;
      if (mag > MOUSE_DEAD) {
        const t = Math.min(1, (mag - MOUSE_DEAD) / (MOUSE_FULL - MOUSE_DEAD));
        s = Math.sign(n) * t;
      }
      mouse.steer = s;
    });
    window.addEventListener('mousedown', e => {
      if (state.screen !== 'race') return;
      if (e.button === 0) { mouse.leftDown = true; mouse.useMouse = true; }
      if (e.button === 2) { e.preventDefault(); mouse.rightDown = true; }
    });
    window.addEventListener('mouseup', e => {
      if (e.button === 0) mouse.leftDown = false;
      if (e.button === 2) mouse.rightDown = false;
    });
    window.addEventListener('contextmenu', e => e.preventDefault());
    // 鼠标离开窗口时回正，避免卡在转向角
    document.addEventListener('mouseleave', () => { mouse.leftDown = false; });
  }

  function resetToTrack() {
    const p = state.player, tr = state.track;
    if (!p || !tr) return;
    const i = tr.idxAt(p.s);
    const j = (i + 1) % tr.n;
    const yaw = Math.atan2(tr.cz[j] - tr.cz[i], tr.cx[j] - tr.cx[i]);
    p.x = tr.cx[i]; p.z = tr.cz[i]; p.yaw = yaw;
    p.vLong = Math.min(p.vLong, 20); p.vLat = 0; p.yawRate = 0;
    state.session.pushMsg('↩ 已回到赛道', 'info');
  }

  function readInput(dt) {
    const p = state.player;
    if (!p) return;
    const tr = state.track;
    const up = keys['w'] || keys['arrowup'] || keys[' '];   // 空格 = 油门
    const down = keys['s'] || keys['arrowdown'];
    const left = keys['a'] || keys['arrowleft'];
    const right = keys['d'] || keys['arrowright'];

    /* 转向来源：鼠标优先（默认），键盘可随时接管 */
    let steer = 0;
    if (mouse.useMouse) {
      // 绝对位置映射：鼠标离屏幕中心越远，转向越大（回中即直行）
      steer = mouse.steer;
    } else {
      steer = (right ? 1 : 0) - (left ? 1 : 0);
    }

    /* 速度自适应转向增益：高速时收窄转向幅度，避免打滑冲出赛道。
       低速 1.0 → 200 km/h 时约 0.45（与真实赛车的转向随速度变钝一致）。
       键盘满舵同样经过增益，但下限略高，保证高速仍有足够转向力。 */
    const spdFactor = Math.max(0.45, Math.min(1, 1 - (Math.abs(p.vLong) - 14) / 110));
    if (!mouse.useMouse && (left || right)) steer *= Math.max(0.65, spdFactor);
    else steer *= spdFactor;

    /* 循线辅助：玩家未主动转向时，把车带回赛道。
       真实 F1 游戏的「辅助线」就是这个作用 —— 不替你开车，但不会让你一冲出去。
       玩家一旦有转向输入，辅助立刻让位。

       实现与 AI 控制器同源（纯跟踪 pure pursuit + 轮胎滑移补偿）：
         · 纯跟踪：由「目标点横向偏差 → 曲率指令 κ_cmd」算出该打多少方向
         · 滑移补偿：δ ≈ κ·(轴距 + m·v²/(μ·Fz·Cf))
           这一步是高速能不能压住线的关键 —— 50 m/s 时 K ≈ 13.5 m（轴距的 4 倍），
           少了它，转向量差 3~4 倍，车必然转向不足冲出赛道。
         · 参考帧用「速度方向」而非车头方向，天然补偿侧滑角。
       早期版本这里只用了「航向误差 ×1.5」，高速时就是转向不足的元凶。 */
    const manualSteer = Math.abs(steer) > 0.05;
    let kappaCmd = 0, kappaRaw = 0, assistOn = false, muP = 1, capA = 0;
    if (!manualSteer && tr) {
      const A = F1_ENGINE.lineAssist(p, tr);
      if (A) {
        steer = A.steer;
        kappaCmd = A.kappaCmd;
        kappaRaw = A.kappaRaw || A.kappaCmd;
        muP = A.mu;
        capA = A.capA;
        assistOn = true;
        p._dbgAssist = { kappaCmd: +A.kappaCmd.toFixed(5), assist: +A.steer.toFixed(3),
          look: +A.look.toFixed(1), ePerp: +A.ePerp.toFixed(2), muP: +A.mu.toFixed(2),
          capA: +A.capA.toFixed(1), alatReq: +A.alatReq.toFixed(1), yawRate: +p.yawRate.toFixed(3) };
      }
    }

    // 油门：空格 / W / ↑；刹车：S / ↓ / 鼠标左键
    let thr = up ? 1 : 0;
    let brk = (down || mouse.leftDown) ? 1 : 0;

    /* ---------- 弯中收油（摩擦预算共享） ----------
       纵向牵引与横向抓地共用同一份附着力。弯道里全力给油会吃掉侧向抓地，
       表现为「转向不足 / 推头 / 打滑」—— 这正是玩家直觉上「老是打滑」的来源。
       这里按横向需求占总附着力的比例收油，与 AI 控制器的做法一致。 */
    if (assistOn && kappaCmd && capA > 0) {
      const gripUse = Math.min(1, (Math.abs(kappaCmd) * p.speed * p.speed) / capA);
      thr = Math.max(0, thr * (1 - 0.88 * gripUse));
    }

    /* ---------- 自动刹车辅助（Automatic Braking） ----------
       循线辅助只管方向盘，不会刹车 —— 但 230 km/h 冲进发卡弯时，
       再大的转向角也压不住线，必须先减速才过得去。这里复用 AI 控制器的
       「制动可行速度」算法：沿 vref 速度剖面向前扫描 24 段（每段 8 m），
       取当前车速还能刹住的最高速度；超速就自动收油并补刹车。
       这是 F1 游戏里标准的「自动刹车」辅助档，默认开启（HUD 右上角可关）。 */
    let autoBrake = 0;
    if (state.assistOn !== false && tr && !p.offTrack && p.speed > 8) {
      /* 玩家主动打方向时，自动刹车只守「物理极限」（gripFactor 更高），
         让玩家可以按自己的节奏推速度；不主动打方向（辅助循线）时用保守值，
         保证车能稳稳贴着线跑完。 */
      const gfAuto = manualSteer ? F1_ENGINE.ASSIST_CFG.gripFactorManual : F1_ENGINE.ASSIST_CFG.gripFactor;
      const vTarget = F1_ENGINE.brakeTargetSpeed(p, tr, undefined, gfAuto, kappaRaw);
      const over = p.speed - vTarget;
      // 滞回：开启阈值高于关闭阈值，避免在阈值附近反复开关、油门来回抖
      if (over > 0.6) p._abOn = true;
      else if (over < -0.4) p._abOn = false;
      if (p._abOn) {
        autoBrake = Math.min(1, Math.max(0, over) / 7 + 0.12);
        // 平滑收油（不用硬切 0，否则油门会在 0 / 满 之间来回跳）
        thr = Math.max(0, thr * Math.max(0, 1 - autoBrake * 3.5));
      }
    } else p._abOn = false;
    p.autoBrake = autoBrake;
    if (autoBrake > brk) brk = autoBrake;

    // 平滑转向（鼠标输入要滤波去抖；循线辅助本身是控制器输出，滤波太重会带来滞后）
    const steerRate = assistOn ? 30 : (mouse.useMouse ? 18 : 12);
    p.input.steer += (steer - p.input.steer) * Math.min(1, dt * steerRate);
    p.input.throttle = thr;
    p.input.brake = brk;
    p.rawThrottle = thr;      // 原始油门（供抢跑检测使用，不被赛会逻辑覆盖）
    // 直道模式（主动空力）：按键切换，刹车自动回位
    if (keys['shift'] && !p._shiftLatch) { p._shiftLatch = true; p.straightLatched = !p.straightLatched; Audio.beep(760, .05); }
    if (!keys['shift']) p._shiftLatch = false;
    if (brk > 0.1) p.straightLatched = false;
    p.input.straight = p.straightLatched;
    // 超车模式
    if (keys['e'] && !p._eLatch) {
      p._eLatch = true;
      if (p.ers.eligible) { p.overtakeActive = true; Audio.beep(980, .08); }
      else { Audio.beep(220, .1, 'square', .08); }
    }
    if (!keys['e']) p._eLatch = false;
  }

  /* ================= 进站：轮胎选择 ================= */
  const pit = { open: false, sel: null, timer: 0, repair: new Set() };

  function openPitPanel() {
    const p = state.player, s = state.session;
    if (!p || !s) return;
    if (p.pitting) { s.pushMsg('已经在进站过程中', 'warn'); return; }
    pit.open = true;
    pit.sel = pit.sel || null;
    pit.repair = new Set(s.damagedParts ? s.damagedParts(p, 0.12) : []);
    pit.timer = 12;
    buildPitChips();
    $('pitPanel').classList.remove('hidden');
    Audio.beep(760, .07);
  }

  function closePitPanel() {
    pit.open = false;
    pit.timer = 0;
    $('pitPanel').classList.add('hidden');
  }

  function buildPitChips() {
    const s = state.session, p = state.player, tr = state.track;
    const wrap = $('pitChips');
    if (!wrap) return;
    wrap.innerHTML = '';
    const remain = Math.max(0, s.totalLaps - p.lap);
    const rain = s.rain;
    const lapKm = Math.max(1.5, tr ? tr.length / 1000 : 5.45);
    const deg = (F1.CIRCUITS[tr ? tr.id : ''] && F1.CIRCUITS[tr.id].deg) ? F1.CIRCUITS[tr.id].deg : 1.0;
    const used = p.compoundsUsed ? p.compoundsUsed.size : 0;
    const maxTypes = F1.RULES.maxCompoundTypes;
    ['soft', 'medium', 'hard', 'inter', 'wet'].forEach(id => {
      const c = F1.COMPOUNDS[id];
      const lifeLaps = (c.km * deg) / lapKm;   // 该配方在本赛道的可跑圈数
      // 湿地条件下干胎不可用
      const off = (rain > 0.2 && id !== 'wet' && id !== 'inter');
      // 每站最多 3 种配方：已用满且未用过该配方则禁用
      const overLimit = !off && used >= maxTypes && !(p.compoundsUsed && p.compoundsUsed.has(id));
      const usable = remain <= 0 ? '—'
        : (lifeLaps >= remain ? '可跑完全程' : `仅够 ${lifeLaps.toFixed(1)} 圈`);
      const b = document.createElement('button');
      b.className = 'pchip' + (pit.sel === id ? ' on' : '') + (off || overLimit ? ' off' : '');
      const note = overLimit ? `<div class="cl" style="color:#ff8c42">已达 ${maxTypes} 种上限</div>`
        : (used > 0 && p.compoundsUsed && p.compoundsUsed.has(id) ? '<div class="cl" style="color:#43d17f">已使用过</div>' : '');
      b.innerHTML = `<div class="cd" style="background:${c.band}"></div>
        <div class="cn">${c.cn}</div><div class="cc">${c.code}</div>
        <div class="cl">寿命 ${lifeLaps.toFixed(1)} 圈</div>
        <div class="cl">${usable}</div>${note}`;
      b.onclick = () => {
        if (off || overLimit) { Audio.beep(220, .1, 'square', .08); return; }
        pit.sel = id; buildPitChips(); Audio.beep(660, .05);
      };
      wrap.appendChild(b);
    });

    // 车身部件更换：勾选后才会在进站时更换，停站时间按部件累加
    const pw = $('pitRepairs');
    if (pw) {
      pw.innerHTML = '';
      const hurt = s.damagedParts ? s.damagedParts(p, 0.12) : [];
      if (!hurt.length) {
        pw.innerHTML = '<div class="prhint">车身部件完好，无需更换</div>';
      } else {
        hurt.forEach(k => {
          const info = F1_ENGINE.PARTS[k];
          const on = pit.repair.has(k);
          const b = document.createElement('button');
          b.className = 'prepair' + (on ? ' on' : '');
          b.innerHTML = `<span class="pi">${info.icon}</span><span class="pn">${info.name}</span>`
            + `<span class="pd">损坏 ${Math.round((p.parts[k] || 0) * 100)}%</span>`
            + `<span class="pt">+${info.time.toFixed(1)}s</span>`;
          b.onclick = () => {
            if (on) pit.repair.delete(k); else pit.repair.add(k);
            buildPitChips(); Audio.beep(660, .05);
          };
          pw.appendChild(b);
        });
      }
    }

    // 面板底部：配方用量与两胎规则状态
    const foot = $('pitFoot');
    if (foot) {
      const need2 = s.requireTwoCompounds;
      const ok2 = !need2 || (p.compoundsUsed && p.compoundsUsed.size >= 2) || (p.compoundsUsed && p.compoundsUsed.has(pit.sel));
      // 燃油预估：与赛会实际加油量、停站时长口径一致
      const need = remain * F1.RULES.fuelPerLapKg * 1.05;
      const target = Math.min(F1.RULES.fuelMaxKg, Math.max(p.fuel || 0, need));
      const addFuel = Math.max(0, target - (p.fuel || 0));
      const repTime = s.repairTime ? s.repairTime(Array.from(pit.repair)) : 0;
      const stopTime = (s.pitStopTime || 2.4) + repTime + addFuel / F1.RULES.fuelRefuelRate;
      foot.innerHTML = `已用配方 <b>${used}/${maxTypes}</b> 种　·　`
        + (need2
          ? (ok2 ? '<b style="color:#43d17f">满足两胎规则</b>' : '<b style="color:#ff8c42">干地正赛须用两种不同配方，否则罚时 5 秒</b>')
          : '<span style="color:var(--dim)">湿地赛不适用两胎规则</span>')
        + `<br>⛽ 油量 <b>${Math.round(p.fuel || 0)} kg</b>　·　`
        + `本次加油约 <b>${Math.round(addFuel)} kg</b>　·　`
        + `换件 <b>+${repTime.toFixed(1)} s</b>　·　`
        + `预计停站 <b>${stopTime.toFixed(1)} s</b>`;
    }
  }

  function confirmPit() {
    const p = state.player, s = state.session;
    if (!p || !s) return;
    p.pitChoice = pit.sel;
    p.pitRepairChoice = Array.from(pit.repair);
    p.pitRequest = true;
    p.pitWaitMsg = false;
    const nm = pit.sel ? F1.COMPOUNDS[pit.sel].cn : '推荐配方';
    closePitPanel();
    s.pushMsg(`已请求进站（${nm}）`, 'info');
    Audio.beep(900, .08);
  }

  function updatePitPanel(dt) {
    if (!pit.open) return;
    pit.timer -= dt;
    $('pitCountdown').textContent = Math.max(0, Math.ceil(pit.timer)) + 's';
    const s = state.session, tr = state.track, p = state.player;
    if (s && tr && p) {
      const d = s.distToIdx(p.s, tr.pitEntryIdx);
      $('pitInfo').textContent = (d > tr.total - 150)
        ? '本圈已错过进站口，下次机会在下一圈'
        : '距离进站口 ' + Math.round(d) + ' m';
    }
    if (pit.timer <= 0) {
      // 超时自动确认（用推荐配方）
      pit.sel = pit.sel || null;
      confirmPit();
    }
  }

  /* ================= 遥测 HUD ================= */
  function updateHUD(dt) {
    const s = state.session, p = state.player, tr = state.track;
    if (!s || !p) return;

    // 位置 / 圈数 / 时钟
    $('hudPos').textContent = 'P' + p.pos;
    const totalLaps = s.totalLaps || s.standings[0]?.lap || 0;
    $('hudLap').textContent = s.mode === 'qualifying'
      ? `Q${s.qPhase + 1} · ${fmtClock(s.phase === 'shootout' ? Math.max(0, (s.shootoutTime || 200) - s.clock) : (([18, 15, 13][s.qPhase] || 18) * 60 - s.clock))}`
      : (s.totalLaps ? `第 ${Math.min(p.lap + 1, s.totalLaps)}/${s.totalLaps} 圈` : `第 ${p.lap} 圈`);
    $('hudClock').textContent = s.mode === 'qualifying'
      ? fmtClock(s.phase === 'shootout' ? Math.max(0, (s.shootoutTime || 200) - s.clock) : (([18, 15, 13][s.qPhase] || 18) * 60 - s.clock))
      : fmtClock(s.clock);
    $('hudSession').textContent = s.mode === 'qualifying' ? '排位赛' : s.mode === 'practice' ? '练习赛' : s.mode === 'sprint' ? '冲刺赛' : '正赛';

    // 操控模式提示 + 提示条淡出（开赛后 12 秒自动隐藏，可用 H 键重看）
    const cm = $('ctrlMode');
    if (cm) cm.textContent = mouse.useMouse ? '鼠标' : '键盘';
    const showHelp = !$('help').classList.contains('hidden');
    const cb = $('ctrlBar');
    if (cb) cb.classList.toggle('fade', !showHelp && s.clock > 12);

    // 旗
    const flagEl = $('hudFlag');
    flagEl.className = 'flag' + (s.flag ? ' ' + s.flag : '');
    flagEl.textContent = s.flag === 'sc' ? '安全车' : s.flag === 'yellow' ? `黄旗 S${s.flagSector + 1}` : s.flag === 'vsc' ? 'VSC' : '';

    // 发车灯
    const lb = $('lights');
    if (s.phase === 'grid' && s.mode !== 'practice') {
      lb.classList.remove('hidden');
      [...lb.children].forEach((el, i) => el.classList.toggle('on', i < s.lights));
    } else {
      lb.classList.add('hidden');
    }

    // 遥测
    const kmh = Math.abs(p.vLong) * 3.6;
    $('tSpeed').textContent = Math.round(kmh);
    $('tGear').textContent = p.vLong < -0.5 ? 'R' : (p.speed < 0.6 && s.phase === 'grid' ? 'N' : p.gear);
    $('tRpm').style.width = Math.min(100, (p.rpm / F1_ENGINE.PHYS.rpmMax) * 100) + '%';
    $('tRpm').style.background = p.rpm > 14200 ? '#ff4d4f' : 'linear-gradient(90deg,#4dd8ff,#e10600)';
    $('tThr').style.height = (p.input.throttle * 100) + '%';
    $('tBrk').style.height = (p.input.brake * 100) + '%';
    // ERS
    const ePct = Math.max(0, Math.min(100, (p.ers.energy / 8) * 100));
    $('tErs').style.width = ePct + '%';
    $('tErsWindow').style.left = '25%';
    $('tErsWindow').style.width = '50%';
    $('tErsNum').textContent = p.ers.energy.toFixed(2) + ' MJ';
    $('tErsMode').textContent = p.overtakeActive ? '超车模式' : (p.straightActive ? '直道模式' : '');
    $('tErsMode').className = 'tag' + (p.overtakeActive ? ' ov' : (p.straightActive ? ' st' : ''));
    // 轮胎：配方 / 剩余寿命 / 磨损 / 胎温 / 状态
    const ty = $('tTyre');
    ty.style.background = p.tyre.color;
    ty.textContent = p.tyre.def.cn[0];
    $('tTyreName').textContent = p.tyre.def.code + ' ' + p.tyre.def.cn;
    const tst = p.tyre.status();
    const tstateEl = $('tTyreState');
    tstateEl.textContent = tst.text;
    tstateEl.className = 'tstate' + (tst.urgent ? ' bad' : ((tst.key === 'warn' || tst.key === 'used') ? ' warn' : ''));
    $('tTyreAge').textContent = p.tyre.laps;
    $('tTyreLife').textContent = p.tyre.remainingLaps().toFixed(1);
    const wear = Math.min(100, p.tyre.wear * 100);
    $('tTyreWear').style.width = wear + '%';
    $('tTyreWear').style.background = wear > 75 ? '#ff4d4f' : wear > 45 ? '#ffb020' : '#43d17f';
    $('tTyreTemp').textContent = Math.round(p.tyre.temp) + '°';
    $('tTyreTemp').style.color = p.tyre.temp > p.tyre.def.temp + 16 ? '#ff4d4f'
      : p.tyre.temp < p.tyre.def.temp - 22 ? '#4dd8ff' : '#eef2f9';
    $('hudTyreState').textContent = tst.text;
    $('hudTyreState').style.color = tst.color;
    // 车身部件损坏度
    const condEl = $('hudCondition');
    if (condEl) {
      const dmg = Math.round((p.damage || 0) * 100);
      condEl.textContent = (100 - dmg) + '%';
      condEl.style.color = dmg > 60 ? '#ff4d4f' : (dmg > 30 ? '#ffb020' : '#43d17f');
    }
    const partsEl = $('hudParts');
    if (partsEl) {
      const hurt = s.damagedParts ? s.damagedParts(p, 0.12) : [];
      partsEl.textContent = hurt.length
        ? hurt.map(k => F1_ENGINE.PARTS[k].name + Math.round((p.parts[k] || 0) * 100) + '%').join(' · ')
        : '全部正常';
      partsEl.style.color = hurt.length ? '#ff8c42' : '#43d17f';
    }

    // 燃油
    const fuelEl = $('hudFuel');
    const burn = s.fuelBurn ? s.fuelBurn(p) : 2.6;
    const lapsLeft = Math.max(0, p.fuel || 0) / burn;
    if (fuelEl) {
      fuelEl.textContent = `${Math.round(p.fuel || 0)} kg · 剩 ${lapsLeft.toFixed(1)} 圈`;
      fuelEl.style.color = lapsLeft < 2 ? '#ff4d4f' : (lapsLeft < 4 ? '#ffb020' : '#eef2f9');
    }
    // 低油量告警：剩余油量不足以跑完全场时提醒进站（与 AI 的燃油判据一致）
    const needLaps = Math.max(0, (s.totalLaps || 0) - p.lap);
    if (needLaps > 0 && lapsLeft < needLaps + 0.6 && !p._fuelWarned) {
      p._fuelWarned = true;
      s.pushMsg('⛽ 燃油不足以跑完全场，请尽快进站加油', 'danger');
    } else if (lapsLeft > needLaps + 3) {
      p._fuelWarned = false;
    }
    // TC / ESC 指示灯（辅助介入时高亮）
    const asEl = $('hudAssist');
    if (asEl) {
      const tc = p.tcActive, esc = p.escActive, ab = p.autoBrake || 0;
      asEl.textContent = ab > 0.12 ? '自动刹车' : (tc ? 'TC 介入' : (esc ? 'ESC 介入' : 'TC/ESC'));
      asEl.className = 'pill' + ((tc || esc || ab > 0.12) ? ' warn' : '');
    }
    // 进站口距离（前向距离；刚通过进站口则提示「本圈已过」；进站中显示阶段）
    const pitD = tr && s ? s.distToIdx(p.s, tr.pitEntryIdx) : null;
    const pitPassed = pitD !== null && pitD > tr.total - 150;
    const PIT_PHASE_CN = { entry: '进站中 · 驶向维修区', lane: '进站中 · 驶入维修通道', stop: '停站换胎', exit: '进站中 · 驶出通道', merge: '进站中 · 并线返回赛道' };
    if (p.pitting && p.pitPhase) {
      $('hudPitDist').textContent = PIT_PHASE_CN[p.pitPhase] || '进站中';
      $('hudPitDist').style.color = '#ffc857';
    } else if (p.pitRequest) {
      $('hudPitDist').textContent = pitD === null ? '等待进站窗口' : (pitPassed ? '等待下一圈窗口' : '等待进站窗口 ' + Math.round(pitD) + ' m');
      $('hudPitDist').style.color = '#ffc857';
    } else {
      $('hudPitDist').textContent = pitD === null ? '-- m' : (pitPassed ? '本圈已过' : Math.round(pitD) + ' m');
      $('hudPitDist').style.color = (pitD !== null && !pitPassed && pitD < 900) ? '#43d17f' : '#eef2f9';
    }

    // 圈速
    $('hudLastLap').textContent = p.lastLapTime ? fmtTime(p.lastLapTime) : '--:--.---';
    $('hudBestLap').textContent = p.bestLapStr;

    // 直道模式可用提示
    const near = tr.nearest(p.x, p.z, p.hintIdx);
    p.ers.eligible = near ? tr.activation.has(near.i) : false;
    $('hudStraight').className = 'pill' + (p.straightActive ? ' on' : '');

    // 消息
    const msgs = s.messages.slice(-4).reverse();
    $('hudMsgs').innerHTML = msgs.map(m => `<div class="msg ${m.kind}">${m.text}</div>`).join('');

    // 时序塔
    updateTower();

    // 小地图
    drawMinimap();

    // 音效
    Audio.engine(p.rpm, p.input.throttle, p.speed);

    // 进站面板
    updatePitPanel(dt);
  }

  function updateTower() {
    const s = state.session, p = state.player;
    const rows = s.standings.slice(0, 6);
    let html = '';
    rows.forEach(c => {
      const isP = c === p;
      // 统一显示「与前车的差距」（P1 显示 LEADER），与 F1 转播惯例一致
      html += `<tr class="${isP ? 'me' : ''}"><td>${c.pos}</td>
        <td class="dr"><i style="background:${c.team.color}"></i>${c.driver.abbr}</td>
        <td class="gp">${c.pos === 1 ? 'LEADER' : fmtGap(c.gapAhead)}</td></tr>`;
    });
    if (p.pos > 6) {
      const c = p;
      html += `<tr class="me"><td>${c.pos}</td><td class="dr"><i style="background:${c.team.color}"></i>${c.driver.abbr}</td>
        <td class="gp">${fmtGap(c.gapAhead)}</td></tr>`;
    }
    $('towerBody').innerHTML = html;
  }

  let mmCtx = null, mmCache = null;
  function drawMinimap() {
    const cv = $('minimap');
    if (!mmCtx) { mmCtx = cv.getContext('2d'); }
    const tr = state.track;
    if (!tr) return;
    const W = cv.width, H = cv.height;
    if (!mmCache || mmCache.id !== tr.id) {
      const xs = [], ys = [];
      for (let i = 0; i < tr.n; i++) { xs.push(tr.cx[i]); ys.push(tr.cz[i]); }
      const minx = Math.min(...xs), maxx = Math.max(...xs);
      const miny = Math.min(...ys), maxy = Math.max(...ys);
      const s = Math.min((W - 16) / (maxx - minx), (H - 16) / (maxy - miny));
      mmCache = { id: tr.id, s, ox: (W - (maxx - minx) * s) / 2, oy: (H - (maxy - miny) * s) / 2, minx, miny };
    }
    const { s, ox, oy, minx, miny } = mmCache;
    const X = (x) => ox + (x - minx) * s;
    const Y = (z) => H - oy - (z - miny) * s;
    mmCtx.clearRect(0, 0, W, H);
    mmCtx.beginPath();
    for (let i = 0; i < tr.n; i++) {
      const x = X(tr.cx[i]), y = Y(tr.cz[i]);
      i === 0 ? mmCtx.moveTo(x, y) : mmCtx.lineTo(x, y);
    }
    mmCtx.closePath();
    mmCtx.strokeStyle = '#39404e'; mmCtx.lineWidth = 5; mmCtx.stroke();
    mmCtx.strokeStyle = '#7d8798'; mmCtx.lineWidth = 2.4; mmCtx.stroke();
    // 起跑线
    const si = tr.startIdx;
    mmCtx.fillStyle = '#eef2f9';
    mmCtx.fillRect(X(tr.cx[si]) - 2.5, Y(tr.cz[si]) - 2.5, 5, 5);
    // 车
    state.session.cars.forEach(c => {
      const x = X(c.x), y = Y(c.z);
      mmCtx.beginPath();
      mmCtx.arc(x, y, c.isPlayer ? 4.4 : 2.8, 0, 6.283);
      mmCtx.fillStyle = c.isPlayer ? '#ffffff' : c.team.color;
      mmCtx.fill();
      if (c.isPlayer) { mmCtx.strokeStyle = '#e10600'; mmCtx.lineWidth = 2; mmCtx.stroke(); }
    });
  }

  /* ================= 赛果 ================= */
  function showResults() {
    const s = state.session;
    if (!s || !s.results) return;
    const isQuali = s.results.type === 'qualifying';
    const rows = s.results.rows;
    const champ = isQuali ? null : awardPoints(s);

    $('resultsTitle').textContent = isQuali ? '排位赛成绩' : (s.mode === 'sprint' ? '冲刺赛成绩' : '正赛成绩');
    $('resultsSub').textContent = isQuali
      ? `${state.track.name} · 杆位由超级排位决定`
      : `${state.track.name} · ${s.totalLaps} 圈 · ${state.track.length} m`;

    let html = '';
    rows.forEach(r => {
      const c = r.car;
      const cls = c.isPlayer ? 'me' : '';
      html += `<tr class="${cls}">
        <td class="pos">${r.pos}</td>
        <td class="num" style="background:${c.team.color}">${c.num}</td>
        <td class="dr"><i style="background:${c.team.color}"></i>${c.driver.name}</td>
        <td class="tm">${isQuali ? r.best : (r.time ? fmtTime(r.time) : r.status)}</td>
        <td class="gp">${isQuali ? (r.gap > 0 ? '+' + r.gap.toFixed(3) : '—') : (r.pos === 1 ? 'WINNER' : fmtGap(r.gapAhead || 0))}</td>
        <td class="pt">${isQuali ? (r.shootout ? '超级排位 P' + r.shootout : '') : '+' + r.points}</td>
      </tr>`;
    });
    $('resultBody').innerHTML = html;

    // 积分榜
    if (champ) {
      const dr = champ.drivers.slice(0, 12).map((d, i) =>
        `<tr class="${d.isPlayer ? 'me' : ''}"><td>${i + 1}</td><td>${d.name}</td><td>${d.team}</td><td class="pt">${d.pts}</td></tr>`).join('');
      $('champBody').innerHTML = dr;
      const tm = champ.teams.slice(0, 12).map((t, i) =>
        `<tr class="${t.isPlayerTeam ? 'me' : ''}"><td>${i + 1}</td><td>${t.name}</td><td class="pt">${t.pts}</td></tr>`).join('');
      $('champTeamBody').innerHTML = tm;
      $('champPanel').classList.remove('hidden');
    } else {
      $('champPanel').classList.add('hidden');
    }
    $('results').classList.remove('hidden');
    $('hud').classList.add('hidden');
    state.screen = 'results';
  }

  /* ================= 积分榜累计（localStorage） ================= */
  function loadChamp() {
    try { state.champ = JSON.parse(localStorage.getItem('f1_2026_champ') || 'null'); } catch (e) { state.champ = null; }
    if (!state.champ) {
      const drivers = [], teams = {};
      F1.TEAMS.forEach(t => {
        teams[t.id] = { name: t.shortCn, pts: 0 };
        t.drivers.forEach(d => drivers.push({ id: t.id + ':' + d.num, name: d.name, team: t.shortCn, teamId: t.id, pts: 0 }));
      });
      state.champ = { drivers, teams, rounds: 0 };
    }
    return state.champ;
  }
  function saveChamp() {
    try { localStorage.setItem('f1_2026_champ', JSON.stringify(state.champ)); } catch (e) { }
  }

  function awardPoints(s) {
    const champ = state.champ;
    s.results.rows.forEach(r => {
      const c = r.car;
      const id = c.team.id + ':' + c.num;
      const d = champ.drivers.find(x => x.id === id);
      if (d) { d.pts += r.points; d.isPlayer = c.isPlayer; }
      const t = champ.teams[c.team.id];
      if (t) { t.pts += r.points; t.isPlayerTeam = c.isPlayer; }
    });
    champ.rounds = (champ.rounds || 0) + 1;
    saveChamp();
    const drivers = champ.drivers.slice().sort((a, b) => b.pts - a.pts);
    const teams = Object.entries(champ.teams).map(([k, v]) => ({ name: v.name, pts: v.pts, isPlayerTeam: v.isPlayerTeam }));
    teams.sort((a, b) => b.pts - a.pts);
    return { drivers, teams };
  }

  /* ================= 暂停 / 返回 ================= */
  /* 帮助面板（操作说明） */
  function toggleHelp() {
    const h = $('help');
    if (!h) return;
    const show = h.classList.contains('hidden');
    h.classList.toggle('hidden', !show);
    if (show) state.paused = true; else state.paused = false;
  }
  function togglePause() {
    if (state.screen !== 'race') return;
    if (!$('help').classList.contains('hidden')) { $('help').classList.add('hidden'); state.paused = false; return; }
    state.paused = !state.paused;
    if (state.paused) Music.pause(); else Music.start();
    $('pause').classList.toggle('hidden', !state.paused);
  }
  function toGarage() {
    state.screen = 'garage';
    state.session = null;
    state.started = false;
    $('results').classList.add('hidden');
    $('hud').classList.add('hidden');
    $('pause').classList.add('hidden');
    $('garage').classList.remove('hidden');
    buildGarage(); buildShowroom();
  }

  /* ================= 展厅（车库里的 3D 车） ================= */
  function buildShowroom() {
    const team = F1.TEAMS.find(t => t.id === state.sel.team);
    const driver = team.drivers[state.sel.driver];
    F1_SCENE.buildShowroom(team, driver);
  }

  /* ================= 主循环 ================= */
  let last = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;

    if (state.screen === 'garage') {
      F1_SCENE.updateShowroom(dt);
    } else if (state.screen === 'race' && state.session) {
      if (!state.paused) {
        readInput(dt);
        const s = state.session;
        // AI
        s.cars.forEach(c => {
          if (!c.isPlayer && c.ai) c.ai.think(dt, s.cars, s);
          else if (c.isPlayer && c.ai && window.__autopilot) c.ai.think(dt, s.cars, s);
        });
        s.update(dt);
        // 超车模式自动管理
        s.cars.forEach(c => {
          if (!c.isPlayer) {
            if (c.overtakeActive && (c.ers.energy < 0.3 || c.speed < 30)) c.overtakeActive = false;
          }
        });
        updateHUD(dt);
        if (s.phase === 'over' && s.results) {
          showResults();
        }
      }
      F1_SCENE.update(dt, state.session, state.track, state.player);
    } else if (state.screen === 'results') {
      F1_SCENE.updateShowroom(dt);
    }
    requestAnimationFrame(loop);
  }

  /* ================= 初始化 ================= */
  function init() {
    loadChamp();
    // 发车灯
    const lb = $('lights');
    for (let i = 0; i < 5; i++) lb.appendChild(document.createElement('i'));
    F1_SCENE.init($('gl'));
    buildGarage();
    buildShowroom();
    bindInput();

    // 选项按钮
    $('modeBtns').querySelectorAll('button').forEach(b => {
      b.onclick = () => {
        state.sel.mode = b.dataset.v;
        [...b.parentNode.children].forEach(x => x.classList.toggle('on', x === b));
        updateLapsInfo();
      };
    });
    $('lapBtns').querySelectorAll('button').forEach(b => {
      b.onclick = () => {
        state.sel.laps = b.dataset.v;
        [...b.parentNode.children].forEach(x => x.classList.toggle('on', x === b));
        updateLapsInfo();
      };
    });
    $('diffBtns').querySelectorAll('button').forEach(b => {
      b.onclick = () => {
        state.sel.difficulty = b.dataset.v;
        [...b.parentNode.children].forEach(x => x.classList.toggle('on', x === b));
      };
    });
    // 天气：不可手动选择，由赛会总监随机分配（显示赛前预报）
    updateForecast();
    $('startBtn').onclick = () => { Audio.init(); Audio.resume(); Music.start(); startSession(); };
    $('hudMusic').onclick = () => {
      const on = Music.toggle();
      $('hudMusic').textContent = '音乐 ' + (on ? '开' : '关');
      $('hudMusic').classList.toggle('on', on);
    };
    $('hudAssistBtn').onclick = () => {
      const on = !(state.assistOn !== false);
      state.assistOn = on;
      if (state.player) { state.player.tcEnabled = on; state.player.escEnabled = on; }
      for (const c of (state.cars || [])) { c.tcEnabled = on; c.escEnabled = on; }
      $('hudAssistBtn').textContent = '辅助 ' + (on ? '开' : '关');
      $('hudAssistBtn').classList.toggle('on', on);
      state.session && state.session.pushMsg(on ? '辅助系统（TC/ESC/自动刹车）已开启' : '辅助系统（TC/ESC/自动刹车）已关闭', 'info');
    };
    $('hudSound').onclick = () => {
      const on = Audio.toggleEngine();
      $('hudSound').textContent = '引擎声 ' + (on ? '开' : '关');
      $('hudSound').classList.toggle('on', on);
    };
    $('pitConfirm').onclick = confirmPit;
    $('againBtn').onclick = () => startSession();
    $('garageBtn').onclick = () => toGarage();
    $('resumeBtn').onclick = () => togglePause();
    $('quitBtn').onclick = () => toGarage();
    $('rulesBtn').onclick = () => {
      $('rules').classList.remove('hidden');
    };
    $('rulesCloseBtn').onclick = () => {
      $('rules').classList.add('hidden');
    };
    const helpBtn = $('helpBtn');
    if (helpBtn) helpBtn.onclick = () => toggleHelp();
    $('helpCloseBtn').onclick = () => toggleHelp();
    updateLapsInfo();
    requestAnimationFrame(loop);
    // 收起启动屏
    const boot = $('boot');
    if (boot) { boot.style.opacity = '0'; setTimeout(() => boot.remove(), 520); }
  }

  /* ============ 自动化测试钩子 ============ */
  window.render_game_to_text = () => {
    const s = state.session, p = state.player;
    const payload = {
      screen: state.screen,
      track: state.track ? { id: state.track.id, name: state.track.name, length: state.track.length } : null,
      mode: state.sel.mode,
      camera: '俯视图',
      paused: state.paused,
      session: s ? {
        phase: s.phase, flag: s.flag, clock: Math.round(s.clock),
        qPhase: s.qPhase, totalLaps: s.totalLaps,
        standings: s.standings.slice(0, 5).map(c => ({
          pos: c.pos, abbr: c.driver.abbr, team: c.team.shortCn,
          lap: c.lap, gap: Math.round((c.gapAhead || 0) * 1000) / 1000
        }))
      } : null,
      player: p ? {
        pos: p.pos, lap: p.lap, x: Math.round(p.x), z: Math.round(p.z),
        speedKmh: Math.round(p.speed * 3.6), gear: p.gear, rpm: Math.round(p.rpm),
        surface: p.surface, offTrack: !!p.offTrack,
        tyre: p.tyre.id, wear: Math.round(p.tyre.wear * 100) / 100,
        tyreLife: Math.round(p.tyre.remainingLaps() * 10) / 10,
        tyreTemp: Math.round(p.tyre.temp),
        tyreState: p.tyre.status().text,
        pitOpen: pit.open, pitChoice: pit.sel,
        ersMJ: Math.round(p.ers.energy * 100) / 100,
        straight: !!p.straightActive, overtake: !!p.overtakeActive,
        pitStops: p.pitStops, bestLap: p.bestLapStr, lastLap: p.lastLapTime
      } : null
    };
    return JSON.stringify(payload);
  };
  /* 内部状态导出（调试/自动化验证用，只读快照） */
  window.__dbg = () => {
    const s = state.session;
    const tr = state.track;
    return {
      screen: state.screen, paused: state.paused,
      inputMode: mouse.useMouse ? 'mouse' : 'keyboard',
      input: state.player && state.player.input ? {
        steer: +(state.player.input.steer || 0).toFixed(3),
        throttle: +(state.player.input.throttle || 0).toFixed(3),
        brake: +(state.player.input.brake || 0).toFixed(3)
      } : null,
      track: tr ? { id: tr.id, n: tr.n, startIdx: tr.startIdx, width: tr.width, length: tr.length } : null,
      phase: s ? s.phase : null,
      clock: s ? Math.round(s.clock) : 0,
      started: s ? s.started : null,
      lights: s ? s.lights : null,
      grid: s && s.startOrder ? s.startOrder.map((c, i) => ({
        i, abbr: c.driver.abbr, isPlayer: !!c.isPlayer,
        slot: tr.gridSlot(i), s: c.s, lap: c.lap, x: Math.round(c.x), z: Math.round(c.z)
      })) : null,
      cars: s ? s.cars.map(c => ({
        abbr: c.driver.abbr, isPlayer: !!c.isPlayer, pos: c.pos, lap: c.lap,
        s: Math.round(c.s), lat: +c.lat.toFixed(2),
        x: Math.round(c.x), z: Math.round(c.z),
        kmh: Math.round(c.speed * 3.6), gear: c.gear, ai: !!c.ai,
        surface: c.surface, offTrack: !!c.offTrack,
        tyre: c.tyre.id, wear: +c.tyre.wear.toFixed(3), life: +c.tyre.remainingLaps().toFixed(2),
        temp: Math.round(c.tyre.temp), pitting: !!c.pitting, pitStops: c.pitStops || 0,
        pitPhase: c.pitPhase || null, pitRequest: !!c.pitRequest,
        pitEntryDist: state.session && state.track
          ? Math.round(state.session.distToIdx(c.s, state.track.pitEntryIdx)) : null,
        finished: !!c.finished,
        fuel: Math.round(c.fuel || 0),
        damage: +(c.damage || 0).toFixed(2),
        engineDamage: +(c.engineDamage || 0).toFixed(2),
        tyreBlowout: !!c.tyreBlowout,
        tc: !!c.tcActive, esc: !!c.escActive,
        parts: c.parts ? Object.assign({}, c.parts) : null,
        autoBrake: +(c.autoBrake || 0).toFixed(2),
        assist: c._dbgAssist || null,
        offTrackNow: !!c.offTrack
      })) : null,
      weather: s ? s.weather : null,
      rain: s ? s.rain : null,
      totalLaps: s ? s.totalLaps : null
    };
  };
  window.advanceTime = (ms) => {
    const steps = Math.max(1, Math.round(ms / 16));
    for (let i = 0; i < steps; i++) {
      if (state.screen === 'race' && state.session && !state.paused) {
        readInput(1 / 60);
        const s = state.session;
        s.cars.forEach(c => {
          if (!c.isPlayer && c.ai) c.ai.think(1 / 60, s.cars, s);
          else if (c.isPlayer && c.ai && window.__autopilot) c.ai.think(1 / 60, s.cars, s);
        });
        s.update(1 / 60);
      }
    }
  };

  function updateLapsInfo() {
    const geo = TRACK_GEOM.tracks.find(t => t.id === state.sel.track) || availableTracks()[0];
    const c = F1.CIRCUITS[state.sel.track] || F1.CIRCUITS[geo.id];
    let laps = 0, dist = 0;
    if (state.sel.mode === 'race' || state.sel.mode === 'sprint') {
      if (state.sel.laps === 'sprint') laps = 10;
      else if (state.sel.laps === 'short') laps = Math.max(6, Math.round(geo.laps * 0.28));
      else if (state.sel.laps === 'mid') laps = Math.max(10, Math.round(geo.laps * 0.55));
      else laps = geo.laps;
      dist = (laps * c.length / 1000).toFixed(1);
    }
    $('lapInfo').textContent = state.sel.mode === 'qualifying'
      ? 'Q1 18′ → Q2 15′ → Q3 13′ → 超级排位'
      : (state.sel.mode === 'practice' ? '自由练习 · 无限圈' : `${laps} 圈 · ${dist} km`);
  }

  return { init, state, toGarage };
})();

window.addEventListener('DOMContentLoaded', () => {
  try { F1_UI.init(); } catch (e) { console.error(e); document.getElementById('boot').innerHTML = '启动失败：' + e.message; }
});
