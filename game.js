/* =========================================================================
   The Infinite Seaworld — عالم البحار اللانهائي
   Nothing but water. An ocean the size of the Sun, and a free camera.
   Pure HTML + Three.js (r149, bundled locally). No assets, no objects.
   ========================================================================= */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (a, b) => a + Math.random() * (b - a);
  const TAU = Math.PI * 2;

  // ------------------------------------------------------------- world scale
  // 1 world unit = 1 km. The ocean is exactly as wide as the Sun.
  const SUN_DIAMETER_KM = 1392700;
  const SUN_RADIUS_KM = SUN_DIAMETER_KM / 2;      // 696,350 km
  const SUN_CIRCUM_KM = Math.PI * SUN_DIAMETER_KM; // ~4.37 million km
  const MILESTONE_KM = 50000;

  function fmtKm(km) {
    if (km >= 1e6) return (km / 1e6).toFixed(2) + ' مليون كم';
    return Math.round(km).toLocaleString('en-US') + ' كم';
  }

  // ------------------------------------------------------------------ render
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
  let DPR = Math.min(Math.min(window.devicePixelRatio || 1, screen.width > 900 ? 1.75 : 2), 1.6);
  let quality = 1;
  renderer.setPixelRatio(DPR);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  if ('outputEncoding' in renderer) renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.shadowMap.enabled = false;

  const scene = new THREE.Scene();
  const HORIZON = new THREE.Color('#bfe6f2');
  scene.background = HORIZON.clone();
  scene.fog = new THREE.Fog(HORIZON.clone(), 140, 360);

  const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.2, 2000);
  camera.position.set(0, 6, 14);

  // ---------------------------------------------------------------- light
  scene.add(new THREE.HemisphereLight(0xdff6ff, 0x1c5d78, 0.95));
  const sun = new THREE.DirectionalLight(0xfff3d6, 1.3);
  sun.position.set(-0.55, 0.72, -0.42).multiplyScalar(200);
  scene.add(sun);
  // the sun itself, drawn at its real angular size seen from Earth (~0.53°)
  const sunHalo = new THREE.Mesh(
    new THREE.SphereGeometry(7.5, 20, 12),
    new THREE.MeshBasicMaterial({ color: 0xfff7da, fog: false })
  );
  sunHalo.position.copy(sun.position).normalize().multiplyScalar(620);
  scene.add(sunHalo);

  // ------------------------------------------------------------------- sky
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

  // ------------------------------------------------------------------- sea
  const seaGeo = new THREE.PlaneGeometry(1000, 1000, 88, 88);
  seaGeo.rotateX(-Math.PI / 2);
  const seaBase = Float32Array.from(seaGeo.attributes.position.array);
  const seaMat = new THREE.MeshPhongMaterial({
    color: 0x1a7fa8,
    specular: 0xbdefff,
    shininess: 110,
    flatShading: true,
    transparent: true,
    opacity: 0.94,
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

  // --------------------------------------------------------- foam texture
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

  // whitecaps: the only "thing" left in the world, and it is water too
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

  // ------------------------------------------------------------- view / cam
  const view = {
    x: 0, z: 0, y: 6,
    angle: Math.PI,   // where the camera looks
    speed: 0,
    maxSpeed: 17,     // km per second
    height: 6,
    distance: 0,      // km travelled
    milestone: 0,
    edgeWarned: false,
  };
  let elapsed = 0;

  const keys = {};
  const input = { boost: false };

  // ------------------------------------------------------------------- UI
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
    hint: $('hint'),
  };
  function toast(msg, ms) {
    el.toast.textContent = msg;
    el.toast.classList.add('show');
    clearTimeout(el.toast._t);
    el.toast._t = setTimeout(() => el.toast.classList.remove('show'), ms || 1600);
  }
  function showHint(show) {
    if (el.hint) el.hint.classList.toggle('hide', !show);
  }

  let best = Number(localStorage.getItem('seaworld_best_dist_km') || 0);
  function showBest() {
    if (el.best) el.best.textContent = fmtKm(best);
  }
  showBest();

  // --------------------------------------------------------------- joystick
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

  // ---------------------------------------------------------------- audio
  const audio = { ctx: null, master: null, noise: null, gain: null, on: true };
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

    // waves: filtered noise, slowly breathed
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      d[i] = last * 3.2;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 520;
    bp.Q.value = 0.6;
    const g = ctx.createGain();
    g.gain.value = 0.20;
    src.connect(bp); bp.connect(g); g.connect(master);
    src.start();
    audio.noise = { gain: g, bp, src };
  }
  function toggleSound() {
    audio.on = !audio.on;
    $('soundBtn').textContent = audio.on ? '🔊' : '🔇';
    if (audio.master) audio.master.gain.value = audio.on ? 0.5 : 0;
    toast(audio.on ? 'الصوت مفعّل' : 'الصوت مكتوم');
  }

  // -------------------------------------------------------------- controls
  let tilt = null;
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

    $('startBtn').addEventListener('click', start);
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', () => setTimeout(onResize, 250));
    document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
    $('resumeBtn').addEventListener('click', resume);
    $('newBtn').addEventListener('click', () => { pause(false); reset(); });
    $('soundBtn').addEventListener('click', toggleSound);
    $('pauseBtn').addEventListener('click', () => togglePause());
  }

  // ------------------------------------------------------------ game state
  let state = 'splash'; // splash | playing | paused
  let hintTimer = 0;

  function start() {
    el.splash.classList.add('hide');
    state = 'playing';
    initAudio();
    if (audio.ctx && audio.ctx.state === 'suspended') audio.ctx.resume();
    showHint(true);
    hintTimer = 6;
    toast('ماء فقط، بمدى الشمس 🌊', 2600);
  }
  function reset() {
    view.x = 0; view.z = 0; view.y = 6; view.angle = Math.PI;
    view.speed = 0; view.distance = 0; view.milestone = 0; view.edgeWarned = false;
    camera.position.set(0, 6, 14);
    el.splash.classList.remove('hide');
    el.pause.classList.remove('show');
    showHint(false);
    state = 'splash';
  }
  function pause(showOverlay) {
    if (state !== 'playing') return;
    state = 'paused';
    if (showOverlay !== false) el.pause.classList.add('show');
    if (el.pauseScore) {
      const toEdge = Math.max(0, SUN_RADIUS_KM - Math.hypot(view.x, view.z));
      el.pauseScore.innerHTML =
        'تحركت <b style="color:#7ef0ff">' + fmtKm(view.distance) + '</b> · أقصى مسافة ' + fmtKm(best) +
        '<br><span style="opacity:.75;font-size:12px">قطر الماء ' + fmtKm(SUN_DIAMETER_KM) +
        ' (بحجم الشمس) · يبقى ' + fmtKm(toEdge) + ' إلى الحدود</span>';
    }
  }
  function resume() {
    if (state !== 'paused') return;
    state = 'playing';
    el.pause.classList.remove('show');
    if (audio.ctx) audio.ctx.resume();
  }
  function togglePause() {
    if (state === 'playing') pause();
    else if (state === 'paused') resume();
  }

  // ---------------------------------------------------------------- minimap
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

  // ----------------------------------------------------------------- update
  let hudT = 0;
  function update(dt, t) {
    // steering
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
    const target = throttle * (view.maxSpeed * (1 + boost * 0.7));
    view.speed = lerp(view.speed, target, 1 - Math.pow(0.02, dt));
    if (throttle === 0) view.speed = lerp(view.speed, 0, 1 - Math.pow(0.28, dt));

    const steerPower = 0.55 + Math.min(Math.abs(view.speed) / view.maxSpeed, 1.2) * 1.45;
    view.angle += steer * steerPower * dt * (view.speed < -0.4 ? -1 : 1);

    // move the viewpoint (it is the camera that roams, nothing else exists)
    const fx = Math.sin(view.angle), fz = Math.cos(view.angle);
    const step = view.speed * dt;
    view.x += fx * step;
    view.z += fz * step;
    view.distance += Math.abs(step);

    // boundary of the sun-sized ocean
    const r = Math.hypot(view.x, view.z);
    if (r > SUN_RADIUS_KM) {
      const k = SUN_RADIUS_KM / r;
      view.x *= k; view.z *= k; view.speed *= 0.4;
      if (!view.edgeWarned) {
        view.edgeWarned = true;
        toast('حدود الماء — بعرض الشمس ☀️', 3000);
      }
    } else if (r < SUN_RADIUS_KM - 20000) {
      view.edgeWarned = false;
    }

    // keep the water patch centred under the camera so it never ends
    sea.position.x = Math.round(view.x / 25) * 25;
    sea.position.z = Math.round(view.z / 25) * 25;
    updateSea(t);
    foam.position.set(sea.position.x, 0, sea.position.z);
    foam.rotation.y = Math.sin(t * 0.05) * 0.04;
    foamMat.opacity = 0.55 + Math.sin(t * 1.7) * 0.12;

    // eye glides just above the swell, looking into the distance
    const targetY = view.height + wave(view.x, view.z, t) * 0.9;
    view.y = lerp(view.y, targetY, 1 - Math.pow(0.02, dt));
    camera.position.set(view.x, view.y, view.z);
    camera.lookAt(
      view.x + fx * 60,
      view.y - 2.2 + Math.sin(t * 0.7) * 0.3,
      view.z + fz * 60
    );
    camera.fov = lerp(camera.fov, 62 + Math.min(Math.abs(view.speed) / view.maxSpeed, 1.4) * 8, 1 - Math.pow(0.08, dt));
    camera.updateProjectionMatrix();

    sky.position.set(camera.position.x, 0, camera.position.z);
    sunHalo.position.copy(sky.position).add(
      new THREE.Vector3().copy(sun.position).normalize().multiplyScalar(620)
    );

    // waves get louder with speed
    if (audio.noise) {
      const s01 = Math.min(Math.abs(view.speed) / view.maxSpeed, 1.4);
      audio.noise.gain.gain.value = 0.16 + s01 * 0.14;
      audio.noise.bp.frequency.value = 420 + s01 * 380;
    }

    // ---- HUD
    hudT += dt;
    if (hudT > 0.1) {
      hudT = 0;
      el.speed.textContent = Math.round(Math.abs(view.speed)).toLocaleString('en-US');
      el.speedBar.style.width = Math.min(100, (Math.abs(view.speed) / (view.maxSpeed * 1.7)) * 100) + '%';
      const km = Math.round(view.distance);
      el.dist.textContent = km >= 1e6 ? (km / 1e6).toFixed(2) + ' مليون' : km.toLocaleString('en-US');
      if (view.distance > best) {
        best = view.distance;
        localStorage.setItem('seaworld_best_dist_km', String(Math.round(best)));
        showBest();
      }
      if (view.distance >= (view.milestone + 1) * MILESTONE_KM) {
        view.milestone = Math.floor(view.distance / MILESTONE_KM);
        const pct = ((view.distance / SUN_CIRCUM_KM) * 100).toFixed(1);
        toast(fmtKm(view.milestone * MILESTONE_KM) + ' — ' + pct + '% من محيط الشمس', 2200);
      }
      const heading = Math.atan2(Math.sin(view.angle), -Math.cos(view.angle));
      el.dial.style.setProperty('--rot', `${(-heading * 180) / Math.PI}deg`);
    }

    if (hintTimer > 0) {
      hintTimer -= dt;
      if (hintTimer <= 0) showHint(false);
    }
    drawMap(t);
  }

  // ------------------------------------------------------------------- loop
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
  function idleCamera(t) {
    // slow drift on the title screen: just water moving by
    camera.position.set(Math.sin(t * 0.05) * 4, 5.5 + Math.sin(t * 0.4) * 0.6, 12 + Math.cos(t * 0.06) * 4);
    camera.lookAt(Math.sin(t * 0.05) * 8, 1.4, -40);
  }
  function frame(now) {
    requestAnimationFrame(frame);
    let dt = (now - last) / 1000;
    last = now;
    if (dt > 0.1) dt = 0.1;
    if (state !== 'playing') {
      elapsed += dt * 0.5;
      const px = Math.sin(elapsed * 0.05) * 4, pz = 12 + Math.cos(elapsed * 0.06) * 4;
      sea.position.x = Math.round(px / 25) * 25;
      sea.position.z = Math.round(pz / 25) * 25;
      updateSea(elapsed);
      foam.position.set(sea.position.x, 0, sea.position.z);
      idleCamera(elapsed);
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

  // ---------------------------------------------------------------- resize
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

  // ------------------------------------------------------------------ boot
  setupControls();
  onResize();
  sea.position.set(0, 0, 0);
  updateSea(0);
  drawMap(0);
  requestAnimationFrame(frame);

  window.SeaWorld = { view, scene, camera, renderer, reset };
})();
