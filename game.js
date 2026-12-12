/* =========================================================================
   The Infinite Seaworld — عالم البحار اللانهائي
   Open world of pure ocean for mobile browsers: just you, the boat and an
   endless sea. Pure HTML + Three.js (r149, bundled locally). No assets.
   ========================================================================= */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (a, b) => a + Math.random() * (b - a);
  const TAU = Math.PI * 2;

  // ------------------------------------------------------- world scale
  // 1 world unit = 1 km. The sailable disc is exactly the size of the Sun.
  const SUN_DIAMETER_KM = 1392700;               // ~1.39 million km
  const SUN_RADIUS_KM = SUN_DIAMETER_KM / 2;     // 696,350 km
  const SUN_CIRCUM_KM = Math.PI * SUN_DIAMETER_KM; // ~4.37 million km
  const MILESTONE_KM = 50000;                    // toast every 50,000 km

  function fmtKm(km) {
    if (km >= 1e6) return (km / 1e6).toFixed(2) + ' مليون كم';
    return Math.round(km).toLocaleString('en-US') + ' كم';
  }

  // ---------------------------------------------------------------- setup
  const canvas = $('scene');
  let renderer;
  try {
    if (THREE.ColorManagement) THREE.ColorManagement.legacyMode = false;
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
      alpha: false,
    });
  } catch (err) {
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;inset:0;display:grid;place-items:center;padding:24px;text-align:center;font:600 15px system-ui;background:#062435;color:#dff6ff;z-index:99';
    box.textContent = 'تعذّر تشغيل الرسوميات ثلاثية الأبعاد على هذا المتصفح. جرّب Chrome أو Safari حديثًا.';
    document.body.appendChild(box);
    return;
  }
  let DPR = 1;
  let quality = 1; // adaptive resolution scale
  DPR = Math.min(Math.min(window.devicePixelRatio || 1, screen.width > 900 ? 1.75 : 2), 1.6);
  renderer.setPixelRatio(DPR);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  if ('outputEncoding' in renderer) renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.shadowMap.enabled = false;

  const scene = new THREE.Scene();
  const HORIZON = new THREE.Color('#bfe6f2');
  scene.background = HORIZON.clone();
  scene.fog = new THREE.Fog(HORIZON.clone(), 130, 340);

  const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.3, 1600);

  // --------------------------------------------------------------- lights
  scene.add(new THREE.HemisphereLight(0xdff6ff, 0x1c5d78, 0.95));
  const sun = new THREE.DirectionalLight(0xfff3d6, 1.25);
  sun.position.set(-0.55, 0.72, -0.42).multiplyScalar(200);
  scene.add(sun);
  // the sun in the sky is drawn at its real angular size seen from Earth (~0.53°)
  const sunHalo = new THREE.Mesh(
    new THREE.SphereGeometry(7.5, 20, 12),
    new THREE.MeshBasicMaterial({ color: 0xfff7da, fog: false })
  );
  sunHalo.position.copy(sun.position).normalize().multiplyScalar(620);
  scene.add(sunHalo);

  // ------------------------------------------------------------ sky dome
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTop: { value: new THREE.Color('#2f7fc4') },
      uBot: { value: new THREE.Color('#d8f3ff') },
      uSun: { value: new THREE.Vector3().copy(sun.position).normalize() },
    },
    vertexShader: `
      varying vec3 vDir;
      void main(){
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
      }`,
    fragmentShader: `
      uniform vec3 uTop, uBot, uSun;
      varying vec3 vDir;
      void main(){
        float h = clamp(vDir.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 col = mix(uBot, uTop, pow(h, 1.35));
        float s = max(dot(normalize(vDir), normalize(uSun)), 0.0);
        col += vec3(1.0, 0.85, 0.6) * pow(s, 900.0) * 1.4;
        col += vec3(1.0, 0.9, 0.7) * pow(s, 14.0) * 0.18;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 24, 16), skyMat);
  sky.frustumCulled = false;
  scene.add(sky);

  // ------------------------------------------------------------------ sea
  const seaGeo = new THREE.PlaneGeometry(1000, 1000, 88, 88);
  seaGeo.rotateX(-Math.PI / 2);
  const seaBase = Float32Array.from(seaGeo.attributes.position.array);
  const seaMat = new THREE.MeshPhongMaterial({
    color: 0x1a7fa8,
    specular: 0xbdefff,
    shininess: 110,
    flatShading: true,
    transparent: true,
    opacity: 0.93,
    depthWrite: true,
  });
  const sea = new THREE.Mesh(seaGeo, seaMat);
  sea.renderOrder = -1;
  scene.add(sea);

  function wave(x, z, t) {
    return Math.sin(x * 0.085 + t * 1.1) * 0.22 +
      Math.cos(z * 0.12 - t * 0.85) * 0.15 +
      Math.sin((x + z) * 0.045 + t * 0.6) * 0.26;
  }

  let seaFrame = 0;
  function updateSea(t) {
    const sp = seaGeo.attributes.position;
    const a = sp.array;
    const ox = sea.position.x, oz = sea.position.z;
    for (let i = 0; i < sp.count; i++) {
      a[i * 3 + 1] = wave(seaBase[i * 3] + ox, seaBase[i * 3 + 2] + oz, t);
    }
    sp.needsUpdate = true;
    if ((seaFrame++ & 1) === 0) seaGeo.computeVertexNormals();
  }
  function wrapTile() {
    sea.position.x = Math.round(ship.x / 25) * 25;
    sea.position.z = Math.round(ship.z / 25) * 25;
  }

  // ---------------------------------------------------------- foam texture
  let foamTex = null;
  function makeFoamTexture() {
    if (foamTex) return foamTex;
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    g.clearRect(0, 0, 128, 128);
    for (let i = 0; i < 34; i++) {
      const x = Math.random() * 128, y = Math.random() * 128;
      const r = 4 + Math.random() * 12;
      const grd = g.createRadialGradient(x, y, 0, x, y, r);
      grd.addColorStop(0, 'rgba(255,255,255,' + (0.35 + Math.random() * 0.4) + ')');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd;
      g.beginPath();
      g.arc(x, y, r, 0, TAU);
      g.fill();
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if ('sRGBEncoding' in THREE) t.encoding = THREE.sRGBEncoding;
    foamTex = t;
    return t;
  }

  // scattered whitecaps resting on the water
  const foamMat = new THREE.PointsMaterial({
    size: 16,
    map: makeFoamTexture(),
    transparent: true,
    opacity: 0.7,
    depthWrite: false,
    color: 0xffffff,
    sizeAttenuation: true,
  });
  const FOAM_N = 220;
  const foamGeo = new THREE.BufferGeometry();
  const foamPos = new Float32Array(FOAM_N * 3);
  for (let i = 0; i < FOAM_N; i++) {
    foamPos[i * 3] = rand(-260, 260);
    foamPos[i * 3 + 1] = rand(0.35, 1.1);
    foamPos[i * 3 + 2] = rand(-260, 260);
  }
  foamGeo.setAttribute('position', new THREE.BufferAttribute(foamPos, 3));
  const foam = new THREE.Points(foamGeo, foamMat);
  foam.renderOrder = 1;
  foam.frustumCulled = false;
  scene.add(foam);

  // ----------------------------------------------------------------- boat
  const boat = new THREE.Group();
  scene.add(boat);
  const woodMat = new THREE.MeshPhongMaterial({ color: 0x9c6136, flatShading: true, shininess: 12 });
  const deckMat = new THREE.MeshPhongMaterial({ color: 0xc98f56, flatShading: true, shininess: 10 });
  const trimMat = new THREE.MeshPhongMaterial({ color: 0xf2f4f5, flatShading: true });
  const darkWood = new THREE.MeshPhongMaterial({ color: 0x6d3f21, flatShading: true });

  const hull = new THREE.Mesh(new THREE.BoxGeometry(2.5, 1.1, 5.4, 1, 1, 1), woodMat);
  hull.position.y = 0.1;
  boat.add(hull);
  const bowGeo = new THREE.ConeGeometry(1.72, 2.2, 4, 1);
  bowGeo.rotateX(Math.PI / 2);
  bowGeo.rotateY(Math.PI / 4);
  const bow = new THREE.Mesh(bowGeo, woodMat);
  bow.scale.set(1, 0.52, 1);
  bow.position.set(0, 0.1, 3.45);
  boat.add(bow);
  const stern = bow.clone();
  stern.position.z = -3.45;
  stern.rotation.y = Math.PI;
  boat.add(stern);
  const deck = new THREE.Mesh(new THREE.BoxGeometry(2.25, 0.18, 4.6), deckMat);
  deck.position.y = 0.72;
  boat.add(deck);
  const railL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.5, 5.4), trimMat);
  railL.position.set(1.22, 1.0, 0);
  boat.add(railL);
  const railR = railL.clone();
  railR.position.x = -1.22;
  boat.add(railR);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 5.6, 6), darkWood);
  mast.position.y = 3.2;
  boat.add(mast);
  const sail = new THREE.Mesh(
    new THREE.PlaneGeometry(3.0, 3.6, 1, 3),
    new THREE.MeshPhongMaterial({ color: 0xfdfaf2, side: THREE.DoubleSide, flatShading: true, shininess: 4 })
  );
  sail.position.set(0, 3.5, 0.05);
  sail.rotation.y = Math.PI / 2 + 0.5;
  boat.add(sail);
  const boom = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.1, 0.1), darkWood);
  boom.position.set(0, 1.75, 0);
  boat.add(boom);
  const flag = new THREE.Mesh(
    new THREE.PlaneGeometry(0.9, 0.5, 1, 1),
    new THREE.MeshPhongMaterial({ color: 0xff5a3c, side: THREE.DoubleSide, flatShading: true })
  );
  flag.position.set(0.5, 5.75, 0);
  boat.add(flag);

  const lantern = new THREE.Mesh(
    new THREE.SphereGeometry(0.16, 8, 6),
    new THREE.MeshBasicMaterial({ color: 0xffd27a })
  );
  lantern.position.set(0, 1.15, 3.1);
  boat.add(lantern);
  const lanternLight = new THREE.PointLight(0xffb84d, 0.9, 16, 2);
  lanternLight.position.copy(lantern.position);
  boat.add(lanternLight);

  // captain
  const captain = new THREE.Group();
  const bodyMat = new THREE.MeshPhongMaterial({ color: 0x2f4f7a, flatShading: true });
  const skinMat = new THREE.MeshPhongMaterial({ color: 0xe6b48c, flatShading: true });
  const hatMat = new THREE.MeshPhongMaterial({ color: 0x1d2b45, flatShading: true });
  const kickerMat = new THREE.MeshPhongMaterial({ color: 0xffffff, flatShading: true });
  const capBody = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.34, 0.95, 7), bodyMat);
  capBody.position.y = 0.5;
  captain.add(capBody);
  const capHead = new THREE.Mesh(new THREE.SphereGeometry(0.28, 9, 7), skinMat);
  capHead.position.y = 1.22;
  captain.add(capHead);
  const capHat = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.36, 0.16, 8), hatMat);
  capHat.position.y = 1.45;
  captain.add(capHat);
  const capCrown = new THREE.Mesh(new THREE.SphereGeometry(0.3, 8, 5, 0, TAU, 0, Math.PI / 2), hatMat);
  capCrown.position.y = 1.5;
  captain.add(capCrown);
  const brim = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 0.3), hatMat);
  brim.position.set(0, 1.42, 0.26);
  captain.add(brim);
  const scarf = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.07, 4, 8), kickerMat);
  scarf.rotation.x = Math.PI / 2;
  scarf.position.y = 0.98;
  captain.add(scarf);
  const armL = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.62, 5), bodyMat);
  armL.position.set(0.36, 0.85, 0.02);
  armL.rotation.z = -0.5;
  captain.add(armL);
  const armR = armL.clone();
  armR.position.x = -0.36;
  armR.rotation.z = 0.5;
  captain.add(armR);
  captain.position.set(0, 0.8, -1.6);
  captain.scale.setScalar(1.06);
  boat.add(captain);

  // ------------------------------------------------------------- wake
  const wake = (function () {
    const N = 70;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) pos[i * 3 + 1] = -999;
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      size: 3.4, map: makeFoamTexture(), transparent: true, opacity: 0.62,
      depthWrite: false, color: 0xffffff, sizeAttenuation: true,
    });
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    points.renderOrder = 3;
    scene.add(points);
    const parts = [];
    for (let i = 0; i < N; i++) parts.push({ life: 0, x: 0, y: 0, z: 0, vx: 0, vz: 0 });
    return { geo, parts, N, cursor: 0, acc: 0 };
  })();

  let elapsed = 0;
  function emitWake(sternX, sternY, sternZ, fx, fz, side) {
    const p = wake.parts[wake.cursor];
    wake.cursor = (wake.cursor + 1) % wake.N;
    p.life = rand(0.9, 1.6);
    const px = -fz, pz = fx;
    p.x = sternX + px * side * 0.9;
    p.z = sternZ + pz * side * 0.9;
    p.y = sternY + 0.15;
    p.vx = px * side * rand(1.4, 3.0) - fx * 1.2;
    p.vz = pz * side * rand(1.4, 3.0) - fz * 1.2;
  }
  function updateWake(dt) {
    const pos = wake.geo.attributes.position.array;
    for (let i = 0; i < wake.N; i++) {
      const p = wake.parts[i];
      if (p.life > 0) {
        p.life -= dt;
        p.x += p.vx * dt; p.z += p.vz * dt;
        p.vx *= 0.985; p.vz *= 0.985;
        p.y = wave(p.x, p.z, elapsed) + 0.2;
        pos[i * 3] = p.x; pos[i * 3 + 1] = p.y; pos[i * 3 + 2] = p.z;
      } else {
        pos[i * 3 + 1] = -999;
      }
    }
    wake.geo.attributes.position.needsUpdate = true;
  }

  // ----------------------------------------------------------------- ship
  const ship = {
    x: 0, z: 0,
    vx: 0, vz: 0,
    angle: Math.PI, // heading
    speed: 0,
    maxSpeed: 17,
    bob: 0,
  };
  const anchor = { x: 0, z: 0 };

  const input = { boost: false };
  const keys = {};
  let tilt = null;

  // ---------------------------------------------------------------- UI
  const el = {
    speed: $('speedNum'),
    speedBar: $('speedBar'),
    dist: $('dist'),
    pad: $('pad'),
    knob: $('knob'),
    boost: $('boostBtn'),
    toast: $('toast'),
    splash: $('splash'),
    dial: $('dial'),
    pause: $('pause'),
    pauseScore: $('pauseScore'),
    best: $('best'),
  };
  function toast(msg, ms) {
    el.toast.textContent = msg;
    el.toast.classList.add('show');
    clearTimeout(el.toast._t);
    el.toast._t = setTimeout(() => el.toast.classList.remove('show'), ms || 1600);
  }

  // ------------------------------------------------------------- joystick
  const pad = { active: false, id: null, cx: 0, cy: 0, dx: 0, dy: 0, radius: 56 };
  function padStart(e) {
    const t = e.changedTouches ? e.changedTouches[0] : e;
    const r = el.pad.getBoundingClientRect();
    pad.active = true;
    pad.id = t.identifier !== undefined ? t.identifier : 'mouse';
    pad.cx = r.left + r.width / 2;
    pad.cy = r.top + r.height / 2;
    pad.radius = r.width * 0.42;
    padMove(e);
  }
  function padMove(e) {
    if (!pad.active) return;
    let t;
    if (e.changedTouches) {
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === pad.id) t = e.changedTouches[i];
      }
      if (!t) return;
    } else t = e;
    let dx = t.clientX - pad.cx;
    let dy = t.clientY - pad.cy;
    const len = Math.hypot(dx, dy) || 1;
    const clamped = Math.min(len, pad.radius);
    dx = (dx / len) * clamped;
    dy = (dy / len) * clamped;
    pad.dx = dx / pad.radius;
    pad.dy = dy / pad.radius;
    el.knob.style.transform = `translate(${dx}px, ${dy}px)`;
  }
  function padEnd() {
    pad.active = false;
    pad.dx = pad.dy = 0;
    el.knob.style.transform = 'translate(0px, 0px)';
  }

  // --------------------------------------------------------------- audio
  const audio = { ctx: null, master: null, engine: null, noise: null, on: true };
  function initAudio() {
    if (audio.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    audio.ctx = ctx;
    const master = ctx.createGain();
    master.gain.value = 0.5;
    master.connect(ctx.destination);
    audio.master = master;

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 52;
    const osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.value = 78;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 340;
    lp.Q.value = 4;
    const g = ctx.createGain();
    g.gain.value = 0;
    osc.connect(lp); osc2.connect(lp); lp.connect(g); g.connect(master);
    osc.start(); osc2.start();
    audio.engine = { osc, osc2, lp, gain: g };

    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let lastNoise = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      lastNoise = (lastNoise + 0.02 * white) / 1.02;
      d[i] = lastNoise * 3.2;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 520;
    bp.Q.value = 0.6;
    const ng = ctx.createGain();
    ng.gain.value = 0.16;
    src.connect(bp); bp.connect(ng); ng.connect(master);
    src.start();
    audio.noise = { gain: ng, bp };
  }
  function toggleSound() {
    audio.on = !audio.on;
    $('soundBtn').textContent = audio.on ? '🔊' : '🔇';
    if (audio.master) audio.master.gain.value = audio.on ? 0.5 : 0;
    toast(audio.on ? 'الصوت مفعّل' : 'الصوت مكتوم');
  }

  // ------------------------------------------------------------- controls
  function setupControls() {
    el.pad.addEventListener('touchstart', (e) => { e.preventDefault(); padStart(e); }, { passive: false });
    el.pad.addEventListener('touchmove', (e) => { e.preventDefault(); padMove(e); }, { passive: false });
    el.pad.addEventListener('touchend', (e) => { e.preventDefault(); padEnd(); }, { passive: false });
    el.pad.addEventListener('touchcancel', padEnd);
    el.pad.addEventListener('mousedown', (e) => { e.preventDefault(); padStart(e); });
    window.addEventListener('mousemove', (e) => { if (pad.active) padMove(e); });
    window.addEventListener('mouseup', () => { if (pad.active) padEnd(); });

    const boostDown = (e) => { e.preventDefault(); input.boost = true; el.boost.classList.add('on'); };
    const boostUp = (e) => { if (e) e.preventDefault(); input.boost = false; el.boost.classList.remove('on'); };
    el.boost.addEventListener('touchstart', boostDown, { passive: false });
    el.boost.addEventListener('touchend', boostUp, { passive: false });
    el.boost.addEventListener('touchcancel', boostUp);
    el.boost.addEventListener('mousedown', boostDown);
    window.addEventListener('mouseup', boostUp);

    window.addEventListener('keydown', (e) => {
      keys[e.key.toLowerCase()] = true;
      if (e.key === ' ' || e.key === 'Shift') input.boost = true;
      if (e.key === 'p' || e.key === 'Escape') togglePause();
    });
    window.addEventListener('keyup', (e) => {
      keys[e.key.toLowerCase()] = false;
      if (e.key === ' ' || e.key === 'Shift') input.boost = false;
    });

    $('gyro').addEventListener('click', async () => {
      try {
        if (typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) {
          const res = await DeviceOrientationEvent.requestPermission();
          if (res !== 'granted') return toast('لم يتم السماح بإذن الحركة');
        }
        window.addEventListener('deviceorientation', (e) => {
          if (e.gamma != null) tilt = clamp(e.gamma / 28, -1, 1);
        });
        $('gyro').classList.add('on');
        toast('وضع إمالة الهاتف مفعّل');
      } catch (err) { toast('هذا الجهاز لا يدعم المستشعر'); }
    });

    $('startBtn').addEventListener('click', startGame);
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', () => setTimeout(onResize, 250));
    document.addEventListener('visibilitychange', () => { if (document.hidden) pauseGame(); });
    $('resumeBtn').addEventListener('click', resumeGame);
    $('newBtn').addEventListener('click', () => { pauseGame(false); resetGame(); });
    $('soundBtn').addEventListener('click', toggleSound);
    $('pauseBtn').addEventListener('click', () => togglePause());
  }

  // ------------------------------------------------------------ game state
  let state = 'splash'; // splash | playing | paused
  let best = Number(localStorage.getItem('seaworld_best_dist_km') || 0);
  let distance = 0;          // km travelled
  let milestone = 0;         // last announced milestone
  let edgeWarned = false;
  function showBest() {
    if (el.best) el.best.textContent = fmtKm(best);
  }
  showBest();

  function startGame() {
    el.splash.classList.add('hide');
    state = 'playing';
    initAudio();
    if (audio.ctx && audio.ctx.state === 'suspended') audio.ctx.resume();
    toast('أبحر حيث تشاء — البحر كله لك 🌊', 2600);
  }
  function resetGame() {
    ship.x = 0; ship.z = 0; ship.vx = ship.vz = 0; ship.speed = 0; ship.angle = Math.PI;
    anchor.x = 0; anchor.z = 0;
    distance = 0;
    milestone = 0;
    edgeWarned = false;
    wake.parts.forEach((p) => { p.life = 0; });
    el.splash.classList.remove('hide');
    el.pause.classList.remove('show');
    state = 'splash';
  }
  function pauseGame(show) {
    if (state !== 'playing') return;
    state = 'paused';
    el.pause.classList.add('show');
    if (el.pauseScore) {
      const fromEdge = Math.max(0, SUN_RADIUS_KM - Math.hypot(ship.x, ship.z));
      el.pauseScore.innerHTML =
        'قطعت <b style="color:#7ef0ff">' + fmtKm(distance) + '</b> · أقصى مسافة ' + fmtKm(best) +
        '<br><span style="opacity:.75;font-size:12px">قطر العالم ' + fmtKm(SUN_DIAMETER_KM) +
        ' (بحجم الشمس) · يبقى لك ' + fmtKm(fromEdge) + ' إلى الحدود</span>';
    }
    if (audio.engine) audio.engine.gain.gain.value = 0;
  }
  function resumeGame() {
    if (state !== 'paused') return;
    state = 'playing';
    el.pause.classList.remove('show');
    if (audio.ctx) audio.ctx.resume();
  }
  function togglePause() {
    if (state === 'playing') pauseGame();
    else if (state === 'paused') resumeGame();
  }

  // ---------------------------------------------------------------- update
  let hudT = 0;
  const tmpV = new THREE.Vector3();
  const camLook = new THREE.Vector3();

  function update(dt, t) {
    // ------- steering
    let steer = 0, throttle = 0;
    if (pad.active) {
      steer = -pad.dx;
      throttle = clamp(-pad.dy, 0, 1);
    }
    if (keys['arrowleft'] || keys['a']) steer -= 1;
    if (keys['arrowright'] || keys['d']) steer += 1;
    if (keys['arrowup'] || keys['w']) throttle = 1;
    if (keys['arrowdown'] || keys['s']) throttle = -0.55;
    if (tilt !== null) steer = clamp(steer + tilt * 1.4, -1, 1);

    const boost = input.boost ? 1 : 0;
    const targetSpeed = throttle * (ship.maxSpeed * (1 + boost * 0.7));
    ship.speed = lerp(ship.speed, targetSpeed, 1 - Math.pow(0.02, dt));
    if (throttle === 0) ship.speed = lerp(ship.speed, 0, 1 - Math.pow(0.28, dt));

    const steerPower = 0.55 + Math.min(Math.abs(ship.speed) / ship.maxSpeed, 1.2) * 1.45;
    ship.angle += steer * steerPower * dt * (ship.speed < -0.4 ? -1 : 1);

    const bankTarget = steer * (0.10 + Math.min(Math.abs(ship.speed) / ship.maxSpeed, 1) * 0.22);
    boat.rotation.z = lerp(boat.rotation.z, bankTarget, 1 - Math.pow(0.02, dt));

    // ------- position
    const fx = Math.sin(ship.angle), fz = Math.cos(ship.angle);
    const step = ship.speed * dt;
    ship.x += fx * step;
    ship.z += fz * step;
    // circular boundary: the sailable ocean is a disc the size of the Sun
    const r = Math.hypot(ship.x, ship.z);
    if (r > SUN_RADIUS_KM) {
      const k = SUN_RADIUS_KM / r;
      ship.x *= k;
      ship.z *= k;
      ship.speed *= 0.4;
      if (!edgeWarned) {
        edgeWarned = true;
        toast('وصلت إلى حدود العالم — بحجم الشمس ☀️', 3000);
      }
    } else if (r < SUN_RADIUS_KM - 20000) {
      edgeWarned = false;
    }
    distance += Math.abs(step);

    // ------- pass over the waves
    const wy = wave(ship.x, ship.z, t);
    ship.bob = lerp(ship.bob, wy, 1 - Math.pow(0.05, dt));
    boat.position.set(ship.x, ship.bob * 0.85 + 0.05, ship.z);
    boat.rotation.y = ship.angle;
    boat.rotation.x = Math.sin(t * 1.3 + 0.4) * 0.025 + ship.speed * 0.0016;

    sail.scale.z = 1 + Math.sin(t * 6) * 0.06 + Math.sin(t * 2.3) * 0.06;
    sail.rotation.y = Math.PI / 2 + 0.5 + Math.sin(t * 3.1) * 0.06;
    flag.rotation.y = Math.sin(t * 8) * 0.35;
    flag.rotation.z = Math.sin(t * 7.2) * 0.18;

    captain.rotation.y = Math.sin(t * 0.9) * 0.18 + steer * 0.3;
    capHead.rotation.z = Math.sin(t * 1.6) * 0.05;

    // ------- wake
    if (Math.abs(ship.speed) > 1.2) {
      wake.acc += dt * Math.min(Math.abs(ship.speed) * 2.4, 42);
      const sternX = ship.x - fx * 3.2, sternZ = ship.z - fz * 3.2;
      while (wake.acc >= 1) {
        wake.acc -= 1;
        emitWake(sternX, ship.bob, sternZ, fx, fz, Math.random() < 0.5 ? -1 : 1);
      }
    }
    updateWake(dt);

    // ------- the endless sea follows the boat
    wrapTile();
    updateSea(t);
    foam.position.set(sea.position.x, 0, sea.position.z);
    foam.rotation.y = Math.sin(t * 0.05) * 0.04;
    foamMat.opacity = 0.55 + Math.sin(t * 1.7) * 0.12;

    // ------- chase camera
    const back = 9.2 + Math.abs(ship.speed) * 0.16;
    const up = 4.6 + Math.abs(ship.speed) * 0.045;
    tmpV.set(ship.x - fx * back, up + ship.bob * 0.4, ship.z - fz * back);
    camera.position.lerp(tmpV, 1 - Math.pow(0.0015, dt));
    camera.position.y = lerp(camera.position.y, tmpV.y, 1 - Math.pow(0.002, dt));
    camLook.set(ship.x + fx * 9, 1.9 + ship.bob * 0.3, ship.z + fz * 9);
    camera.lookAt(camLook);
    camera.fov = lerp(camera.fov, 62 + Math.min(Math.abs(ship.speed) / ship.maxSpeed, 1.4) * 10, 1 - Math.pow(0.08, dt));
    camera.updateProjectionMatrix();
    sky.position.set(camera.position.x, 0, camera.position.z);
    sunHalo.position.copy(sky.position).add(
      new THREE.Vector3().copy(sun.position).normalize().multiplyScalar(620)
    );

    // ------- engine sound
    if (audio.engine) {
      const sp01 = Math.min(Math.abs(ship.speed) / ship.maxSpeed, 1.4);
      audio.engine.gain.gain.value = lerp(audio.engine.gain.gain.value, 0.05 + sp01 * 0.13, dt * 4);
      audio.engine.osc.frequency.value = 46 + sp01 * 50;
      audio.engine.osc2.frequency.value = 68 + sp01 * 72;
      audio.engine.lp.frequency.value = 280 + sp01 * 700;
      audio.noise.gain.gain.value = 0.10 + sp01 * 0.12;
    }

    // ------- HUD
    hudT += dt;
    if (hudT > 0.1) {
      hudT = 0;
      // 1 unit = 1 km, ship.maxSpeed = 17 km/s -> show km/s like a comet
      el.speed.textContent = Math.round(Math.abs(ship.speed)).toLocaleString('en-US');
      el.speedBar.style.width = Math.min(100, (Math.abs(ship.speed) / (ship.maxSpeed * 1.7)) * 100) + '%';
      anchor.x = lerp(anchor.x, ship.x, 0.12);
      anchor.z = lerp(anchor.z, ship.z, 0.12);
      const km = Math.round(distance);
      el.dist.textContent = km >= 1e6 ? (km / 1e6).toFixed(2) + ' مليون' : km.toLocaleString('en-US');
      if (distance > best) {
        best = distance;
        localStorage.setItem('seaworld_best_dist_km', String(Math.round(best)));
        showBest();
      }
      if (distance >= (milestone + 1) * MILESTONE_KM) {
        milestone = Math.floor(distance / MILESTONE_KM);
        const pct = ((distance / SUN_CIRCUM_KM) * 100).toFixed(1);
        toast(fmtKm(milestone * MILESTONE_KM) + ' — ' + pct + '% من محيط الشمس', 2200);
      }
      const heading = Math.atan2(Math.sin(ship.angle), -Math.cos(ship.angle));
      el.dial.style.setProperty('--rot', `${(-heading * 180) / Math.PI}deg`);
    }

    drawMap(t);
  }

  // --------------------------------------------------------------- minimap
  const mapCanvas = $('map');
  const mctx = mapCanvas.getContext('2d');
  function drawMap(t) {
    const W = mapCanvas.width, H = mapCanvas.height;
    mctx.clearRect(0, 0, W, H);
    mctx.save();
    mctx.beginPath();
    mctx.rect(0, 0, W, H);
    mctx.arc(W / 2, H / 2, W / 2 - 2, 0, TAU, true);
    mctx.clip('evenodd');
    mctx.fillStyle = 'rgba(8,45,70,0.72)';
    mctx.fillRect(0, 0, W, H);
    // drifting swell lines: nothing but water
    mctx.strokeStyle = 'rgba(130,220,255,0.10)';
    mctx.lineWidth = 1.5;
    for (let i = 0; i < 7; i++) {
      const y = ((i / 7) * H + ((t || 0) * 9) % (H / 7)) % H;
      mctx.beginPath();
      mctx.moveTo(0, y);
      for (let x = 0; x <= W; x += 12) {
        mctx.lineTo(x, y + Math.sin(x * 0.05 + i + (t || 0)) * 3);
      }
      mctx.stroke();
    }
    mctx.restore();
    // boat arrow, always centred and pointing up
    mctx.save();
    mctx.translate(W / 2, H / 2);
    mctx.fillStyle = '#7ef0ff';
    mctx.beginPath();
    mctx.moveTo(0, -7); mctx.lineTo(5, 6); mctx.lineTo(0, 3); mctx.lineTo(-5, 6);
    mctx.closePath();
    mctx.fill();
    mctx.restore();
    mctx.strokeStyle = 'rgba(160,235,255,0.55)';
    mctx.lineWidth = 2;
    mctx.beginPath();
    mctx.arc(W / 2, H / 2, W / 2 - 2, 0, TAU);
    mctx.stroke();
  }

  // ------------------------------------------------------------------ loop
  let last = performance.now();
  let perfAcc = 0, perfFrames = 0, perfGood = 0;
  function monitorPerf(dt) {
    perfAcc += dt; perfFrames++;
    if (perfAcc < 2.5) return;
    const fps = perfFrames / perfAcc;
    perfAcc = 0; perfFrames = 0;
    if (fps < 40 && quality > 0.6) {
      quality = Math.max(0.6, quality - 0.15);
      renderer.setPixelRatio(DPR * quality);
      renderer.setSize(window.innerWidth, window.innerHeight, false);
      perfGood = 0;
    } else if (fps > 56) {
      perfGood++;
      if (perfGood >= 3 && quality < 1) {
        quality = Math.min(1, quality + 0.1);
        renderer.setPixelRatio(DPR * quality);
        renderer.setSize(window.innerWidth, window.innerHeight, false);
        perfGood = 0;
      }
    } else perfGood = 0;
  }
  function frame(now) {
    requestAnimationFrame(frame);
    let dt = (now - last) / 1000;
    last = now;
    if (dt > 0.1) dt = 0.1;
    if (state !== 'playing') {
      // keep the ocean alive on the title / pause screens
      elapsed += dt * 0.35;
      wrapTile();
      updateSea(elapsed);
      foam.position.set(sea.position.x, 0, sea.position.z);
      boat.position.set(ship.x, Math.sin(elapsed * 1.2) * 0.2, ship.z);
      boat.rotation.y = ship.angle + Math.sin(elapsed * 0.25) * 0.06;
      camera.position.set(ship.x - Math.sin(ship.angle) * 11, 6.2, ship.z - Math.cos(ship.angle) * 11);
      camera.lookAt(ship.x, 2.2, ship.z + 4);
      sky.position.set(camera.position.x, 0, camera.position.z);
      drawMap(elapsed);
      renderer.render(scene, camera);
      return;
    }
    elapsed += dt;
    update(dt, elapsed);
    monitorPerf(dt);
    renderer.render(scene, camera);
  }

  // --------------------------------------------------------------- resize
  function onResize() {
    const w = window.innerWidth, h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(DPR * quality);
    renderer.setSize(w, h, false);
    const map = $('map');
    const cssSize = map.clientWidth || 96;
    map.width = map.height = Math.round(cssSize * Math.min(window.devicePixelRatio || 1, 2));
  }

  // ----------------------------------------------------------------- boot
  setupControls();
  onResize();
  wrapTile();
  updateSea(0);
  drawMap(0);
  requestAnimationFrame(frame);

  // small debug handle (handy on phones / for tinkering)
  window.SeaWorld = { ship, scene, camera, renderer, resetGame };
})();
