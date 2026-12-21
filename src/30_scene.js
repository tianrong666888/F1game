/* ==========================================================================
   F1 2026 · 3D 场景
   赛道 / 路肩 / 赛车模型 / 俯视机位 / 特效
   —— 纯俯视视角，不构建天空、看台、护栏、树木等周围环境
   ========================================================================== */

const F1_SCENE = (() => {

  let renderer, scene, camera, canvas;
  let sun;
  let trackGroup = null, carGroup = null, fxGroup = null;
  let smokePoints = null, smokeData = null;
  let smokePool = [];
  const SMOKE_MAX = 600;

  /* 唯一机位：俯视（车头恒朝屏幕上方） */
  const CAM_MODES = [
    { id: 'top', name: '俯视图', key: '' }
  ];

  /* ---------------- 程序化贴图 ---------------- */
  function asphaltTexture() {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = '#2b2e33'; g.fillRect(0, 0, 256, 256);
    const img = g.getImageData(0, 0, 256, 256);
    for (let i = 0; i < img.data.length; i += 4) {
      const n = (Math.random() - 0.5) * 26;
      img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n;
    }
    g.putImageData(img, 0, 0);
    // 边缘白线（u=0 与 u=1 各占 4%）
    g.fillStyle = 'rgba(232,236,240,0.88)';
    g.fillRect(0, 0, 10, 256);
    g.fillRect(246, 0, 10, 256);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
    return t;
  }

  function kerbTexture() {
    // 横向色块（沿赛道方向每 ~1.2 m 交替红白），与 ribbon 的 v 轴对应
    const c = document.createElement('canvas');
    c.width = 16; c.height = 64;
    const g = c.getContext('2d');
    for (let i = 0; i < 4; i++) {
      g.fillStyle = i % 2 ? '#d81f26' : '#f2f4f6';
      g.fillRect(0, i * 16, 16, 16);
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    return t;
  }

  function grassTexture() {
    const c = document.createElement('canvas');
    c.width = 128; c.height = 128;
    const g = c.getContext('2d');
    g.fillStyle = '#2f5a2a'; g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 2600; i++) {
      g.fillStyle = Math.random() > 0.5 ? 'rgba(60,110,50,0.55)' : 'rgba(38,74,34,0.55)';
      g.fillRect(Math.random() * 128, Math.random() * 128, 2, 3);
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(300, 300);
    return t;
  }




  /* ---------------- 几何构建 ---------------- */
  function ribbonGeometry(pts, widthLeft, widthRight, vScale, closed = true) {
    const n = pts.length;
    const positions = [], uvs = [], normals = [], indices = [];
    let dist = 0;
    const rows = [];
    for (let i = 0; i < n; i++) {
      const p = pts[i];
      const prev = pts[(i - 1 + n) % n], next = pts[(i + 1) % n];
      let dx = next.x - prev.x, dz = next.z - prev.z;
      const L = Math.hypot(dx, dz) || 1;
      dx /= L; dz /= L;
      const nx = -dz, nz = dx;
      if (i > 0) dist += Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z);
      const wl = typeof widthLeft === 'function' ? widthLeft(i) : widthLeft;
      const wr = typeof widthRight === 'function' ? widthRight(i) : widthRight;
      rows.push({
        l: { x: p.x + nx * wl, z: p.z + nz * wl },
        r: { x: p.x - nx * wr, z: p.z - nz * wr },
        s: dist
      });
    }
    for (let i = 0; i < n; i++) {
      const row = rows[i];
      positions.push(row.l.x, 0, row.l.z);
      positions.push(row.r.x, 0, row.r.z);
      normals.push(0, 1, 0, 0, 1, 0);
      const v = row.s / vScale;
      uvs.push(0, v, 1, v);
    }
    const segs = closed ? n : n - 1;
    for (let i = 0; i < segs; i++) {
      const a = i * 2, b = a + 1, c = ((i + 1) % n) * 2, d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(indices);
    g.computeBoundingSphere();
    return g;
  }


  /* ---------------- 赛车模型 ---------------- */
  function buildCarModel(team, driver) {
    const grp = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(team.color), metalness: 0.25, roughness: 0.42 });
    const darkMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(team.color2 || '#15181d'), metalness: 0.3, roughness: 0.5 });
    const accMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(team.accent || '#ffffff'), metalness: 0.2, roughness: 0.45 });
    const carbonMat = new THREE.MeshStandardMaterial({ color: 0x15181d, metalness: 0.35, roughness: 0.55 });
    const tyreMat = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.92, metalness: 0.02 });
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xb9bec6, metalness: 0.85, roughness: 0.28 });

    const box = (w, h, d, mat, x, y, z) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z); m.castShadow = true; grp.add(m); return m;
    };
    // 底板
    box(1.52, 0.07, 4.05, carbonMat, 0, 0.11, 0.32);
    // 侧箱
    box(1.72, 0.46, 2.15, bodyMat, 0, 0.36, 0.42);
    // 侧箱进气口（暗色凹槽）
    box(0.62, 0.26, 0.12, darkMat, 0, 0.40, -0.70);
    // 引擎罩
    box(0.92, 0.42, 1.35, bodyMat, 0, 0.56, 1.15);
    // 引擎罩背鳍
    box(0.06, 0.34, 1.5, darkMat, 0, 0.80, 1.25);
    // 进气口
    box(0.40, 0.32, 0.55, darkMat, 0, 0.86, 0.72);
    // 头枕
    box(0.52, 0.20, 0.46, darkMat, 0, 0.70, -0.62);
    // 座舱
    box(0.70, 0.28, 1.05, darkMat, 0, 0.60, -0.05);
    // 前鼻锥
    const nose = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.24, 1.45), bodyMat);
    nose.position.set(0, 0.32, -1.62); nose.castShadow = true; grp.add(nose);
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.18, 0.55), accMat);
    tip.position.set(0, 0.30, -2.55); tip.castShadow = true; grp.add(tip);
    // 前翼
    box(1.86, 0.055, 0.56, accMat, 0, 0.16, -2.92);
    box(1.30, 0.05, 0.34, darkMat, 0, 0.24, -2.78);
    box(0.05, 0.36, 0.60, darkMat, -0.92, 0.30, -2.90);
    box(0.05, 0.36, 0.60, darkMat, 0.92, 0.30, -2.90);
    // 尾翼
    box(1.06, 0.07, 0.48, accMat, 0, 1.10, 2.42);
    box(1.00, 0.06, 0.26, bodyMat, 0, 0.92, 2.40);
    box(1.00, 0.06, 0.24, darkMat, 0, 0.78, 2.38);
    box(0.06, 0.60, 0.62, darkMat, -0.53, 0.95, 2.38);
    box(0.06, 0.60, 0.62, darkMat, 0.53, 0.95, 2.38);
    box(0.08, 0.55, 0.30, carbonMat, 0, 0.80, 2.22);
    // 扩散器
    box(1.28, 0.22, 0.52, carbonMat, 0, 0.22, 2.30);
    // Halo
    const halo = new THREE.Mesh(new THREE.TorusGeometry(0.40, 0.045, 6, 14, Math.PI * 1.05), carbonMat);
    halo.position.set(0, 0.82, -0.20); halo.rotation.y = Math.PI / 2; halo.rotation.z = Math.PI / 2;
    grp.add(halo);
    box(0.07, 0.34, 0.07, carbonMat, 0, 0.68, 0.12);
    // 车手头盔
    const helm = new THREE.Mesh(new THREE.SphereGeometry(0.145, 12, 10), accMat);
    helm.position.set(0, 0.80, -0.06); helm.castShadow = true; grp.add(helm);
    const visor = new THREE.Mesh(new THREE.SphereGeometry(0.147, 12, 8, 0, Math.PI * 2, 0.7, 0.7), new THREE.MeshStandardMaterial({ color: 0x141a24, roughness: 0.2, metalness: 0.6 }));
    visor.position.copy(helm.position); visor.rotation.y = Math.PI / 2; grp.add(visor);

    // 轮胎（轴距 3400mm：前轴 z=-1.70，后轴 z=+1.70）
    const wheels = [];
    const tyreGeoF = new THREE.CylinderGeometry(0.36, 0.36, 0.33, 16);
    const tyreGeoR = new THREE.CylinderGeometry(0.36, 0.36, 0.42, 16);
    tyreGeoF.rotateZ(Math.PI / 2); tyreGeoR.rotateZ(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(0.20, 0.20, 0.44, 12);
    rimGeo.rotateZ(Math.PI / 2);
    const wpos = [[-0.88, 0.36, -1.70], [0.88, 0.36, -1.70], [-0.88, 0.36, 1.70], [0.88, 0.36, 1.70]];
    wpos.forEach((p, i) => {
      const w = new THREE.Mesh(i < 2 ? tyreGeoF : tyreGeoR, tyreMat);
      w.position.set(p[0], p[1], p[2]); w.castShadow = true; grp.add(w);
      const r = new THREE.Mesh(rimGeo, rimMat);
      r.position.copy(w.position); grp.add(r);
      wheels.push(w);
    });

    // 车号板
    const numCanvas = document.createElement('canvas');
    numCanvas.width = 128; numCanvas.height = 128;
    const ng = numCanvas.getContext('2d');
    ng.fillStyle = '#101216'; ng.fillRect(0, 0, 128, 128);
    ng.fillStyle = '#f2f4f7'; ng.font = 'bold 92px Bahnschrift, sans-serif';
    ng.textAlign = 'center'; ng.textBaseline = 'middle';
    ng.fillText(String(driver.num), 64, 70);
    const numTex = new THREE.CanvasTexture(numCanvas);
    const numMat = new THREE.MeshStandardMaterial({ map: numTex, roughness: 0.6 });
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.52), numMat);
    plate.position.set(0, 0.60, 2.42); grp.add(plate);

    grp.userData = { wheels, team, driver, bodyMat, darkMat, accMat, tyreMat };
    return grp;
  }

  /* ---------------- 场景初始化 ---------------- */
  function init(canvasEl) {
    canvas = canvasEl;
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0a0d12);

    camera = new THREE.PerspectiveCamera(50, 1, 0.25, 4000);

    const hemi = new THREE.HemisphereLight(0xcfe3f7, 0x35402e, 1.05);
    scene.add(hemi);
    sun = new THREE.DirectionalLight(0xfff2dc, 2.0);
    sun.position.set(-320, 420, 260);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 1; sun.shadow.camera.far = 900;
    sun.shadow.camera.left = -120; sun.shadow.camera.right = 120;
    sun.shadow.camera.top = 120; sun.shadow.camera.bottom = -120;
    scene.add(sun);
    scene.add(sun.target);

    // 烟雾粒子
    initSmoke();

    window.addEventListener('resize', resize);
    resize();
  }

  function initSmoke() {
    const pos = new Float32Array(SMOKE_MAX * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,255,255,0.85)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    const mat = new THREE.PointsMaterial({ size: 2.2, map: tex, transparent: true, depthWrite: false, opacity: 0.5, color: 0xdadfe6 });
    smokePoints = new THREE.Points(geo, mat);
    smokePoints.frustumCulled = false;
    scene.add(smokePoints);
    smokeData = new Array(SMOKE_MAX).fill(0).map(() => ({ life: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }));
    smokePool = [];
    for (let i = 0; i < SMOKE_MAX; i++) smokePool.push(i);
  }

  function spawnSmoke(x, z, amount) {
    const arr = smokePoints.geometry.attributes.position.array;
    for (let k = 0; k < amount; k++) {
      if (!smokePool.length) return;
      const i = smokePool.pop();
      const d = smokeData[i];
      d.life = 1.0;
      d.x = x + (Math.random() - 0.5) * 1.6;
      d.y = 0.25 + Math.random() * 0.2;
      d.z = z + (Math.random() - 0.5) * 1.6;
      d.vx = (Math.random() - 0.5) * 3; d.vy = 0.6 + Math.random(); d.vz = (Math.random() - 0.5) * 3;
      arr[i * 3] = d.x; arr[i * 3 + 1] = d.y; arr[i * 3 + 2] = d.z;
    }
    smokePoints.geometry.attributes.position.needsUpdate = true;
  }

  function updateSmoke(dt) {
    const arr = smokePoints.geometry.attributes.position.array;
    let changed = false;
    for (let i = 0; i < SMOKE_MAX; i++) {
      const d = smokeData[i];
      if (d.life <= 0) continue;
      d.life -= dt * 0.55;
      d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
      d.vy *= (1 - dt * 0.6); d.vx *= (1 - dt * 1.1); d.vz *= (1 - dt * 1.1);
      arr[i * 3] = d.x; arr[i * 3 + 1] = d.y; arr[i * 3 + 2] = d.z;
      changed = true;
      if (d.life <= 0) smokePool.push(i);
    }
    if (changed) smokePoints.geometry.attributes.position.needsUpdate = true;
  }

  /* ---------------- 赛道构建（仅赛道本体，无周围环境） ---------------- */
  function buildTrack(tr) {
    if (trackGroup) { scene.remove(trackGroup); disposeGroup(trackGroup); }
    if (carGroup) { scene.remove(carGroup); disposeGroup(carGroup); }
    if (showroom) { scene.remove(showroom); disposeGroup(showroom); showroom = null; }
    trackGroup = new THREE.Group();
    const pts = [];
    for (let i = 0; i < tr.n; i++) pts.push({ x: tr.cx[i], z: tr.cz[i] });

    // 赛道包围盒中心（地面 / 太阳以此为中心）
    let minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
    for (const p of pts) {
      if (p.x < minx) minx = p.x; if (p.x > maxx) maxx = p.x;
      if (p.z < minz) minz = p.z; if (p.z > maxz) maxz = p.z;
    }
    const midX = (minx + maxx) / 2, midZ = (minz + maxz) / 2;

    // 地面（纯色草地，无景观）
    const gTex = grassTexture();
    gTex.repeat.set(120, 120);
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(14000, 14000),
      new THREE.MeshStandardMaterial({ map: gTex, roughness: 1.0 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(midX, -0.06, midZ);
    ground.receiveShadow = true;
    trackGroup.add(ground);

    // 沥青
    const half = tr.width / 2;
    const asphalt = new THREE.Mesh(
      ribbonGeometry(pts, half, half, 16),
      new THREE.MeshStandardMaterial({ map: asphaltTexture(), roughness: 0.88, metalness: 0.03 })
    );
    asphalt.receiveShadow = true;
    trackGroup.add(asphalt);

    // 路肩（弯道内外侧）
    const kerbMat = new THREE.MeshStandardMaterial({ map: kerbTexture(), roughness: 0.75 });
    // 内外侧路肩带（仅在弯道段生成，用分段 ribbon）
    function kerbStrip(side) {
      const segs = [];
      let cur = [];
      for (let i = 0; i < tr.n; i++) {
        if (Math.abs(tr.kappa[i]) > 0.0022) cur.push(i);
        else { if (cur.length > 4) segs.push(cur); cur = []; }
      }
      if (cur.length > 4) segs.push(cur);
      const grp = new THREE.Group();
      const KERB_W = 1.6;
      for (const seg of segs) {
        const sp = seg.map(i => ({ x: tr.cx[i], z: tr.cz[i] }));
        // ribbon 的左/右宽度以中心线为基准：side>0 时路肩在左法向一侧
        const wl = (i) => (side > 0 ? half + KERB_W : -half);
        const wr = (i) => (side > 0 ? -half : half + KERB_W);
        const g = ribbonGeometry(sp, wl, wr, 4.8, false);
        const m = new THREE.Mesh(g, kerbMat);
        m.receiveShadow = true;
        grp.add(m);
      }
      return grp;
    }
    trackGroup.add(kerbStrip(1));
    trackGroup.add(kerbStrip(-1));

    // 起终点线
    const sIdx = tr.startIdx;
    const p0 = { x: tr.cx[sIdx], z: tr.cz[sIdx] };
    const p1 = { x: tr.cx[(sIdx + 1) % tr.n], z: tr.cz[(sIdx + 1) % tr.n] };
    const ang = Math.atan2(p1.z - p0.z, p1.x - p0.x);
    const lineGeo = new THREE.PlaneGeometry(tr.width, 1.6);
    const lineMat = new THREE.MeshStandardMaterial({ map: (() => {
      const c = document.createElement('canvas'); c.width = 64; c.height = 16;
      const g = c.getContext('2d');
      for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#f4f6f9' : '#14171c'; g.fillRect(i * 8, 0, 8, 16); }
      const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(6, 1); return t;
    })(), roughness: 0.8 });
    const startLine = new THREE.Mesh(lineGeo, lineMat);
    startLine.rotation.x = -Math.PI / 2;
    startLine.rotation.z = -ang;
    startLine.position.set(p0.x, 0.03, p0.z);
    trackGroup.add(startLine);

    scene.add(trackGroup);
    camState.init = false;
    sun.intensity = 2.0;
    // 太阳跟随（俯视下保持斜向光影，突出车身姿态）
    sun.position.set(midX - 260, 380, midZ + 220);
    sun.target.position.set(midX, 0, midZ);
    sun.target.updateMatrixWorld();
  }

  function disposeGroup(g) {
    g.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        mats.forEach(m => { if (m.map) m.map.dispose(); m.dispose(); });
      }
    });
  }

  /* ---------------- 赛车集合 ---------------- */
  function buildCars(cars) {
    if (carGroup) { scene.remove(carGroup); disposeGroup(carGroup); }
    carGroup = new THREE.Group();
    cars.forEach(car => {
      const m = buildCarModel(car.team, car.driver);
      m.userData.car = car;
      car.model = m;
      carGroup.add(m);
    });
    scene.add(carGroup);
  }

  /* ---------------- 机位（唯一俯视） ---------------- */
  /* 相机固定在赛车上方的正上方，视线中心沿车头方向前移：
     - up 向量 = 车辆朝向（平滑），因此车头恒指向屏幕上方
     - 高度随车速提升，高速时能看到更远的赛道
     - 位置不做滞后跟随，避免车在屏幕上漂移 */
  const CAM = {
    hBase: 30,      // 静止时相机高度
    hSpeed: 26,     // 随速度增加的高度上限
    hK: 0.44,       // 速度→高度系数
    fov: 46,
    ahead: 0.21,    // 视线中心前移量（相对高度）
    upK: 7.0        // 朝向平滑系数
  };
  window.__cam = CAM;

  const camState = {
    height: 30,
    up: new THREE.Vector3(0, 0, 1),
    init: false
  };

  function setCameraMode() { return CAM_MODES[0]; }
  function nextCamera() { return CAM_MODES[0]; }

  function updateCamera(dt, player) {
    if (!player) return;
    const speed = Math.max(0, player.speed);
    const fwd = { x: Math.cos(player.yaw), z: Math.sin(player.yaw) };

    // 目标高度：静止 30 m，随车速升高
    const targetH = CAM.hBase + Math.min(CAM.hSpeed, speed * CAM.hK);
    if (!camState.init) { camState.height = targetH; camState.up.set(fwd.x, 0, fwd.z); camState.init = true; }
    camState.height += (targetH - camState.height) * Math.min(1, dt * 2.2);

    // 朝向向量平滑（避免转弯时画面抖动）
    const ku = Math.min(1, dt * CAM.upK);
    let ux = camState.up.x + (fwd.x - camState.up.x) * ku;
    let uz = camState.up.z + (fwd.z - camState.up.z) * ku;
    const ul = Math.hypot(ux, uz);
    if (ul < 1e-4) { ux = fwd.x; uz = fwd.z; } else { ux /= ul; uz /= ul; }
    camState.up.set(ux, 0, uz);

    // 视线中心前移，让前方赛道占据更多画面
    const ahead = camState.height * CAM.ahead;
    camera.position.set(player.x, camState.height, player.z);
    camera.up.copy(camState.up);
    camera.lookAt(player.x + ux * ahead, 0, player.z + uz * ahead);

    camera.fov += (CAM.fov - camera.fov) * Math.min(1, dt * 3);
    camera.updateProjectionMatrix();
  }

  /* ---------------- 每帧更新 ---------------- */
  const TYRE_NEW = new THREE.Color(0x14161a);
  const TYRE_WORN = new THREE.Color(0x5c5046);

  function update(dt, session, tr, player) {
    if (carGroup) {
      for (const car of session.cars) {
        if (!car.model) continue;
        const m = car.model;
        m.position.set(car.x, 0, car.z);
        // 车头指向本地 -Z → 世界朝向 = 车辆前向 (cos yaw, sin yaw)
        m.rotation.y = -car.yaw - Math.PI / 2;
        // 车身侧倾/俯仰
        const roll = Math.max(-0.09, Math.min(0.09, -car.yawRate * 0.24 + car.vLat * 0.008));
        m.rotation.z = roll;
        const pitch = Math.max(-0.05, Math.min(0.05, (car.input.brake - car.input.throttle) * 0.035));
        m.rotation.x = pitch;
        // 车轮
        const spin = -car.speed / 0.36 * dt;
        m.userData.wheels.forEach(w => { w.rotation.x += spin; });
        // 轮胎磨损可视化：胎面随磨损由深黑渐变为磨白灰
        const tm = m.userData.tyreMat;
        if (tm) tm.color.copy(TYRE_NEW).lerp(TYRE_WORN, Math.min(1, car.tyre.wear));
        // 烟雾
        if (car.surface !== 'track' && car.speed > 12) spawnSmoke(car.x, car.z, 2);
        else if (Math.abs(car.vLat) > 2.4 && car.speed > 25) spawnSmoke(car.x, car.z, 1);
      }
    }
    updateSmoke(dt);
    updateCamera(dt, player);
    if (renderer && camera) renderer.render(scene, camera);
  }

  function resize() {
    if (!renderer || !canvas) return;
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  /* ---------------- 展厅（车库 3D 预览） ---------------- */
  let showroom = null, showAngle = 0;

  function buildShowroom(team, driver) {
    if (trackGroup) { scene.remove(trackGroup); disposeGroup(trackGroup); trackGroup = null; }
    if (carGroup) { scene.remove(carGroup); disposeGroup(carGroup); carGroup = null; }
    if (showroom) { scene.remove(showroom); disposeGroup(showroom); showroom = null; }

    showroom = new THREE.Group();
    // 转台
    const disc = new THREE.Mesh(
      new THREE.CylinderGeometry(6.1, 6.4, 0.28, 56),
      new THREE.MeshStandardMaterial({ color: 0x14181f, metalness: 0.55, roughness: 0.35 })
    );
    disc.position.y = -0.14; disc.receiveShadow = true; showroom.add(disc);
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(6.25, 0.07, 8, 72),
      new THREE.MeshStandardMaterial({ color: new THREE.Color(team.color), emissive: new THREE.Color(team.color), emissiveIntensity: 0.55, roughness: 0.4 })
    );
    ring.rotation.x = Math.PI / 2; ring.position.y = 0.02; showroom.add(ring);
    // 地面
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(90, 48),
      new THREE.MeshStandardMaterial({ color: 0x0a0d12, roughness: 0.55, metalness: 0.2 })
    );
    floor.rotation.x = -Math.PI / 2; floor.position.y = -0.3; floor.receiveShadow = true; showroom.add(floor);

    // 灯光
    [[6, 6, 7, 0xffd9b0], [-7, 5, -4, 0x9fc8ff], [0, 8, 9, 0xffffff]].forEach(a => {
      const l = new THREE.PointLight(a[3], 90, 40);
      l.position.set(a[0], a[1], a[2]); showroom.add(l);
    });

    // 车辆
    const car = buildCarModel(team, driver);
    car.position.set(0, 0, 0);
    car.rotation.y = -Math.PI / 2;
    showroom.add(car);
    showroom.userData.car = car;

    scene.add(showroom);
    sun.position.set(6, 10, 8); sun.intensity = 1.5;
    sun.target.position.set(0, 0, 0); sun.target.updateMatrixWorld();
    showAngle = 0.6;
  }

  function updateShowroom(dt) {
    if (!showroom) { if (renderer && camera) renderer.render(scene, camera); return; }
    showAngle += dt * 0.28;
    const car = showroom.userData.car;
    if (car) {
      car.rotation.y = -Math.PI / 2 + Math.sin(showAngle * 0.6) * 0.12;
      car.position.y = Math.sin(showAngle * 1.4) * 0.02;
    }
    const r = 11.6, h = 3.6;
    camera.position.set(Math.cos(showAngle) * r, h + Math.sin(showAngle * 0.8) * 0.6, Math.sin(showAngle) * r);
    camera.lookAt(0, 0.62, 0);
    camera.fov += (38 - camera.fov) * Math.min(1, dt * 3);
    camera.updateProjectionMatrix();
    if (renderer) renderer.render(scene, camera);
  }

  return {
    init, buildTrack, buildCars, update, resize, setCameraMode, nextCamera,
    buildShowroom, updateShowroom,
    CAM_MODES, get camera() { return camera; }, get scene() { return scene; }, get renderer() { return renderer; }
  };
})();
