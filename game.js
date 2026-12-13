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
  // Colours in this file are authored the way they should look on screen (sRGB,
  // the values an artist picks). With ColorManagement enabled, THREE.Color would
  // silently convert them to linear, which is right for the renderer's pipeline
  // but wrong for a shader that outputs linear light itself — 0.012 would arrive
  // as 0.0009, i.e. black. hexSRGB keeps the authored numbers.
  function hexSRGB(hex) {
    const h = hex.replace('#', '');
    return new THREE.Color(
      parseInt(h.slice(0, 2), 16) / 255,
      parseInt(h.slice(2, 4), 16) / 255,
      parseInt(h.slice(4, 6), 16) / 255
    );
  }
  const srgbToLinear = (c) => (c < 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const lin2srgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
  function colorToLinear(col) {
    return new THREE.Color(srgbToLinear(col.r), srgbToLinear(col.g), srgbToLinear(col.b));
  }
  // THREE.ColorManagement converts on construction, so round-trip to recover the
  // authored sRGB numbers before linearising them exactly once.
  function colorSRGBToLinear(col) {
    return colorToLinear(new THREE.Color(lin2srgb(col.r), lin2srgb(col.g), lin2srgb(col.b)));
  }

  // ------------------------------------------------------------- world scale
  // ONE WORLD UNIT = ONE METRE. Nothing is compressed: the eye sits 1.8 m above
  // the swell, waves are 1-2 m tall, and the ocean really is 1,392,700 km wide
  // (1.3927e9 m). The camera always stays at the local origin and the water is
  // rebuilt around it, so metres stay exact from the surface to 100,000 km down.
  const KM = 1000;                                  // metres in a kilometre
  const SUN_DIAMETER_KM = 1392700;
  const SUN_DIAMETER_M = SUN_DIAMETER_KM * KM;      // 1,392,700,000 m
  const SUN_RADIUS_M = SUN_DIAMETER_M / 2;          // 696,350,000 m
  const SUN_CIRCUM_M = Math.PI * SUN_DIAMETER_M;    // ~4.37 billion m
  const EYE_HEIGHT = 1.8;                           // metres above the swell
  // distance ladder: a toast at each of these metres travelled
  const DIST_STEPS = [1000, 10000, 100000, 1000000, 10000000, 100000000, 1000000000];
  const G = 9.81;                                   // gravity: real wave speeds

  // metres -> readable length, in metres / kilometres / million km
  function fmtLen(m) {
    const a = Math.abs(m);
    if (a >= 1e9) return (m / 1e9).toFixed(2) + ' مليون كم';
    if (a >= 1e6) return (m / KM).toLocaleString('en-US', { maximumFractionDigits: 0 }) + ' كم';
    if (a >= 1000) return (m / KM).toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' كم';
    return Math.round(m).toLocaleString('en-US') + ' م';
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
  // the post chain tone-maps and sRGB-encodes in one place, so the scene pass
  // writes linear light into a half-float target
  // the post pass reads display-referred colours and writes them straight out
  if ('outputEncoding' in renderer) renderer.outputEncoding = THREE.LinearEncoding;
  renderer.shadowMap.enabled = false;

  // surface GLSL problems loudly instead of rendering a blank surface
  window.__shaderErrors = [];
  if (!renderer.debug) renderer.debug = {};
  renderer.debug.checkShaderErrors = true;
  const onShaderError = (gl, program, vs, fs, msg) => {
    const text = String(msg || 'shader error');
    window.__shaderErrors.push(text);
    console.error('[sea shader]', text);
    const box = document.getElementById('shaderError');
    if (box) {
      box.style.display = 'block';
      box.textContent = 'خطأ في شادر الماء — ' + text.slice(0, 220);
    }
  };
  if (renderer.debug.onShaderError !== undefined) renderer.debug.onShaderError = onShaderError;

  const scene = new THREE.Scene();
  const HORIZON = new THREE.Color('#bfe6f2');
  scene.background = HORIZON.clone();
  scene.fog = new THREE.Fog(HORIZON.clone(), 600, 9000);

  // near/far in metres: 12 cm in front of the eye out to the haze at 30 km
  const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.12, 30000);
  camera.position.set(0, 0, 0);   // the eye is the origin of the rendered world

  // ---------------------------------------------------------------- light
  const SUN_DIR = new THREE.Vector3(-0.62, 0.55, -0.44).normalize();
  scene.add(new THREE.HemisphereLight(0xdff6ff, 0x1c5d78, 0.95));
  const sun = new THREE.DirectionalLight(0xfff3d6, 1.3);
  sun.position.copy(SUN_DIR).multiplyScalar(8000);
  scene.add(sun);
  // the sun itself, drawn at its real angular size seen from Earth (~0.53°):
  // 185 m across at 20 km, which is exactly 0.53 degrees of sky
  const sunHalo = new THREE.Mesh(
    new THREE.SphereGeometry(92.5, 20, 12),
    new THREE.MeshBasicMaterial({ color: 0xfff7da, fog: false })
  );
  sunHalo.position.copy(SUN_DIR).multiplyScalar(20000);
  scene.add(sunHalo);
  // faint glow disc around the sun so the water's reflection has something to match
  const sunGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: (function () {
      const c = document.createElement('canvas');
      c.width = c.height = 128;
      const g = c.getContext('2d');
      const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      grd.addColorStop(0, 'rgba(255,246,214,0.95)');
      grd.addColorStop(0.25, 'rgba(255,232,170,0.45)');
      grd.addColorStop(1, 'rgba(255,220,150,0)');
      g.fillStyle = grd;
      g.fillRect(0, 0, 128, 128);
      return new THREE.CanvasTexture(c);
    })(),
    transparent: true, depthWrite: false, fog: false,
    blending: THREE.AdditiveBlending,
  }));
  sunGlow.scale.setScalar(1600);
  scene.add(sunGlow);

  // ------------------------------------------------------------------- sky
  const skyGLSL = `
    vec3 skyColor(vec3 dir){
      dir = normalize(dir);
      float h = clamp(dir.y * 0.5 + 0.5, 0.0, 1.0);
      // zenith (deep blue) -> horizon (pale, hazy) with a warm band near the sun
      vec3 zenith  = vec3(0.086, 0.337, 0.612);
      vec3 mid     = vec3(0.365, 0.647, 0.831);
      vec3 horizon = vec3(0.729, 0.867, 0.918);
      vec3 col = mix(horizon, mid, smoothstep(0.5, 0.75, h));
      col = mix(col, zenith, smoothstep(0.72, 1.0, h));
      float s = max(dot(dir, uSunDir), 0.0);
      // warm haze around the sun, then the disc, then a soft bloom
      col += vec3(1.0, 0.86, 0.63) * pow(s, 6.0) * 0.30;
      col += vec3(1.0, 0.93, 0.76) * pow(s, 60.0) * 0.55;
      col += vec3(1.0, 0.97, 0.90) * pow(s, 900.0) * 4.0;
      return col;
    }`;

  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uSunDir: { value: SUN_DIR.clone() },
    },
    vertexShader: `
      varying vec3 vDir;
      void main(){
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
      }`,
    fragmentShader: `
      precision highp float;
      uniform vec3 uSunDir;
      varying vec3 vDir;
      ${skyGLSL}
      void main(){
        vec3 col = skyColor(normalize(vDir));
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(28000, 24, 16), skyMat);
  sky.frustumCulled = false;
  scene.add(sky);

  // where the sun's rays go once they cross the surface (Snell, air -> water)
  const SUN_LOCAL = SUN_DIR.clone().normalize();
  {
    const n = 1.0 / 1.333;
    const cosi = Math.abs(SUN_LOCAL.y);
    const k = 1 - n * n * (1 - cosi * cosi);
    const cost = Math.sqrt(Math.max(k, 0));
    SUN_LOCAL.set(SUN_LOCAL.x * n, -cost, SUN_LOCAL.z * n);   // travelling downward
  }

  // --------------------------------------------------------------- textures
  function makeWaterTextures() {
    const N = 256;
    const canvasN = document.createElement('canvas');
    canvasN.width = canvasN.height = N;
    const gN = canvasN.getContext('2d');
    const imgN = gN.createImageData(N, N);

    const canvasF = document.createElement('canvas');
    canvasF.width = canvasF.height = N;
    const gF = canvasF.getContext('2d');
    const imgF = gF.createImageData(N, N);

    let seed = 1337;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    // ripples, not swells: high tile frequencies with falling amplitude, which is
    // what a real sea surface looks like at arm's length
    const wavesDef = [];
    const freqs = [[3, 5], [5, 8], [8, 11], [11, 6], [7, 13], [13, 9], [16, 14], [19, 17], [23, 20], [29, 26]];
    for (let i = 0; i < freqs.length; i++) {
      wavesDef.push({
        fx: freqs[i][0],
        fy: freqs[i][1],
        ph: rnd() * TAU,
        amp: 0.95 / (1 + i * 0.75),        // steep falloff: fine chop stays subtle
      });
    }
    const heightAt = (u, v) => {
      let h = 0;
      for (let i = 0; i < wavesDef.length; i++) {
        const w = wavesDef[i];
        h += w.amp * Math.sin(TAU * (w.fx * u + w.fy * v) + w.ph);
      }
      // sharper crests: push the field through a soft ridge function
      return h + 0.45 * Math.sin(h * 2.3);
    };
    const e = 1 / N;
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const u = x / N, v = y / N;
        const hL = heightAt(u - e, v), hR = heightAt(u + e, v);
        const hD = heightAt(u, v - e), hU = heightAt(u, v + e);
        // amplify the slope so the ripples actually show at a distance
        const K = 3.2;      // slope scale (9 pushed the map into noise)
        const nx = -(hR - hL) * K;
        const nz = -(hU - hD) * K;
        const len = Math.hypot(nx, 1, nz) || 1;
        const i4 = (y * N + x) * 4;
        imgN.data[i4] = clamp((nx / len) * 0.5 + 0.5, 0, 1) * 255;
        imgN.data[i4 + 1] = clamp((nz / len) * 0.5 + 0.5, 0, 1) * 255;
        imgN.data[i4 + 2] = 255;
        imgN.data[i4 + 3] = 255;

        const blobs = Math.sin(TAU * (3 * u + 2 * v)) * Math.sin(TAU * (2 * u - 3 * v));
        const hash = Math.abs(Math.sin((x * 12.9898 + y * 78.233) * 0.017));
        const f = clamp((blobs * 0.5 + 0.5) * 0.8 + hash * 0.5 - 0.42, 0, 1);
        imgF.data[i4] = 255;
        imgF.data[i4 + 1] = 255;
        imgF.data[i4 + 2] = 255;
        imgF.data[i4 + 3] = Math.pow(f, 1.7) * 255;
      }
    }
    gN.putImageData(imgN, 0, 0);
    gF.putImageData(imgF, 0, 0);

    const nTex = new THREE.CanvasTexture(canvasN);
    nTex.wrapS = nTex.wrapT = THREE.RepeatWrapping;
    const fTex = new THREE.CanvasTexture(canvasF);
    fTex.wrapS = fTex.wrapT = THREE.RepeatWrapping;
    return { normalMap: nTex, foamMap: fTex };
  }
  const waterTex = makeWaterTextures();


  // -------------------------------------------------------------- caustics
  // two crossing voronoi-ish cells, baked once, scrolled and multiplied
  function makeCausticTexture(size) {
    const N = size || 256;
    const c = document.createElement('canvas');
    c.width = c.height = N;
    const g = c.getContext('2d');
    const img = g.createImageData(N, N);
    // jittered lattice points
    const P = [];
    const G2 = 8;
    const cell = N / G2;
    let seed = 20260101;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let j = 0; j < G2; j++) for (let i = 0; i < G2; i++) {
      P.push({ x: (i + 0.15 + rnd() * 0.7) * cell, y: (j + 0.15 + rnd() * 0.7) * cell });
    }
    const wrapDist = (x, y, p) => {
      let dx = Math.abs(x - p.x); if (dx > N / 2) dx = N - dx;
      let dy = Math.abs(y - p.y); if (dy > N / 2) dy = N - dy;
      return Math.hypot(dx, dy);
    };
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        // distance to the two nearest sites: ridges form where they meet
        let d1 = 1e9, d2 = 1e9;
        for (let k = 0; k < P.length; k++) {
          const d = wrapDist(x, y, P[k]);
          if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
        }
        const edge = (d2 - d1);                       // 0 on the cell boundaries
        const ridge = Math.pow(1 - Math.min(edge / (cell * 0.55), 1), 2.6);
        const i4 = (y * N + x) * 4;
        const v = Math.min(255, ridge * 255 + 12);
        img.data[i4] = img.data[i4 + 1] = img.data[i4 + 2] = v;
        img.data[i4 + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    return tex;
  }
  const causticTex = makeCausticTexture(256);



  // ------------------------------------------------------------------- sea
  // One water patch of 44 km x 44 km in real metres, 200 x 200 quads (220 m per
  // quad near the eye). It is re-centred on the eye every frame and its vertices
  // are shaped so that a 30 km view never shows its edge: heights are multiplied
  // by an edge mask, and polar tiles stretch the far ring out to 22 km.
  // the original sea patch: 1100 m across, 128 x 128 quads (8.6 m each).
  // That density is what made the first surface look alive, so it comes back.
  const SEA_SIZE = 1100;
  // The original used 128 quads over 1100 m (8.6 m each) because its lens sat
  // 6 m up and the mesh was decoration. Here the lens is at 1.8 m, so the water
  // 2..10 m away - half the screen - lands on 2..4 quads and reads as a flat
  // sheet however good the shader is. Tessellation is therefore matched to the
  // eye height: weak devices keep v3's density, phones with headroom push the
  // inner rings down to ~1 m. Nothing else about the look depends on this.
  const SEA_SEG = (function () {
    if (typeof navigator === 'undefined') return 128;
    const he = (navigator.hardwareConcurrency || 4);
    const coarse = (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
    if (he >= 8) return 320;
    if (he >= 6) return 256;
    if (coarse) return 128;
    return 192;
  })();
  const seaGeo = new THREE.PlaneGeometry(SEA_SIZE, SEA_SIZE, SEA_SEG, SEA_SEG);
  seaGeo.rotateX(-Math.PI / 2);
  {
    const pos = seaGeo.attributes.position;
    const uvAttr = seaGeo.attributes.uv;
    const mask = new Float32Array(pos.count);
    const HALF = SEA_SIZE / 2;
    for (let i = 0; i < pos.count; i++) {
      const u = uvAttr.getX(i) * 2 - 1;            // -1 .. 1 across the patch
      const v = uvAttr.getY(i) * 2 - 1;
      // power warp: vertices crowd around the eye (metre-scale detail) and thin
      // out toward the rim, where the 220 m quads are hidden by haze anyway
      const wx = Math.sign(u) * Math.pow(Math.abs(u), 1.6);
      const wz = Math.sign(v) * Math.pow(Math.abs(v), 1.6);
      const e = Math.max(Math.abs(wx), Math.abs(wz));   // 0 centre -> 1 rim
      mask[i] = 1 - Math.pow(e, 6);                     // waves flatten at the rim
      const k = 1 + 0.9 * Math.pow(e, 6);               // rim stretches to ~1.9 km
      pos.setX(i, wx * HALF * k);
      pos.setZ(i, wz * HALF * k);
    }
    seaGeo.setAttribute('aMask', new THREE.BufferAttribute(mask, 1));
    seaGeo.computeBoundingSphere();
  }

  // ---- real deep-water waves: dispersion gives each swell its true speed
  // wavelength (m), amplitude (m), direction, phase
  const WAVES = [
    { len: 210, amp: 1.15, dir: [0.9394, 0.3430], ph: 0.0 },
    { len: 118, amp: 0.72, dir: [0.1205, 0.9927], ph: 1.7 },
    { len: 64, amp: 0.36, dir: [-0.8317, 0.5552], ph: 3.1 },
    { len: 31, amp: 0.17, dir: [0.6594, -0.7518], ph: 5.2 },
    { len: 16, amp: 0.075, dir: [-0.2419, -0.9703], ph: 2.3 },
  ];
  for (const w of WAVES) {
    w.k = (Math.PI * 2) / w.len;                   // rad / m
    w.omega = Math.sqrt(G * w.k);                  // deep-water dispersion, rad/s
    w.d = [w.dir[0] / Math.hypot(w.dir[0], w.dir[1]), w.dir[1] / Math.hypot(w.dir[0], w.dir[1])];
    w.slope = w.amp * w.k;                         // steepness, kept under ~0.06 each
  }
  // The GPU and the CPU must see the same ocean: the mesh is evaluated here in
  // float64 from this table, and the shader reads the very same numbers, so the
  // swell under the eye is exactly the swell that carries the eye.
  const SWELL_GLSL = WAVES.map(w =>
    `  { float ph = ${w.k.toFixed(9)} * dot(vec2(${w.d[0].toFixed(9)}, ${w.d[1].toFixed(9)}), p) - ${w.omega.toFixed(9)} * uTime + ${w.ph.toFixed(4)};\n` +
    `    h += ${w.amp.toFixed(6)} * sin(ph); grad += ${(w.amp * w.k).toFixed(9)} * vec2(${w.d[0].toFixed(9)}, ${w.d[1].toFixed(9)}) * cos(ph); }`
  ).join('\n');
  // same table compiled for the CPU (the eye height uses it every frame)
  const SWELL_CPU = WAVES.map(w => ({ k: w.k, a: w.amp, d: w.d, om: w.omega, ph: w.ph }));

  const seaMat = new THREE.ShaderMaterial({
    fog: false,
    side: THREE.DoubleSide,     // the underside is visible from below the surface
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: SUN_DIR.clone() },
      uCamPos: { value: new THREE.Vector3() },
      uHorizon: { value: colorSRGBToLinear(hexSRGB('#d3ecf3')) },
      uDeep: { value: colorSRGBToLinear(hexSRGB('#03293e')) },
      uShallow: { value: colorSRGBToLinear(hexSRGB('#0d6f86')) },
      uCrest: { value: colorSRGBToLinear(hexSRGB('#7fd8de')) },
      // 120..340 of the original 1100 m patch -> 12..34 m looks too close,
      // so 60..300 m keeps the same haze share without hiding the swell
      uFogNear: { value: 60 },
      uFogFar: { value: 300 },
      uNormalMap: { value: waterTex.normalMap },
      uFoamMap: { value: waterTex.foamMap },
      uDetail: { value: 1 },
      // --- kept for the surrounding engine (metre world, diving, post pass) ---
      uEye: { value: new THREE.Vector3() },
      uDrop: { value: 1.8 },
      uPhA: { value: new THREE.Vector4(0, 0, 0, 0) },
      uPhB: { value: 0 },
      uUv: { value: new THREE.Vector2(0, 0) },
      uWorld0: { value: new THREE.Vector3(0, 0, 0) },   // chunk origin, for lighting
      uUnder: { value: 0 },
      uDepthM: { value: 0 },
      uSunLocal: { value: new THREE.Vector3(-0.62, -0.55, -0.44).normalize() },
      uHazeTop: { value: colorSRGBToLinear(hexSRGB('#2f9fb4')) },
      uHazeBottom: { value: colorSRGBToLinear(hexSRGB('#04202f')) },
      uHazeAmount: { value: 0 },
      uCaustic: { value: causticTex },
    },
    vertexShader: `
      uniform float uTime;
      varying vec3 vWorld;
      varying vec3 vNrm;
      varying vec2 vUv;
      varying float vCrest;
      varying float vFogDepth;
      varying float vDist;

      uniform vec3 uEye;
      uniform vec2 uUv;
      uniform vec3 uWorld0;

      void main(){
        // the eye is the render origin; uEye carries where we are inside the
        // current 64 km chunk, so the original swell math still sees world metres
        vec2 p = position.xz + uEye.xz;      // chunk-space metres, exact

        // long swells, straight from the shared WAVES table (see JS side)
        {
${SWELL_GLSL}
        }

        // mid-band ripples (1..4 m): these the mesh can still resolve, and they
        // are what gives the inside of a swell its shape before the per-pixel
        // capillaries take over
        {
          float dd = length(position.xz);
          float band = 1.0 - smoothstep(90.0, 260.0, dd);
          if (band > 0.0) {
            vec2 q = p;
            float k = 2.1;
            float amp = 0.013 * band;
            float ph = k * dot(vec2(0.83, 0.56), q) - sqrt(9.81 * k) * 0.9 * uTime + 1.3;
            h += amp * sin(ph);
            grad += amp * k * vec2(0.83, 0.56) * cos(ph);
            k = 4.3;
            amp = 0.008 * band;
            ph = k * dot(vec2(-0.42, 0.91), q) - sqrt(9.81 * k) * 0.9 * uTime + 4.1;
            h += amp * sin(ph);
            grad += amp * k * vec2(-0.42, 0.91) * cos(ph);
          }
        }

        vec3 n = normalize(vec3(-grad.x, 1.0, -grad.y));
        // ripple detail folded into the normal (cheap and stable)
        vec2 rp = p * 0.11;
        vec2 rip = vec2(
          sin(rp.x * 1.7 + uTime * 1.6) + sin(rp.y * 2.3 - uTime * 1.1),
          cos(rp.y * 1.9 + uTime * 1.3) + sin((rp.x - rp.y) * 2.7 + uTime * 0.8)
        ) * 0.12;
        n = normalize(vec3(n.x + rip.x, n.y, n.z + rip.y));

        vec3 wp = vec3(position.x, h - uDrop, position.z);   // relative to the eye
        vNrm = n;
        // world metres: the patch is at the origin, so p is chunk-space; add the
        // chunk origin to get absolute metres for lighting and the sun lane
        vWorld = vec3(p.x + uWorld0.x, h, p.y + uWorld0.z);
        vUv = p * 0.035 + uUv;               // texture phase carried between chunks
        // crest fraction, normalised to THIS ocean: the table sums to ~2.5 m, so
        // the old (h + 0.34) * 0.95 curve (written for v3's 1.2 m swells) pinned
        // at 1.0 most of the time and turned the whole sea into foam
        float hNorm = h / 2.5;
        vCrest = clamp(hNorm * 0.5 + 0.5, 0.0, 1.0);
        vDist = length(position.xz);
        vFogDepth = length(wp);              // metres from the eye
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: `
      precision highp float;
      uniform vec3 uSunDir;
      uniform vec3 uCamPos;
      uniform vec3 uHorizon;
      uniform vec3 uDeep;
      uniform vec3 uShallow;
      uniform vec3 uCrest;
      uniform float uTime;
      uniform float uFogNear;
      uniform float uFogFar;
      uniform float uUnder;
      uniform float uDepthM;
      uniform vec3 uSunLocal;
      uniform vec3 uHazeTop;
      uniform vec3 uHazeBottom;
      uniform float uHazeAmount;
      uniform sampler2D uCaustic;
      uniform sampler2D uNormalMap;
      uniform sampler2D uFoamMap;
      uniform float uDetail;

      varying vec3 vWorld;
      varying vec3 vNrm;
      varying vec2 vUv;
      varying float vCrest;
      varying float vFogDepth;

      ${skyGLSL}

      float hash(vec2 p){
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }

      void main(){
        // vWorld is world metres now; the eye sits uDrop/p above it, so the true
        // view vector is the world position minus the eye, normalised
        vec3 V = normalize(uCamPos - vWorld);
        // (uCamPos is the eye in world metres, so all angle maths below is exact)

        // detail normals: two scrolling layers of the baked normal map
        // A 256-texel tile is 28.6 m across (vUv = p * 0.035): at arm's length
        // that is ~0.09 px per texel, so the water under the lens was one
        // magnified blob - the "no detail at all" being reported. Four layers at
        // fixed scales (1.3x .. 23x, i.e. 22 m down to 1.24 m tiles) fill the
        // near field; each layer is rotated to its own angle so the layers do
        // not beat against each other into rings, and so tiling is not visible.
        vec2 uvA = vUv * 1.3;
        vec2 uvB = mat2(0.4540, 0.8910, -0.8910, 0.4540) * (vUv * 3.4);    // 63 deg
        vec2 uvC = mat2(0.7660, -0.6428, 0.6428, 0.7660) * (vUv * 9.7);    // -40 deg
        vec2 uvD = mat2(0.1736, 0.9848, -0.9848, 0.1736) * (vUv * 23.0);   // 80 deg
        vec3 n1 = texture2D(uNormalMap, uvA + vec2(uTime * 0.010, -uTime * 0.008)).rgb * 2.0 - 1.0;
        vec3 n2 = texture2D(uNormalMap, uvB - vec2(uTime * 0.016, 0.005 * uTime)).rgb * 2.0 - 1.0;
        vec3 n3 = texture2D(uNormalMap, uvC + vec2(-uTime * 0.031, uTime * 0.022)).rgb * 2.0 - 1.0;
        vec3 n4 = texture2D(uNormalMap, uvD - vec2(uTime * 0.062, -uTime * 0.047)).rgb * 2.0 - 1.0;
        float near3 = 1.0 - smoothstep(12.0, 70.0, vDist);
        float near4 = 1.0 - smoothstep(4.0, 26.0, vDist);
        // weights fall with each finer layer: the small scales must add sparkle,
        // not swamp the swell shape (four equal layers read as crinkled foil)
        vec3 detail = vec3(
          n1.x + n2.x * 0.45 + n3.x * 0.26 * near3 + n4.x * 0.16 * near4,
          0.0,
          n1.y + n2.y * 0.45 + n3.y * 0.26 * near3 + n4.y * 0.16 * near4
        ) * uDetail;
        float sp = 0.0;

        float detailFade = 1.0 - smoothstep(30.0, 300.0, vFogDepth);
        vec3 N = normalize(normalize(vNrm) + detail * 0.85 * detailFade);
        if (!gl_FrontFacing) N = -N;

        // ---------- seen from below: the same surface, read as its underside
        if (!gl_FrontFacing) {
          vec3 D = -V;                                   // eye -> surface, up
          vec3 Nup = -N;
          float cosi = clamp(dot(D, Nup), 0.0, 1.0);
          const float ETA = 1.333;
          float critCos = sqrt(1.0 - 1.0 / (ETA * ETA));
          float win = smoothstep(critCos - 0.03, critCos + 0.012, cosi);
          vec3 skyDir = refract(D, N, 1.0 / ETA);
          if (dot(skyDir, skyDir) < 0.01) skyDir = Nup;
          // sky seen through the window: horizon haze near the rim, paler zenith
          float zen = clamp(skyDir.y, 0.0, 1.0);
          vec3 sky = mix(uHorizon, uCrest, zen * 0.55) * (0.72 + 0.30 * zen);
          float sunDot = max(dot(skyDir, uSunDir), 0.0);
          sky += vec3(1.0, 0.96, 0.84) * (pow(sunDot, 2400.0) * 9.0 + pow(sunDot, 26.0) * 0.3);
          float dep = clamp(uDepthM, 0.0, 2.0e4);
          float pathLen = min(dep / max(cosi, 0.10), 6.0e3);
          vec3 T = exp(-vec3(1.0 / 22.0, 1.0 / 62.0, 1.0 / 130.0) * pathLen);
          float cosT = clamp(dot(V, uSunLocal), -1.0, 1.0);
          float g = 0.78;
          float hg = (1.0 - g * g) / pow(max(1.0 + g * g - 2.0 * g * cosT, 1e-3), 1.5);
          float phase = clamp(hg * 0.25, 0.06, 1.8);
          vec3 inScatter = vec3(0.055, 0.215, 0.275) * exp(-dep / 75.0) * phase;
          inScatter += vec3(0.008, 0.038, 0.055) * exp(-dep / 220.0);
          vec2 cUv = vUv * 1.6 + uSunLocal.xz * clamp(dep * 0.02, 0.0, 1.0) * 0.9;
          float c1 = texture2D(uCaustic, cUv + vec2(0.013 * uTime, 0.008 * uTime)).r;
          float c2 = texture2D(uCaustic, cUv * 1.7 - vec2(0.009 * uTime, 0.014 * uTime)).r;
          float caus = pow(clamp(c1 * c2 * 1.8, 0.0, 1.0), 1.25) * exp(-dep / 55.0) * win;
          vec3 deep = vec3(0.008, 0.048, 0.070);
          vec3 colU = mix(deep, sky, win) * T + inScatter * (1.0 - T);
          colU += vec3(0.62, 0.95, 0.98) * caus * 0.55;
          float gz = 1.0 - clamp(abs(V.y) * 6.0, 0.0, 1.0);
          vec3 hazeCol = mix(uHazeBottom, uHazeTop, 0.55);
          colU = mix(colU, hazeCol, smoothstep(0.55, 1.0, gz) * (0.55 + 0.45 * uHazeAmount));
          gl_FragColor = vec4(clamp(colU, 0.0, 1.0), 1.0);
          return;
        }

        float NdV = clamp(dot(N, V), 0.0, 1.0);
        float fres = clamp(0.02 + 0.98 * pow(1.0 - NdV, 5.0), 0.0, 1.0);

        vec3 R = reflect(-V, N);
        R.y = abs(R.y) + 0.015;
        vec3 skyRefl = skyColor(R);

        float sunUp = smoothstep(-0.05, 0.18, uSunDir.y);

        // water body + light scattering in the crests
        float depthT = clamp(vCrest * 0.85 + 0.10, 0.0, 1.0);
        vec3 body = mix(uDeep, uShallow, depthT);
        body += body * max(dot(N, uSunDir), 0.0) * 0.45;
        float backlit = pow(clamp(dot(V, -uSunDir) * 0.5 + 0.5, 0.0, 1.0), 5.0);
        body += uCrest * backlit * vCrest * 0.5;

        vec3 col = mix(body, skyRefl, fres);
        // absorption: right under the eye the water is clearer (darker, saturated)
        col *= mix(0.78, 1.0, smoothstep(8.0, 90.0, vFogDepth));

        // sun glitter: tight core + broad sheen
        vec3 H = normalize(uSunDir + V);
        float ndh = max(dot(N, H), 0.0);
        col += vec3(1.0, 0.95, 0.82) * (pow(ndh, 900.0) * 3.0 + pow(ndh, 90.0) * 0.32) * sunUp;

        // the sun's track on the water: a bright lane aligned with the sun azimuth
        vec3 sunFlat = normalize(vec3(uSunDir.x, 0.0, uSunDir.z));
        vec3 viewFlat = normalize(vec3(-V.x, 0.0, -V.z));
        float lane = pow(max(dot(viewFlat, sunFlat), 0.0), 90.0);
        float laneNoise = 0.55 + 0.45 * sin(vWorld.x * 0.7 + uTime * 1.1) * sin(vWorld.z * 0.6 - uTime * 0.9);
        col += vec3(1.0, 0.94, 0.82) * lane * laneNoise * 0.30 * sunUp;

        // single-pixel sparkles where micro facets catch the sun
        if (uDetail > 0.5) {
          vec2 gp = vWorld.xz * 7.0 + vec2(uTime * 1.3, uTime * 0.9);
          sp = step(0.9975, hash(floor(gp))) * fres * sunUp;
          // a second, finer set right around the lens so the near water glitters
          vec2 gp2 = vWorld.xz * 34.0 + vec2(-uTime * 2.1, uTime * 1.6);
          sp += step(0.9965, hash(floor(gp2))) * fres * sunUp * (1.0 - smoothstep(4.0, 26.0, vDist)) * 1.1;
        }
        col += vec3(1.0, 0.98, 0.92) * sp * 1.5 * mix(detailFade, 1.0, 0.45 * (1.0 - smoothstep(6.0, 60.0, vDist)));

        // foam on the crests, fading out with distance
        float crestFoam = smoothstep(0.70, 0.99, vCrest);
        float fm = texture2D(uFoamMap, vUv * 2.2 + vec2(uTime * 0.008, uTime * 0.004)).a;
        float foam = smoothstep(0.55, 0.9, fm * 0.9 + crestFoam * 0.7);
        float nearFade = 1.0 - smoothstep(25.0, 170.0, vFogDepth);
        col = mix(col, vec3(0.94, 0.985, 1.0), foam * 0.5 * nearFade);

        // aerial perspective into the horizon colour
        col = mix(col, uHorizon, smoothstep(uFogNear, uFogFar, vFogDepth));

        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
      }`,
  });

  const sea = new THREE.Mesh(seaGeo, seaMat);
  sea.frustumCulled = false;
  scene.add(sea);

  // ------------------------------------------------------- floating water patch
  // The ocean is 1.39 billion metres across but a float32 vertex only resolves
  // ~0.5 m out at 30 km, and metres would dissolve into 40 m steps thousands of
  // km from the origin. So the water is cut into 64 km chunks: the shader only
  // ever sees local metres, and each chunk's accumulated wave phase is computed
  // in double precision here and handed over as a uniform. Waves stay exact and
  // seamless from the surface to the far side of a Sun-sized ocean.
  const CHUNK = 65536;                       // 64 km, a power of two
  let chunkI = 0, chunkJ = 0;
  const chunkPhase = new Float64Array(WAVES.length);
  function wavePhaseAt(x, z, t) {
    for (let i = 0; i < WAVES.length; i++) {
      const w = WAVES[i];
      chunkPhase[i] = w.k * (w.d[0] * x + w.d[1] * z) - w.omega * t + w.ph;
    }
  }
  function feedWater(x, z, t) {
    const i = Math.floor(x / CHUNK), j = Math.floor(z / CHUNK);
    if (i !== chunkI || j !== chunkJ) { chunkI = i; chunkJ = j; }
    const ox = i * CHUNK, oz = j * CHUNK;         // metres, exact in doubles
    wavePhaseAt(ox, oz, t);                       // doubles, kept outside the GPU
    const u = seaMat.uniforms;
    u.uEye.value.set(x - ox, 0, z - oz);
    u.uPhA.value.set(chunkPhase[0], chunkPhase[1], chunkPhase[2], chunkPhase[3]);
    u.uPhB.value = chunkPhase[4];
    // keep only the fractional tile: at Sun scale ox*0.035 reaches 24 million,
    // where float32 cannot resolve a texel and the surface would turn to mush
    u.uUv.value.set((ox * 0.035) % 1, (oz * 0.035) % 1);
    if (u.uWorld0) u.uWorld0.value.set(ox, 0, oz);
  }
  // the swell height the eye actually sits on: chunk origin + local offset
  function waterHeightAt(x, z, t) {
    const ox = Math.floor(x / CHUNK) * CHUNK, oz = Math.floor(z / CHUNK) * CHUNK;
    const lx = x - ox, lz = z - oz;
    // no phase bookkeeping: the same float64 expression the shader runs
    let h = 0;
    for (let i = 0; i < SWELL_CPU.length; i++) {
      const w = SWELL_CPU[i];
      h += w.a * Math.sin(w.k * (w.d[0] * lx + w.d[1] * lz) - w.om * t + w.ph);
    }
    // the two mesh-resolved ripple bands, so the eye rides the water it sees
    // (the eye is always at the patch centre, so the distance mask is 1)
    const b1 = 1;
    h += 0.013 * b1 * Math.sin(2.1 * (0.83 * lx + 0.56 * lz) - Math.sqrt(9.81 * 2.1) * 0.9 * t + 1.3);
    h += 0.008 * b1 * Math.sin(4.3 * (-0.42 * lx + 0.91 * lz) - Math.sqrt(9.81 * 4.3) * 0.9 * t + 4.1);
    return h;
  }

  // soft round sprite used by the bubbles
  let bubbleTex = null;
  function makeBubbleTexture() {
    if (bubbleTex) return bubbleTex;
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(32, 32, 1, 32, 32, 31);
    grd.addColorStop(0, 'rgba(255,255,255,0.95)');
    grd.addColorStop(0.55, 'rgba(210,245,255,0.45)');
    grd.addColorStop(0.85, 'rgba(170,235,255,0.18)');
    grd.addColorStop(1, 'rgba(170,235,255,0)');
    g.fillStyle = grd;
    g.beginPath();
    g.arc(32, 32, 31, 0, Math.PI * 2);
    g.fill();
    bubbleTex = new THREE.CanvasTexture(c);
    return bubbleTex;
  }

  // ============================================================= underwater
  // Everything here is what the eye really sees below the surface:
  //  * Snell's window: a ~97 degree cone of sky, total internal reflection outside
  //  * crepuscular light shafts that lean along the refracted sun
  //  * caustics dancing on every lit surface
  //  * wavelength-dependent absorption (red dies in 5 m, blue lasts 100 m)
  //  * marine snow drifting past, bubbles rising, a surface shimmer overhead
  seaMat.uniforms.uSunLocal.value.copy(SUN_LOCAL);
  const underwater = new THREE.Group();
  underwater.visible = false;
  scene.add(underwater);

  // ------------------------------------------------------------------ shafts
  // one instanced mesh of billboards: cheap, and they can really lean with the sun
  const SHAFT_N = 6;
  const shaftTex = (function () {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 256;
    const g = c.getContext('2d');
    // vertical fade: bright just under the surface, gone by the bottom
    const grd = g.createLinearGradient(0, 0, 0, 256);
    grd.addColorStop(0, 'rgba(205,245,255,0.42)');
    grd.addColorStop(0.35, 'rgba(165,232,255,0.20)');
    grd.addColorStop(1, 'rgba(120,200,255,0)');
    // soft horizontal falloff, with a couple of brighter cores per beam
    for (let y = 0; y < 256; y++) {
      for (let x = 0; x < 64; x++) {
        const u = x / 63;
        const edge = Math.pow(Math.sin(u * Math.PI), 2.2);
        const core = 0.65 + 0.35 * Math.cos((u - 0.5) * Math.PI * 5.0);
        const v = y / 255;
        const fade = Math.pow(1 - v, 1.9) * (0.35 + 0.30 * Math.sin(v * 9.0 + u * 3.0));
        g.fillStyle = `rgba(${190 + 40 * u | 0},${240},255,${(edge * core * fade * 0.5).toFixed(3)})`;
        g.fillRect(x, y, 1, 1);
      }
    }
    return new THREE.CanvasTexture(c);
  })();
  const shaftMat = new THREE.MeshBasicMaterial({
    map: shaftTex, transparent: true, opacity: 0.16, depthWrite: false,
    blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
  });
  const shaftGeo = new THREE.PlaneGeometry(1, 1, 1, 1);
  const shaftTilt = new THREE.Group();
  underwater.add(shaftTilt);
  // the beams are parallel to the refracted sun, so the whole fan leans together
  shaftTilt.rotation.z = Math.atan2(SUN_LOCAL.x, -SUN_LOCAL.y) * 0.85;
  shaftTilt.rotation.x = -Math.atan2(SUN_LOCAL.z, -SUN_LOCAL.y) * 0.85;
  const shafts = [];
  for (let i = 0; i < SHAFT_N; i++) {
    const m = new THREE.Mesh(shaftGeo, shaftMat);
    // thin, short beams (0.5-1.6 m wide, 6-14 m long) in a 7-22 m ring around the
    // eye: they read as shafts at a distance instead of a white veil on the lens
    m.scale.set(rand(0.5, 1.6), rand(6, 14), 1);
    const a = (i / SHAFT_N) * TAU + rand(-0.3, 0.3);
    const r = rand(7, 22);
    m.position.set(Math.cos(a) * r, rand(-9, -3), Math.sin(a) * r);
    m.rotation.y = rand(0, TAU);
    m.frustumCulled = false;
    shaftTilt.add(m);
    shafts.push({ m, ph: rand(0, TAU), sp: rand(0.15, 0.45), w: m.scale.x, h: m.scale.y });
  }

  // ------------------------------------------------------------------ motes
  // marine snow: white, size-attenuated points that live right around the eye
  const motes = (function () {
    const N = 420;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(N * 3);
    const data = [];
    for (let i = 0; i < N; i++) {
      const d = {
        x: rand(-16, 16), y: rand(-14, 1), z: rand(-16, 16),
        ph: rand(0, TAU), sp: rand(0.05, 0.35), s: rand(0.02, 0.07),
      };
      data.push(d);
      pos[i * 3] = d.x; pos[i * 3 + 1] = d.y; pos[i * 3 + 2] = d.z;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.045, color: 0xe8fbff, transparent: true, opacity: 0.5,
      depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, fog: false,
    });
    const p = new THREE.Points(geo, mat);
    p.frustumCulled = false;
    p.renderOrder = 6;
    underwater.add(p);
    return { p, geo, data, N };
  })();

  // --- bubbles: real spheres, so they work as lenses instead of glowing dots
  const diveBubbles = (function () {
    const N = 70;
    const geo = new THREE.SphereGeometry(1, 10, 8);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xdff8ff, transparent: true, opacity: 0.28, depthWrite: false,
      blending: THREE.AdditiveBlending, fog: false,
    });
    const inst = new THREE.InstancedMesh(geo, mat, N);
    inst.frustumCulled = false;
    inst.renderOrder = 5;
    const data = [];
    for (let i = 0; i < N; i++) {
      data.push({
        x: rand(-9, 9), y: rand(-14, 0), z: rand(-9, 9),
        r: rand(0.02, 0.055), sp: rand(0.18, 0.45), ph: rand(0, TAU),
      });
    }
    // seed every instance immediately: a fresh (all-zero) instance buffer would
    // render as one giant sphere sitting on the eye
    const m4 = new THREE.Matrix4();
    for (let i = 0; i < N; i++) {
      const d = data[i];
      m4.set(d.r, 0, 0, d.x, 0, d.r, 0, d.y, 0, 0, d.r, d.z, 0, 0, 0, 1);
      inst.setMatrixAt(i, m4);
    }
    if (inst.instanceMatrix) inst.instanceMatrix.needsUpdate = true;
    underwater.add(inst);
    return { inst, data, N, m4 };
  })();

  // --- the shimmering underside of the surface, right above the diver
  const surfaceGlow = (function () {
    const N = 70;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(N * 3);
    const data = [];
    for (let i = 0; i < N; i++) {
      data.push({ x: rand(-7, 7), z: rand(-7, 7), ph: rand(0, TAU), sp: rand(0.6, 1.6) });
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.22, map: makeBubbleTexture(), color: 0xbfefff, transparent: true, opacity: 0.22,
      depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, fog: false,
    });
    const p = new THREE.Points(geo, mat);
    p.frustumCulled = false;
    p.renderOrder = 3;
    underwater.add(p);
    return { p, geo, data, N };
  })();

  // ------------------------------------------------------------------ haze
  // Rendered as a full-screen back layer so it never becomes a ball you can
  // see the edge of: a depth-graded gradient matching the far water colour.
  const hazeMat = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, fog: false,
    uniforms: {
      uTop: { value: new THREE.Color('#2f9fb4') },
      uBottom: { value: new THREE.Color('#04202f') },
      uSunDir: { value: SUN_LOCAL.clone() },
      uGlow: { value: 1 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main(){
        vUv = uv;
        gl_Position = vec4(position.xy, 0.999, 1.0);   // full-screen quad, behind all
      }`,
    fragmentShader: `
      precision highp float;
      uniform vec3 uTop;
      uniform vec3 uBottom;
      uniform vec3 uSunDir;
      uniform float uGlow;
      varying vec2 vUv;
      void main(){
        // vUv.y = 1 at the top of the view (looking up) -> light
        float t = smoothstep(0.15, 1.0, vUv.y);
        vec3 col = mix(uBottom, uTop, t);
        // a soft bright pool where the refracted sun comes through the surface
        float d = distance(vUv, vec2(0.5, 0.92));
        col += vec3(0.16, 0.42, 0.50) * exp(-d * 4.5) * uGlow;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const haze = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), hazeMat);
  haze.frustumCulled = false;
  haze.renderOrder = -10;
  haze.visible = false;
  scene.add(haze);

  // ------------------------------------------------------------- view / cam
  const view = {
    x: 0, z: 0, y: 0,                 // world position in METRES (eye floats at origin)
    angle: Math.PI,                   // where the camera looks
    speed: 0,                         // m/s
    maxSpeed: 4.6,                    // m/s brisk walk, ~9 m/s boosting
    depth: 0,                         // metres below the surface
    depthVel: 0,                      // m/s, negative = going down
    depthTarget: 0,
    distance: 0,                      // metres travelled
    milestone: 0,
    edgeWarned: false,
    underwater: false,
    ascendSm: 0,
    diveMark: 0,
    look: 0,            // radians, free look left/right around the heading
    pitch: 0,           // radians, free look up/down (+ = up)
    fov: 1,             // zoom factor: 1 = normal, < 1 = zoomed in
  };
  let elapsed = 0;

  const keys = {};
  const input = { boost: false, ascend: 0 };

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
    depthBox: $('depthBox'),
    depthNum: $('depthNum'),
    depthUnit: $('depthUnit'),
    depthScale: $('depthScale'),
    diveBtn: $('diveBtn'),
    diveCtrl: $('diveCtrl'),
    boostLabel: $('boostLabel'),
    ascendBtn: $('ascendBtn'),
    descendBtn: $('descendBtn'),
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

  let best = Number(localStorage.getItem('seaworld_best_dist_m') || 0);
  function showBest() {
    if (el.best) el.best.textContent = fmtLen(best);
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

  // ------------------------------------------------------- camera controls
  // Drag anywhere on the water to look around (mouse or finger), pinch or wheel
  // to zoom, and a double tap / the ⟳ button to recentre behind the heading.
  const cam = {
    drag: false, id: null, x: 0, y: 0, moved: 0, pinch: 0, lastTap: 0,
  };
  const LOOK_LIMIT = Math.PI * 0.98;      // almost a full turn of free look
  const PITCH_UP = 1.32, PITCH_DOWN = -1.30;

  function applyLook(dx, dy, sensitivity) {
    view.look = clamp(view.look - dx * sensitivity, -LOOK_LIMIT, LOOK_LIMIT);
    view.pitch = clamp(view.pitch + dy * sensitivity, PITCH_DOWN, PITCH_UP);
  }
  function setZoom(z) {
    view.fov = clamp(z, 0.42, 1.9);
  }
  function recenterLook(silent) {
    view.look = 0;
    view.pitch = 0;
    view.fov = 1;
    if (!silent) toast('الكاميرا عادت لموضعها 🎯', 1400);
  }
  function setupCamera() {
    const el2 = canvas;
    el2.style.touchAction = 'none';

    const down = (e) => {
      if (e.touches && e.touches.length === 2) {           // pinch start
        cam.pinch = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        return;
      }
      const t = (e.changedTouches && e.changedTouches[0]) || (e.touches && e.touches[0]) || e;
      cam.drag = true;
      cam.id = t.identifier !== undefined ? t.identifier : 'mouse';
      cam.x = t.clientX; cam.y = t.clientY; cam.moved = 0;
      // double tap = recentre
      const now = Date.now();
      if (now - cam.lastTap < 340) { recenterLook(); cam.lastTap = 0; }
      else cam.lastTap = now;
    };
    const move = (e) => {
      if (e.touches && e.touches.length === 2) {           // pinch zoom
        const d = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        if (cam.pinch > 0 && d > 0) setZoom(view.fov * (cam.pinch / d));
        cam.pinch = d;
        return;
      }
      if (!cam.drag) return;
      let t = e;
      if (e.changedTouches) {
        t = null;
        for (let i = 0; i < e.changedTouches.length; i++) {
          if (e.changedTouches[i].identifier === cam.id) t = e.changedTouches[i];
        }
        if (!t) return;
      }
      const dx = t.clientX - cam.x, dy = t.clientY - cam.y;
      cam.x = t.clientX; cam.y = t.clientY;
      cam.moved += Math.abs(dx) + Math.abs(dy);
      if (cam.moved > 18) {
        const ch = $('camHint');
        if (ch) ch.classList.add('hide');
      }
      // ~1.1 rad per screen-height of vertical drag, scaled by the current zoom
      const k = (Math.PI * 1.1) / Math.max(window.innerHeight, 320);
      applyLook(dx * k, -dy * k, view.fov);
    };
    const up = () => { cam.drag = false; cam.pinch = 0; };

    el2.addEventListener('mousedown', (e) => { e.preventDefault(); down(e); });
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    el2.addEventListener('touchstart', (e) => { down(e); }, { passive: true });
    el2.addEventListener('touchmove', (e) => { move(e); }, { passive: true });
    el2.addEventListener('touchend', up, { passive: true });
    el2.addEventListener('touchcancel', up, { passive: true });
    el2.addEventListener('wheel', (e) => {
      e.preventDefault();
      setZoom(view.fov * (1 + Math.sign(e.deltaY) * 0.08));
    }, { passive: false });
    // a double click recentres too
    el2.addEventListener('dblclick', () => recenterLook());
    // keyboard: Q/E turn the view, R recentres
    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if (k === 'q') applyLook(-0.12, 0, 1);
      if (k === 'e') applyLook(0.12, 0, 1);
      if (k === 'r') recenterLook();
      if (k === '+' || k === '=') setZoom(view.fov - 0.08);
      if (k === '-') setZoom(view.fov + 0.08);
    });
    const rb = $('recenterBtn');
    if (rb) rb.addEventListener('click', () => recenterLook());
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
      if (e.key === 'f' || e.key === 'F') toggleDive();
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

    $('diveBtn').addEventListener('click', () => toggleDive());

    // big vertical buttons: hold to rise / sink while swimming
    const pressV = (btn, dir) => {
      const down = (e) => {
        if (e) e.preventDefault();
        input.ascend = dir;
        btn.classList.add('on');
      };
      const up = (e) => {
        if (e) e.preventDefault();
        input.ascend = 0;
        btn.classList.remove('on');
      };
      btn.addEventListener('touchstart', down, { passive: false });
      btn.addEventListener('touchend', up, { passive: false });
      btn.addEventListener('touchcancel', up);
      btn.addEventListener('mousedown', down);
      window.addEventListener('mouseup', up);
      return { down, up };
    };
    pressV(el.ascendBtn, 1);
    pressV(el.descendBtn, -1);

    $('startBtn').addEventListener('click', start);
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', () => setTimeout(onResize, 250));
    document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
    $('resumeBtn').addEventListener('click', resume);
    $('newBtn').addEventListener('click', () => { pause(false); reset(); });
    $('soundBtn').addEventListener('click', toggleSound);
    $('pauseBtn').addEventListener('click', () => togglePause());
  }

  // ------------------------------------------------------------- diving
  // Everything here is METRES, like the rest of the world.
  const DIVE_MAX = 100000 * KM;   // 100,000 km = 100,000,000 m of water column
  const DIVE_CRUISE = 30;         // m: the depth you settle at on entering the water
  // vertical speed climbs with depth: ~1 m/s near the surface (a real free dive),
  // then hundreds of km/s far below, capped so the way back up stays a short ride
  const DIVE_RATE_CAP = 7e6;      // m/s (7,000 km/s), far below the abyss
  // ~1 m/s near the surface (a real, human free dive: 1.0 m/s at 10 m, 2.5 m/s
  // at 100 m), growing with the square of depth so the whole 100,000,000 m
  // column is a ~2.5 minute ride down and a ~40 second ride back up
  function diveRate(depth) {
    const d = Math.max(0, depth) / 80;
    return Math.min(1 + d * d, DIVE_RATE_CAP);       // m/s
  }
  // depth waypoints, in metres, with the comparison that makes each one mean something
  const DIVE_MARKS = [
    [1, '1 م — السطح تحتك الآن 🤿'],
    [40, '40 م — حدّ الغوص الترفيهي 🤿'],
    [100, '100 م — ضوء الشمس يخفت'],
    [332, '332 م — أعمق غوص بشري في التاريخ 🥽'],
    [1000, '1 كم — الظلام الكامل هنا'],
    [3800, '3.8 كم — حطام تيتانيك 🌊'],
    [10994, '10,994 م — خندق ماريانا 🕳️'],
    [100000, '100 كم — فوق الغلاف الجوي للأرض 🚀'],
    [6371000, '6,371 كم — نصف قطر الأرض كاملًا 🌍'],
    [12742000, '12,742 كم — قطر الأرض تحتك 🌍'],
    [50000000, '50,000 كم — 3.6 أضعاف قطر الأرض'],
    [100000000, '100,000 كم — أقصى عمق ☀️']
  ];
  function setDive(on) {
    if (view.underwater === on) return;
    view.underwater = on;
    view.depthTarget = on ? DIVE_CRUISE : 0;
    if (on) view.depth = Math.max(view.depth, DIVE_CRUISE);   // metres
    else view.depthVel = 0;
    if (on) view.diveMark = 0;
    if (el.depthBox) el.depthBox.classList.toggle('on', on);
    if (el.diveBtn) el.diveBtn.classList.toggle('on', on);
    if (el.pad) el.pad.classList.toggle('dive', on);
    if (el.diveCtrl) el.diveCtrl.classList.toggle('on', on);
    if (el.boostLabel) el.boostLabel.textContent = on ? 'سباحة' : 'تعزيز';
    input.ascend = 0;
    underwater.visible = true; // fade handled by depth, hide again at the surface
    // duck / lift the audio: the world goes muffled once the head is under
    if (audio.noise) {
      audio.noise.bp.type = on ? 'lowpass' : 'bandpass';
      audio.noise.bp.frequency.value = on ? 300 : 520;
    }
    // water surge flash across the screen as the eye pierces the surface
    const surge = document.getElementById('surge');
    if (surge) {
      surge.classList.add('go');
      requestAnimationFrame(() => {
        requestAnimationFrame(() => surge.classList.remove('go'));
      });
    }
    toast(on ? 'غوص 🤿 — ▲ صعود · ▼ غوص' : 'عودة إلى السطح ☀️', 2200);
    if (on && audio.ctx && audio.bubble) {
      audio.bubble.gain.gain.cancelScheduledValues(audio.ctx.currentTime);
      audio.bubble.gain.gain.setValueAtTime(0.12, audio.ctx.currentTime);
      audio.bubble.gain.gain.exponentialRampToValueAtTime(0.001, audio.ctx.currentTime + 1.4);
    }
  }
  function toggleDive() {
    if (state === 'splash') return;
    setDive(!view.underwater);
  }

  // ===================================================================== post
  // A three-step chain that the research says matters most and that a phone GPU
  // can still afford:
  //   1. bright-pass  -> only the sun, the window and the caustics survive
  //   2. blurred bloom (two cheap separable passes at quarter resolution)
  //   3. composite: bloom + underwater refraction wobble + chromatic fringe +
  //      vignette + filmic (ACES-ish) tone curve + sRGB encode
  // Plus the half-submerged waterline: split the screen, render the above-water
  // scene in the top half and the under-water one in the bottom half.
  const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const postScene = new THREE.Scene();
  const postQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), null);
  postQuad.frustumCulled = false;
  postScene.add(postQuad);
  const quadGeo = postQuad.geometry;

  const RT_OPTS = {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    depthBuffer: true,
    stencilBuffer: false,
  };
  let rtScene = null, rtBrightA = null, rtBrightB = null;
  function makeTargets() {
    const w = Math.max(2, Math.floor(renderer.domElement.width / 4));
    const h = Math.max(2, Math.floor(renderer.domElement.height / 4));
    if (rtScene) { rtScene.dispose(); rtBrightA.dispose(); rtBrightB.dispose(); }
    rtScene = new THREE.WebGLRenderTarget(
      Math.max(2, renderer.domElement.width), Math.max(2, renderer.domElement.height), RT_OPTS
    );
    rtBrightA = new THREE.WebGLRenderTarget(w, h, { ...RT_OPTS, depthBuffer: false });
    rtBrightB = new THREE.WebGLRenderTarget(w, h, { ...RT_OPTS, depthBuffer: false });
  }

  const brightMat = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    uniforms: {
      uTex: { value: null },
      uThreshold: { value: 1.1 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: `
      precision mediump float;
      uniform sampler2D uTex;
      uniform float uThreshold;
      varying vec2 vUv;
      void main(){
        vec3 c = texture2D(uTex, vUv).rgb;
        float l = max(max(c.r, c.g), c.b);
        float k = max(l - uThreshold, 0.0) / max(l, 1e-4);
        gl_FragColor = vec4(c * k, 1.0);
      }`,
  });

  const blurMat = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    uniforms: {
      uTex: { value: null },
      uDir: { value: new THREE.Vector2(1, 0) },   // texel step, per pass
    },
    vertexShader: `
      varying vec2 vUv;
      void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: `
      precision mediump float;
      uniform sampler2D uTex;
      uniform vec2 uDir;
      varying vec2 vUv;
      void main(){
        // 9 taps, gaussian-ish weights: cheap and smooth enough at 1/4 res
        vec3 s = texture2D(uTex, vUv).rgb * 0.227;
        s += (texture2D(uTex, vUv + uDir * 1.3846).rgb + texture2D(uTex, vUv - uDir * 1.3846).rgb) * 0.316;
        s += (texture2D(uTex, vUv + uDir * 3.2308).rgb + texture2D(uTex, vUv - uDir * 3.2308).rgb) * 0.070;
        gl_FragColor = vec4(s, 1.0);
      }`,
  });

  const compMat = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    uniforms: {
      uColor: { value: null },
      uBloom: { value: null },
      uBloomAmt: { value: 0.30 },
      uTime: { value: 0 },
      uUnder: { value: 0 },        // 0 = above water, 1 = under
      uDepthM: { value: 0 },
      uVignette: { value: 0.12 },
      uWaterline: { value: -1 },     // >=0 draws the half-submerged surface line
      uRes: { value: new THREE.Vector2(1, 1) },
    },
    vertexShader: `
      varying vec2 vUv;
      void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: `
      precision highp float;
      uniform sampler2D uColor;
      uniform sampler2D uBloom;
      uniform float uBloomAmt;
      uniform float uTime;
      uniform float uUnder;
      uniform float uDepthM;
      uniform float uVignette;
      uniform float uWaterline;
      uniform vec2 uRes;
      varying vec2 vUv;

      float lin2srgb(float c){
        return c <= 0.0031308 ? c * 12.92 : 1.055 * pow(c, 1.0 / 2.4) - 0.055;
      }

      // Conservative grade. The scene shader is authored in display-referred
      // colours (it was tuned while rendering straight to an sRGB canvas), so any
      // ACES/gamma on top would brighten the sea tenfold and turn it milky. This
      // curve is the identity through the mid-tones and only ever *protects*
      // highlights, which is all the post pass should do here.
      vec3 tone(vec3 x){
        x = max(x, 0.0);
        // identity below 0.90, gentle roll-off above: highlight protection only,
        // no contrast loss inside the picture
        vec3 over = max(x - 0.90, 0.0);
        return min(x, 0.90) + over / (1.0 + over * 1.4);
      }

      void main(){
        vec2 uv = vUv;

        // ---- underwater optical wobble: the view is refracted by the moving
        //      water in front of the lens (very small: 1-2 px, motion-safe)
        vec2 wob = vec2(0.0);
        if (uUnder > 0.5) {
          float t = uTime;
          wob = vec2(
            sin(uv.y * 18.0 + t * 1.1) + 0.5 * sin(uv.y * 37.0 - t * 1.7),
            cos(uv.x * 16.0 - t * 0.9) + 0.5 * cos(uv.x * 31.0 + t * 1.3)
          );
          // turbulence grows with depth, then fades as the water goes black
          float amt = (0.9 + min(uDepthM, 120.0) * 0.02) * exp(-uDepthM / 900.0);
          uv += wob * amt / uRes * 0.9;
        }

        // ---- chromatic fringe: water disperses, so the channels read slightly
        //      different positions (only under water, and only at the edges)
        vec3 col;
        if (uUnder > 0.5) {
          vec2 dir = (uv - 0.5) * 0.0035;
          col.r = texture2D(uColor, clamp(uv + dir, 0.001, 0.999)).r;
          col.g = texture2D(uColor, uv).g;
          col.b = texture2D(uColor, clamp(uv - dir, 0.001, 0.999)).b;
        } else {
          col = texture2D(uColor, uv).rgb;
        }

        // the waterline: a soft strip of light where the surface cuts the lens
        if (uWaterline >= 0.0) {
          float d = abs(vUv.y - uWaterline);
          col += vec3(0.55, 0.85, 0.95) * exp(-d * 260.0) * 0.55;
          col *= 1.0 - smoothstep(0.06, 0.0, d) * 0.12;
        }

        // ---- turbidity: light is scattered on its way to the eye, so distant
        //      detail softens. 5 taps, only under water, radius grows with depth.
        if (uUnder > 0.5) {
          float rad = (1.2 + min(uDepthM, 200.0) * 0.02) / uRes.y * 0.004;
          vec3 acc = col;
          acc += texture2D(uColor, clamp(uv + vec2(rad, 0.0), 0.001, 0.999)).rgb;
          acc += texture2D(uColor, clamp(uv - vec2(rad, 0.0), 0.001, 0.999)).rgb;
          acc += texture2D(uColor, clamp(uv + vec2(0.0, rad), 0.001, 0.999)).rgb;
          acc += texture2D(uColor, clamp(uv - vec2(0.0, rad), 0.001, 0.999)).rgb;
          col = mix(col, acc / 5.0, 0.55);
        }

        // clamp before anything else can push the image to flat white
        col = clamp(col, 0.0, 6.0);          // linear light, real values exceed 1
        vec3 bloom = clamp(texture2D(uBloom, uv).rgb, 0.0, 4.0);
        col += bloom * uBloomAmt;

        // vignette
        vec2 q = uv - 0.5;
        float vig = 1.0 - uVignette * dot(q, q) * 1.8;
        col *= vig;

        // the whole scene pass is linear light: tone-map, then encode to sRGB.
        // This is the same transfer THREE applies to its own output, so the sky
        // and the water finally agree again.
        col = tone(col);
        col = vec3(lin2srgb(col.r), lin2srgb(col.g), lin2srgb(col.b));
        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
        return;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });

  function drawQuad(mat) {
    postQuad.material = mat;
    if (mat.uniforms && mat.uniforms.uColor && rtScene) mat.uniforms.uColor.value = rtScene.texture;
    renderer.setRenderTarget(null);
    renderer.render(postScene, postCam);
  }

  // ---------------------------------------------------------- wash detector
  // Reads a small block of the finished frame every couple of seconds. If the
  // picture is a flat near-white sheet, the additive underwater layers are the
  // only thing that can do that, so they are dimmed automatically. Self-healing
  // beats guessing, and the measurement stays available for diagnostics.
  let probeBuf = null, probeFrame = 0, washStrikes = 0;
  let washScale = 1;                       // multiplies every additive layer
  let lastProbe = null;
  function probeFrameColor() {
    try {
      const gl = renderer.getContext ? renderer.getContext() : null;
      if (!gl) return null;
      const w = 16, h = 16;
      if (!probeBuf) probeBuf = new Uint8Array(w * h * 4);
      const cw = renderer.domElement.width, ch = renderer.domElement.height;
      gl.readPixels(Math.max(0, (cw >> 1) - 8), Math.max(0, (ch >> 1) - 8), w, h, gl.RGBA, gl.UNSIGNED_BYTE, probeBuf);
      let r = 0, g = 0, b = 0;
      for (let i = 0; i < w * h; i++) { r += probeBuf[i * 4]; g += probeBuf[i * 4 + 1]; b += probeBuf[i * 4 + 2]; }
      const n = w * h;
      return { r: r / n / 255, g: g / n / 255, b: b / n / 255 };
    } catch (err) { return null; }
  }
  function watchdog() {
    probeFrame++;
    if (probeFrame % 120 !== 0) return;
    const c = probeFrameColor();
    if (!c) return;
    lastProbe = c;
    const washed = c.r > 0.90 && c.g > 0.90 && c.b > 0.90;
    if (washed && view.underwater) {
      washStrikes++;
      washScale = washStrikes === 1 ? 0.30 : 0;      // then remove them entirely
      toast('خُفِّفت إضاءة الماء — الصورة كانت بيضاء', 2600);
    } else if (!washed && washStrikes > 0) {
      washStrikes = 0;
    }
  }

  function renderPost() {
    // 1) the scene itself into an HDR-ish target
    renderer.setRenderTarget(rtScene);
    renderer.clear();
    renderer.render(scene, camera);

    // 2) bright pass at quarter resolution
    postQuad.material = brightMat;
    brightMat.uniforms.uTex.value = rtScene.texture;
    renderer.setRenderTarget(rtBrightA);
    renderer.clear();
    renderer.render(postScene, postCam);

    // 3) two separable blur passes
    postQuad.material = blurMat;
    blurMat.uniforms.uTex.value = rtBrightA.texture;
    blurMat.uniforms.uDir.value.set(1 / Math.max(1, rtBrightA.width), 0);
    renderer.setRenderTarget(rtBrightB);
    renderer.clear();
    renderer.render(postScene, postCam);
    blurMat.uniforms.uTex.value = rtBrightB.texture;
    blurMat.uniforms.uDir.value.set(0, 1 / Math.max(1, rtBrightB.height));
    renderer.setRenderTarget(rtBrightA);
    renderer.clear();
    renderer.render(postScene, postCam);

    // 4) composite to the screen
    compMat.uniforms.uBloom.value = rtBrightA.texture;
    compMat.uniforms.uRes.value.set(renderer.domElement.width, renderer.domElement.height);
    postQuad.material = compMat;
    compMat.uniforms.uColor.value = rtScene.texture;
    renderer.setRenderTarget(null);
    renderer.render(postScene, postCam);
  }

  // ---------------------------------------------------- half-submerged view
  // When the eye sits within a few centimetres of the surface the frame is
  // really two worlds: air above the waterline, water below it. We render the
  // scene twice with opposite water shading (above / below), split at the
  // waterline and stitch the halves together.
  let splitAmount = 0;      // 0 = fully above, 1 = fully under, in between = straddling
  function renderSplit(wlTop, wlBottom) {
    const W = renderer.domElement.width, H = renderer.domElement.height;
    const yTop = Math.round(clamp(wlTop, 0, 1) * H);
    // the underwater half must reach the very top of the above-water half, or the
    // clear colour shows through as a bright band
    const yBot = Math.max(Math.round(clamp(wlBottom, 0, 1) * H), yTop - 2);
    renderer.setRenderTarget(rtScene);
    renderer.setScissorTest(true);
    // both halves must cover the whole target, otherwise the clear colour leaks in


    // ---- above the waterline: the camera sits just above the surface
    seaMat.uniforms.uUnder.value = 0;
    seaMat.uniforms.uDrop.value = 0.12;   // 12 cm above the surface
    underwater.visible = false;
    haze.visible = false;
    renderer.setViewport(0, yTop, W, Math.max(0, H - yTop));
    renderer.setScissor(0, yTop, W, Math.max(0, H - yTop));
    renderer.render(scene, camera);

    // ---- below the waterline: an eye 12 cm under the surface
    seaMat.uniforms.uUnder.value = 1;
    seaMat.uniforms.uDrop.value = -0.12;
    seaMat.uniforms.uDepthM.value = 0.12;
    underwater.visible = true;
    haze.visible = true;
    for (let i = 0; i < shafts.length; i++) shafts[i].m.visible = true;
    if (motes.p) motes.p.visible = true;
    renderer.setViewport(0, 0, W, Math.max(1, yBot));
    renderer.setScissor(0, 0, W, Math.max(1, yBot));
    renderer.render(scene, camera);

    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, W, H);
    // leave the materials in the state the next frame's update() expects
    seaMat.uniforms.uUnder.value = 0;

    // ---- bright pass + bloom + composite (with a thin bright waterline)
    postQuad.material = brightMat;
    brightMat.uniforms.uTex.value = rtScene.texture;
    renderer.setRenderTarget(rtBrightA);
    renderer.clear();
    renderer.render(postScene, postCam);
    postQuad.material = blurMat;
    blurMat.uniforms.uTex.value = rtBrightA.texture;
    blurMat.uniforms.uDir.value.set(1 / Math.max(1, rtBrightA.width), 0);
    renderer.setRenderTarget(rtBrightB);
    renderer.clear();
    renderer.render(postScene, postCam);
    blurMat.uniforms.uTex.value = rtBrightB.texture;
    blurMat.uniforms.uDir.value.set(0, 1 / Math.max(1, rtBrightB.height));
    renderer.setRenderTarget(rtBrightA);
    renderer.clear();
    renderer.render(postScene, postCam);

    compMat.uniforms.uBloom.value = rtBrightA.texture;
    compMat.uniforms.uRes.value.set(W, H);
    compMat.uniforms.uUnder.value = 0;               // the wobble would break the line
    compMat.uniforms.uDepthM.value = 0;
    compMat.uniforms.uBloomAmt.value = 0.18;
    compMat.uniforms.uWaterline.value = clamp(wlTop, 0, 1);
    postQuad.material = compMat;
    compMat.uniforms.uColor.value = rtScene.texture;
    renderer.setRenderTarget(null);
    renderer.render(postScene, postCam);
    compMat.uniforms.uWaterline.value = -1;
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
    view.x = 0; view.z = 0; view.y = EYE_HEIGHT; view.angle = Math.PI;
    view.look = 0; view.pitch = 0; view.fov = 1;      // camera back behind the heading
    view.speed = 0; view.distance = 0; view.milestone = 0; view.edgeWarned = false;
    view.underwater = false; view.depth = 0; view.depthTarget = 0; view.depthVel = 0; view.diveMark = 0;
    underwater.visible = false;
    if (el.depthBox) el.depthBox.classList.remove('on');
    if (el.diveBtn) el.diveBtn.classList.remove('on');
    if (el.pad) el.pad.classList.remove('dive');
    if (el.diveCtrl) el.diveCtrl.classList.remove('on');
    if (el.boostLabel) el.boostLabel.textContent = 'تعزيز';
    input.ascend = 0;
    if (audio.noise) { audio.noise.bp.type = 'bandpass'; audio.noise.bp.frequency.value = 520; }
    camera.position.set(0, 0, 0);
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
      const toEdge = Math.max(0, SUN_RADIUS_M - Math.hypot(view.x, view.z));
      el.pauseScore.innerHTML =
        'تحركت <b style="color:#7ef0ff">' + fmtLen(view.distance) + '</b> · أقصى مسافة ' + fmtLen(best) +
        '<br><span style="opacity:.75;font-size:12px">قطر الماء ' + (SUN_DIAMETER_KM).toLocaleString('en-US') +
        ' كم = ' + fmtLen(SUN_DIAMETER_M) + ' (بحجم الشمس) · يبقى ' + fmtLen(toEdge) + ' إلى الحدود</span>';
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
  let frameId = 0;
  function update(dt, t) {
    frameId++;
    // steering
    let steer = 0, throttle = 0;
    if (pad.active) {
      steer = -pad.dx;
      // underwater the stick's vertical axis drives depth, not throttle
      throttle = view.underwater ? 0 : clamp(-pad.dy, 0, 1);
    }
    if (keys['arrowleft'] || keys['a']) steer -= 1;
    if (keys['arrowright'] || keys['d']) steer += 1;
    if (keys['arrowup'] || keys['w']) throttle = 1;
    if (keys['arrowdown'] || keys['s']) throttle = -0.55;
    if (tilt !== null) steer = clamp(steer + tilt * 1.4, -1, 1);

    // the camera drifts back behind the heading while you steer, so looking
    // around never fights the controls; it stays put if you just look
    if (!cam.drag && view.look !== 0) {
      // turning snaps the view back quickly; standing still keeps it, easing
      // back by ~8% a second so the camera never stays stuck sideways
      const k = Math.abs(steer) > 0.05 ? 0.02 : 0.92;
      view.look *= Math.pow(k, dt);
      if (Math.abs(view.look) < 0.004) view.look = 0;
    }

    const boost = input.boost ? 1 : 0;
    let target;
    if (view.underwater) {
      // swimming: cruise forward by itself, boost to sprint, no reverse needed
      const cruise = 1.5;                       // m/s steady swim
      target = cruise + (boost ? 1.6 : 0) + throttle * 1.2;
      view.speed = lerp(view.speed, target, 1 - Math.pow(0.25, dt));
    } else {
      target = throttle * (view.maxSpeed * (1 + boost * 0.7));
      view.speed = lerp(view.speed, target, 1 - Math.pow(0.02, dt));
      if (throttle === 0) view.speed = lerp(view.speed, 0, 1 - Math.pow(0.28, dt));
    }

    const steerPower = view.underwater
      ? 1.75                                   // finning turns tighter
      : 0.55 + Math.min(Math.abs(view.speed) / view.maxSpeed, 1.2) * 1.45;
    view.angle += steer * steerPower * dt * (view.speed < -0.4 ? -1 : 1);

    // move the viewpoint (it is the camera that roams, nothing else exists)
    const fx = Math.sin(view.angle), fz = Math.cos(view.angle);
    const step = view.speed * dt;
    view.x += fx * step;
    view.z += fz * step;
    view.distance += Math.abs(step);

    // boundary of the sun-sized ocean (metres)
    const r = Math.hypot(view.x, view.z);
    if (r > SUN_RADIUS_M) {
      const k = SUN_RADIUS_M / r;
      view.x *= k; view.z *= k; view.speed *= 0.4;
      if (!view.edgeWarned) {
        view.edgeWarned = true;
        toast('حدود الماء — بعرض الشمس ☀️', 3000);
      }
    } else if (r < SUN_RADIUS_M - 500 * KM) {
      view.edgeWarned = false;
    }

    // the eye stays at the render origin; the patch is fed the eye's world metres
    seaMat.uniforms.uTime.value = t;
    feedWater(view.x, view.z, t);
    // the eye in world metres (the shader places itself around it)
    seaMat.uniforms.uEye.value.set(
      seaMat.uniforms.uEye.value.x,
      0,
      seaMat.uniforms.uEye.value.z
    );
    seaMat.uniforms.uCamPos.value.set(view.x, view.y, view.z);

    // ---- surface vs. underwater eye (all heights in metres)
    const surfY = waterHeightAt(view.x, view.z, t);
    let eyeAboveMean;                                        // metres, camera height
    if (view.underwater) {
      // vertical: big ▲/▼ buttons, the stick's up/down axis, or W/S / arrows
      let ascend = input.ascend;
      if (keys['arrowup'] || keys['w']) ascend += 1;
      if (keys['arrowdown'] || keys['s']) ascend -= 1;
      if (pad.active) ascend += -pad.dy * 0.9;
      ascend = clamp(ascend, -1, 1);
      // diveRate() is m/s; it grows with depth so 100,000 km is reachable
      // rising is a little calmer than sinking
      const vmax = -ascend * diveRate(view.depth) * (ascend > 0 ? 0.4 : 1);
      view.depthVel = lerp(view.depthVel || 0, vmax, 1 - Math.pow(0.02, dt));
      if (Math.abs(ascend) < 0.02) view.depthVel = lerp(view.depthVel || 0, 0, 1 - Math.pow(0.15, dt));
      view.depth = clamp(view.depth + view.depthVel * dt, 0.4, DIVE_MAX);
      if (view.depth <= 0.45 && (view.depthVel || 0) > 0) view.depthVel = 0;
      if (view.depth >= DIVE_MAX - 1 && (view.depthVel || 0) < 0) view.depthVel = 0;
      view.depthTarget = view.depth;
      // breaking the surface clears the dive mode (the eye is ~1 m deep by then)
      if (ascend > 0.15 && view.depthTarget <= 1.0) setDive(false);
      view.ascendSm = lerp(view.ascendSm || 0, ascend, 1 - Math.pow(0.05, dt));
    }
    if (!view.underwater) {
      view.depth = lerp(view.depth, 0, 1 - Math.pow(0.25, dt));
      view.depthVel = 0;
    }
    const submerged = view.underwater || view.depth > 0.35;

    seaMat.uniforms.uUnder.value = submerged ? 1 : 0;
    // The camera never leaves the render origin: X/Z are always 0 and the depth
    // is the camera's local drop below the local water surface. World metres are
    // carried by uEye for the water and by the underwater group's offsets, so
    // float precision stays perfect even a hundred thousand km down.
    camera.position.set(0, 0, 0);
    // free look: the heading plus whatever the player drags, and a real pitch
    const la = view.angle + view.look;
    const lx = Math.sin(la), lz = Math.cos(la);
    const lookDist = 60;                      // metres ahead of the eye
    let basePitch;
    if (submerged) {
      // the eye is `depth` metres under the local swell
      eyeAboveMean = surfY - view.depth;
      basePitch = 0.10 + Math.min(view.depth / 600, 1) * 0.10 - (view.ascendSm || 0) * 0.16;
    } else {
      eyeAboveMean = EYE_HEIGHT + surfY * 0.9;                  // a 1.8 m tall eye
      basePitch = -0.11 + (Math.sin(t * 0.7) * 0.22) / lookDist;
    }
    const pitch = clamp(basePitch + view.pitch, PITCH_DOWN, PITCH_UP);
    camera.lookAt(
      lx * Math.cos(pitch) * lookDist,
      eyeAboveMean + Math.sin(pitch) * lookDist,
      lz * Math.cos(pitch) * lookDist
    );
    const fovTarget = (submerged ? 74 : 62 + Math.min(Math.abs(view.speed) / view.maxSpeed, 1.4) * 8) * view.fov;
    camera.fov = lerp(camera.fov, fovTarget, 1 - Math.pow(0.08, dt));
    view.y = eyeAboveMean;
    seaMat.uniforms.uDrop.value = eyeAboveMean;
    camera.updateProjectionMatrix();
    // the sea patch travels with us: the shader adds uEye to every vertex
    sea.position.set(0, 0, 0);
    sunHalo.position.copy(SUN_DIR).multiplyScalar(20000);
    sunGlow.position.copy(sunHalo.position);
    sky.position.set(0, 0, 0);

    // ---- straddling the surface: within ~50 cm, the frame is split in two.
    // eyeAboveMean is the camera's height above mean water, so the waterline
    // sits that fraction up the frame and rides the swell as you bob.
    splitAmount = Math.abs(eyeAboveMean) < 0.12 ? 1 - Math.abs(eyeAboveMean) / 0.12 : 0;

    // ---- underwater volume (shafts, caustics, marine snow, bubbles, haze)
    // The group is anchored at the eye's local origin (the camera is always at 0),
    // so every prop keeps its metre size while riding with the diver.
    underwater.visible = submerged;
    haze.visible = submerged;
    const depthM = submerged && isFinite(view.depth) ? Math.max(0, view.depth) : 0;
    seaMat.uniforms.uDepthM.value = depthM;
    const hzT = hazeMat.uniforms.uTop.value, hzB = hazeMat.uniforms.uBottom.value;
    seaMat.uniforms.uHazeTop.value.setRGB(hzT.r, hzT.g, hzT.b);
    seaMat.uniforms.uHazeBottom.value.setRGB(hzB.r, hzB.g, hzB.b);
    seaMat.uniforms.uHazeAmount.value = submerged ? 1 : 0;
    if (submerged) {
      // how much daylight is left: turquoise in the first 60 m, ink black past ~600
      const lum = Math.exp(-view.depth / 140);
      const lumFar = Math.exp(-view.depth / 160);   // the haze fades a little slower
      const nearSurface = view.depth < 260;
      underwater.position.set(0, 0, 0);
      // the haze layer behind everything: deep water + the pool of light above
      // authored in sRGB, stored linear for the shader
      hazeMat.uniforms.uTop.value.setRGB(
        srgbToLinear(lerp(0.212, 0.004, 1 - lumFar)),
        srgbToLinear(lerp(0.663, 0.014, 1 - lumFar)),
        srgbToLinear(lerp(0.769, 0.030, 1 - lumFar))
      );
      hazeMat.uniforms.uBottom.value.setRGB(
        srgbToLinear(lerp(0.055, 0.0, 1 - lumFar)),
        srgbToLinear(lerp(0.321, 0.004, 1 - lumFar)),
        srgbToLinear(lerp(0.435, 0.012, 1 - lumFar))
      );
      hazeMat.uniforms.uGlow.value = lum;
      // shafts: parallel to the refracted sun, breathing slowly, gone below 120 m
      shaftTilt.position.set(0, 0, 0);
      shaftTilt.visible = lum > 0.03;
      for (let i = 0; i < shafts.length; i++) {
        const sh = shafts[i];
        const breathe = 0.75 + 0.25 * Math.sin(t * sh.sp * 2.2 + sh.ph);
        sh.m.scale.x = sh.w * breathe;
        sh.m.scale.y = sh.h * (0.85 + 0.15 * Math.sin(t * sh.sp * 1.3 + sh.ph));
        sh.m.rotation.y = sh.ph + t * 0.03 * sh.sp;
      }
      shaftMat.opacity = Math.min(0.16 * lum, 0.16) * washScale;

      // marine snow drifting past, slowly sinking and drifting with the water
      const mp = motes.geo.attributes.position.array;
      for (let i = 0; i < motes.N; i++) {
        const m = motes.data[i];
        m.y -= m.sp * dt * 0.35;                          // it falls
        m.x += Math.sin(t * 0.35 + m.ph) * dt * 0.12;
        m.z += Math.cos(t * 0.28 + m.ph) * dt * 0.10;
        if (m.y < -14) { m.y = 1.2; m.x = rand(-16, 16); m.z = rand(-16, 16); }
        mp[i * 3] = m.x; mp[i * 3 + 1] = m.y; mp[i * 3 + 2] = m.z;
      }
      motes.geo.attributes.position.needsUpdate = true;
      motes.p.material.opacity = (0.05 + lum * 0.30) * washScale;
      motes.p.material.size = 0.03 + 0.02 * lum;
      motes.p.visible = nearSurface;

      // bubbles: real spheres, rising and wobbling, drawn as tiny lenses
      for (let i = 0; i < diveBubbles.N; i++) {
        const b = diveBubbles.data[i];
        b.y += b.sp * dt;
        b.x += Math.sin(t * 1.4 + b.ph) * dt * 0.25;
        b.z += Math.cos(t * 1.1 + b.ph) * dt * 0.18;
        if (b.y > 0.8) { b.y = -14 - rand(0, 2); b.x = rand(-9, 9); b.z = rand(-9, 9); }
        const s2 = b.r * (1 + 0.18 * Math.sin(t * 5 + b.ph));   // they pulse a little
        // a real Matrix4: setMatrixAt copies from it, it does not accept plain objects
        const m4 = diveBubbles.m4;
        m4.set(s2, 0, 0, b.x,
               0, s2, 0, b.y,
               0, 0, s2, b.z,
               0, 0, 0, 1);
        diveBubbles.inst.setMatrixAt(i, m4);
      }
      if (diveBubbles.inst.instanceMatrix) diveBubbles.inst.instanceMatrix.needsUpdate = true;
      diveBubbles.inst.material.opacity = (0.04 + lum * 0.12) * washScale;
      diveBubbles.inst.visible = nearSurface;

      // the shimmering underside right over the diver's head
      const gp2 = surfaceGlow.geo.attributes.position.array;
      for (let i = 0; i < surfaceGlow.N; i++) {
        const g = surfaceGlow.data[i];
        gp2[i * 3] = Math.sin(t * 0.3 + g.ph) * 2.2 + g.x;
        gp2[i * 3 + 1] = Math.sin(t * 0.8 + g.ph) * 0.18 - 0.15;
        gp2[i * 3 + 2] = Math.cos(t * 0.25 + g.ph) * 2.2 + g.z;
      }
      surfaceGlow.geo.attributes.position.needsUpdate = true;
      surfaceGlow.p.material.opacity = (0.02 + lum * 0.08) * washScale;
      surfaceGlow.p.visible = nearSurface;
    }

    // waves get louder with speed
    if (audio.noise) {
      const s01 = Math.min(Math.abs(view.speed) / view.maxSpeed, 1.4);
      if (submerged) {
        // the deeper you go, the more the water eats the highs (and the quiet)
        const dM = Math.min(view.depth, 400);
        audio.noise.gain.gain.value = (0.12 + s01 * 0.06) * (1 - dM / 620);
        audio.noise.bp.frequency.value = (320 + s01 * 160) * (1 - dM / 900);
      } else {
        audio.noise.gain.gain.value = 0.16 + s01 * 0.14;
        audio.noise.bp.frequency.value = 420 + s01 * 380;
      }
    }

    // ---- HUD
    hudT += dt;
    if (hudT > 0.1) {
      hudT = 0;
      if (el.depthNum) {
        const d = Math.max(0, view.depth);              // metres
        if (d >= 1000) {
          const km = d / KM;
          el.depthNum.textContent = km >= 100
            ? km.toLocaleString('en-US', { maximumFractionDigits: 0 })
            : km.toLocaleString('en-US', { maximumFractionDigits: 2 });
          if (el.depthUnit) el.depthUnit.textContent = 'كم';
        } else {
          el.depthNum.textContent = d < 10 ? d.toFixed(1) : Math.round(d).toLocaleString('en-US');
          if (el.depthUnit) el.depthUnit.textContent = 'م';
        }
        if (el.depthScale) {
          if (d >= 100) {
            const pct = (d / SUN_DIAMETER_M) * 100;
            el.depthScale.textContent = (pct >= 1 ? pct.toFixed(1) : pct.toFixed(2)) + '% من قطر الشمس ☀️';
          } else {
            el.depthScale.textContent = '';
          }
        }
        // depth waypoints: only going down, only once each, never on the way up
        while (view.diveMark < DIVE_MARKS.length && d >= DIVE_MARKS[view.diveMark][0]) {
          const mark = DIVE_MARKS[view.diveMark];
          view.diveMark++;
          if (view.underwater && mark[0] > 1) toast(mark[1], 2800);
        }
      }
      const spd = Math.abs(view.speed) * 3.6;          // m/s -> km/h
      el.speed.textContent = spd < 10 ? spd.toFixed(1) : Math.round(spd).toLocaleString('en-US');
      el.speedBar.style.width = Math.min(100, (Math.abs(view.speed) / (view.maxSpeed * 1.7)) * 100) + '%';
      el.dist.textContent = fmtLen(view.distance);
      if (view.distance > best) {
        best = view.distance;
        localStorage.setItem('seaworld_best_dist_m', String(Math.round(best)));
        showBest();
      }
      while (view.milestone < DIST_STEPS.length && view.distance >= DIST_STEPS[view.milestone]) {
        const at = DIST_STEPS[view.milestone];
        view.milestone++;
        const pct = (view.distance / SUN_CIRCUM_M) * 100;
        toast(fmtLen(at) + ' — ' + (pct < 0.01 ? 'أقل من 0.01' : pct.toFixed(2)) + '% من محيط الشمس', 2400);
      }
      const heading = Math.atan2(Math.sin(view.angle), -Math.cos(view.angle));
      el.dial.style.setProperty('--rot', `${(-heading * 180) / Math.PI}deg`);
    }

    if (hintTimer > 0) {
      hintTimer -= dt;
      if (hintTimer <= 0) showHint(false);
    }
    try { drawMap(t); } catch (err) { loopFault('map', err); }
  }

  // ------------------------------------------------------------------- loop
  let last = performance.now();
  let perfAcc = 0, perfFrames = 0, perfGood = 0;
  // the water shader can be trimmed at runtime for weak GPUs
  function applyWaterQuality(detail) {
    if (!seaMat.userData.detail) seaMat.userData.detail = { value: 1 };
    seaMat.userData.detail.value = detail;
    const q = seaMat.uniforms;
    if (detail < 1) {
      // lighter path: one detail-normal sample instead of two, no sparkle texture reads
      if (!q.uDetail.value) q.uDetail.value = 1;
      q.uDetail.value = 0;
    } else if (q.uDetail) {
      q.uDetail.value = 1;
    }
  }
  function monitorPerf(dt) {
    perfAcc += dt; perfFrames++;
    if (perfAcc < 2.5) return;
    const fps = perfFrames / perfAcc;
    perfAcc = 0; perfFrames = 0;
    if (fps < 40 && quality > 0.6) {
      applyWaterQuality(quality <= 0.6 ? 0 : 1);
      quality = Math.max(0.6, quality - 0.15);
      renderer.setPixelRatio(DPR * quality);
      renderer.setSize(window.innerWidth, window.innerHeight, false);
      perfGood = 0;
    } else if (fps > 56) {
      perfGood++;
      if (perfGood >= 3 && quality < 1) {
        quality = Math.min(1, quality + 0.1);
        applyWaterQuality(1);
        renderer.setPixelRatio(DPR * quality);
        renderer.setSize(window.innerWidth, window.innerHeight, false);
        perfGood = 0;
      }
    } else perfGood = 0;
  }
  let idleX = 0, idleZ = 0;
  function idleCamera(t, dt) {
    // slow drift on the title screen: real metres, so the swell passes at eye level
    idleX += Math.sin(t * 0.21) * dt * 1.2;
    idleZ -= dt * 1.6;
    const surf = waterHeightAt(idleX, idleZ, t);
    feedWater(idleX, idleZ, t);
    seaMat.uniforms.uDrop.value = EYE_HEIGHT + surf * 0.35;
    camera.position.set(0, 0, 0);
    camera.lookAt(Math.sin(t * 0.07) * 300, -0.9, -600);
  }
  let loopFaults = 0;
  function loopFault(where, err) {
    loopFaults++;
    if (loopFaults <= 3) {
      console.error('[sea ' + where + ']', err);
      window.__shaderErrors.push(where + ': ' + (err && err.message ? err.message : err));
      const box = document.getElementById('shaderError');
      if (box && loopFaults === 1) {
        box.style.display = 'block';
        box.textContent = 'خطأ مؤقت في ' + where + ' — ' + String((err && err.message) || err).slice(0, 180);
        setTimeout(() => { box.style.display = 'none'; }, 6000);
      }
    }
    // recover: a skipped frame is harmless, a frozen loop is not
  }
  function frame(now) {
    requestAnimationFrame(frame);
    let dt = (now - last) / 1000;
    last = now;
    if (dt > 0.1) dt = 0.1;
    if (state !== 'playing') {
      elapsed += dt * 0.5;
      idleCamera(elapsed, dt * 0.5);
      seaMat.uniforms.uTime.value = elapsed;
      seaMat.uniforms.uCamPos.value.set(0, 0, 0);
      sea.position.set(0, 0, 0);
      sky.position.set(0, 0, 0);
      sunHalo.position.copy(SUN_DIR).multiplyScalar(20000);
      sunGlow.position.copy(sunHalo.position);
      camera.updateProjectionMatrix();
      try { drawMap(elapsed); } catch (err) { loopFault('map', err); }
      try {
        compMat.uniforms.uTime.value = elapsed;
        compMat.uniforms.uUnder.value = 0;
        compMat.uniforms.uDepthM.value = 0;
        renderPost();
      } catch (err) { loopFault('render', err); }
      return;
    }
    elapsed += dt;
    try {
      update(dt, elapsed);
    } catch (err) { loopFault('update', err); }
    try { monitorPerf(dt); } catch (err) { loopFault('perf', err); }
    try {
      compMat.uniforms.uTime.value = elapsed;
      compMat.uniforms.uUnder.value = view.underwater ? 1 : 0;
      compMat.uniforms.uDepthM.value = Math.max(0, view.depth);
      compMat.uniforms.uBloomAmt.value = view.underwater ? 0.03 + 0.16 * Math.exp(-view.depth / 200) : 0.22;
      if (window.__whiteGuard === undefined) window.__whiteGuard = 0;
      if (splitAmount > 0.02 && state === 'playing') {
        // half in, half out: the waterline rides the swell as the eye bobs
        const halfTan = Math.tan((camera.fov * Math.PI) / 360);
        const wl = 0.5 + clamp(view.y / Math.max(0.25, halfTan * 2), -0.45, 0.45);
        renderSplit(wl, wl - 0.004);
      } else {
        renderPost();
      }
      watchdog();
    } catch (err) { loopFault('render', err); }
  }

  // ---------------------------------------------------------------- resize
  function onResize() {
    const w = window.innerWidth, h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(DPR * quality);
    renderer.setSize(w, h, false);
    makeTargets();
    const map = $('map');
    const cssSize = map.clientWidth || 96;
    map.width = map.height = Math.round(cssSize * Math.min(window.devicePixelRatio || 1, 2));
  }

  // ------------------------------------------------------------------ boot
  setupControls();
  setupCamera();
  onResize();
  sea.position.set(0, 0, 0);
  drawMap(0);
  requestAnimationFrame(frame);

  window.SeaWorld = {
    view, scene, camera, renderer, reset, recenterLook, setZoom,
    // diagnostic helpers (used by the automated check)
    diagnostics: {
      shaderErrors: () => (window.__shaderErrors || []),
      lastFrameColor: () => lastProbe,
      washLevel: () => washScale,
      setWash: (v) => { washScale = clamp(v, 0, 1); },
      sampleWater: () => ({
        time: seaMat.uniforms.uTime.value,
        cam: seaMat.uniforms.uCamPos.value,
        detail: seaMat.uniforms.uDetail.value,
        horizon: '#' + seaMat.uniforms.uHorizon.value.getHexString(),
      }),
    },
  };
})();
