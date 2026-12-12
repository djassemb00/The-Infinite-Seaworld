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
  scene.fog = new THREE.Fog(HORIZON.clone(), 140, 360);

  const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.2, 2000);
  camera.position.set(0, 6, 14);

  // ---------------------------------------------------------------- light
  const SUN_DIR = new THREE.Vector3(-0.62, 0.55, -0.44).normalize();
  scene.add(new THREE.HemisphereLight(0xdff6ff, 0x1c5d78, 0.95));
  const sun = new THREE.DirectionalLight(0xfff3d6, 1.3);
  sun.position.copy(SUN_DIR).multiplyScalar(200);
  scene.add(sun);
  // the sun itself, drawn at its real angular size seen from Earth (~0.53°)
  const sunHalo = new THREE.Mesh(
    new THREE.SphereGeometry(7.5, 20, 12),
    new THREE.MeshBasicMaterial({ color: 0xfff7da, fog: false })
  );
  sunHalo.position.copy(SUN_DIR).multiplyScalar(620);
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
  sunGlow.scale.setScalar(150);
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
  const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 24, 16), skyMat);
  sky.frustumCulled = false;
  scene.add(sky);

  // --------------------------------------------------------------- textures
  // tileable normal map (ripple detail, packed xz in rg) + foam mask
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
    const wavesDef = [];
    for (let i = 0; i < 14; i++) {
      wavesDef.push({
        fx: Math.round(1 + rnd() * 5),
        fy: Math.round(1 + rnd() * 5),
        ph: rnd() * TAU,
        amp: 0.5 + rnd() * 0.9,
      });
    }
    const heightAt = (u, v) => {
      let h = 0;
      for (let i = 0; i < wavesDef.length; i++) {
        const w = wavesDef[i];
        h += w.amp * Math.sin(TAU * (w.fx * u + w.fy * v) + w.ph);
      }
      // sharper crests: push the field through a soft ridge function
      return h + 0.55 * Math.sin(h * 2.3);
    };
    const e = 1 / N;
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const u = x / N, v = y / N;
        const hL = heightAt(u - e, v), hR = heightAt(u + e, v);
        const hD = heightAt(u, v - e), hU = heightAt(u, v + e);
        // amplify the slope so the ripples actually show at a distance
        const K = 9.0;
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

  // ------------------------------------------------------------------- sea
  const seaGeo = new THREE.PlaneGeometry(1100, 1100, 128, 128);
  seaGeo.rotateX(-Math.PI / 2);

  const seaMat = new THREE.ShaderMaterial({
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: SUN_DIR.clone() },
      uCamPos: { value: new THREE.Vector3() },
      uHorizon: { value: new THREE.Color('#8fb8c9') },
      uDeep: { value: new THREE.Color('#03293e') },
      uShallow: { value: new THREE.Color('#0f8398') },
      uCrest: { value: new THREE.Color('#7fd8de') },
      uFogNear: { value: 120 },
      uFogFar: { value: 340 },
      uNormalMap: { value: waterTex.normalMap },
      uFoamMap: { value: waterTex.foamMap },
      uDetail: { value: 1 },
      uUnder: { value: 0 },
      uFogStart: { value: 0.0 },
    },
    vertexShader: `
      uniform float uTime;
      varying vec3 vWorld;
      varying vec3 vNrm;
      varying vec2 vUv;
      varying float vCrest;
      varying float vFogDepth;

      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vec2 p = wp.xz;

        // four long swells, evaluated analytically on the GPU
        float h = 0.0;
        vec2 grad = vec2(0.0);
        {
          vec2 d = vec2(0.9394, 0.3430); float k = 0.1208; float a = 0.62; float sp = 0.50;
          float ph = k * dot(d, p) - sp * uTime;
          h += a * sin(ph); grad += a * k * d * cos(ph);
        }
        {
          vec2 d = vec2(0.1205, 0.9927); float k = 0.2327; float a = 0.34; float sp = 0.80;
          float ph = k * dot(d, p) - sp * uTime;
          h += a * sin(ph); grad += a * k * d * cos(ph);
        }
        {
          vec2 d = vec2(-0.8317, 0.5552); float k = 0.4833; float a = 0.17; float sp = 1.20;
          float ph = k * dot(d, p) - sp * uTime;
          h += a * sin(ph); grad += a * k * d * cos(ph);
        }
        {
          vec2 d = vec2(0.6594, -0.7518); float k = 0.8976; float a = 0.07; float sp = 1.90;
          float ph = k * dot(d, p) - sp * uTime;
          h += a * sin(ph); grad += a * k * d * cos(ph);
        }

        vec3 n = normalize(vec3(-grad.x, 1.0, -grad.y));
        // ripple detail folded into the normal (cheap and stable)
        vec2 rp = p * 0.11;
        vec2 rip = vec2(
          sin(rp.x * 1.7 + uTime * 1.6) + sin(rp.y * 2.3 - uTime * 1.1),
          cos(rp.y * 1.9 + uTime * 1.3) + sin((rp.x - rp.y) * 2.7 + uTime * 0.8)
        ) * 0.12;
        n = normalize(vec3(n.x + rip.x, n.y, n.z + rip.y));

        wp.y += h;
        vNrm = normalize(mat3(modelMatrix) * n);
        vWorld = wp.xyz;
        vUv = wp.xz * 0.035;
        vCrest = clamp((h + 0.34) * 0.95, 0.0, 1.0);
        vec4 mv = viewMatrix * wp;
        vFogDepth = -mv.z;
        gl_Position = projectionMatrix * mv;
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
      uniform sampler2D uNormalMap;
      uniform sampler2D uFoamMap;
      uniform float uDetail;
      uniform float uUnder;
      uniform float uFogStart;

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
        vec3 V = normalize(uCamPos - vWorld);
        bool under = !gl_FrontFacing;

        // detail normals: two scrolling layers of the baked normal map
        vec3 n1 = texture2D(uNormalMap, vUv * 1.3 + vec2(uTime * 0.010, -uTime * 0.008)).rgb * 2.0 - 1.0;
        vec3 n2 = texture2D(uNormalMap, vUv * 3.4 - vec2(uTime * 0.016, uTime * 0.005)).rgb * 2.0 - 1.0;
        vec3 detail = vec3(n1.x + n2.x * 0.55, 0.0, n1.y + n2.y * 0.55) * uDetail;
        float sp = 0.0;

        float detailFade = 1.0 - smoothstep(30.0, 300.0, vFogDepth);
        vec3 N = normalize(normalize(vNrm) + detail * 0.85 * detailFade);
        if (!gl_FrontFacing) N = -N;

        // ---------- seen from underneath: Snell's window + total internal reflection
        if (under) {
          vec3 Ndown = -N;
          float c = clamp(dot(-V, Ndown), 0.0, 1.0);      // angle away from the surface normal
          float window = smoothstep(0.42, 0.50, c);        // the ~48.6 deg transparent cone
          vec3 refr = refract(V, Ndown, 1.333);
          vec3 skyUp = skyColor(refr);
          vec3 deep = mix(vec3(0.016, 0.106, 0.153), vec3(0.055, 0.290, 0.322), clamp(vCrest, 0.0, 1.0));
          vec3 colU = mix(deep, skyUp * 0.92, window);
          // the underside of the swell catches a little sunlight
          colU += vec3(0.10, 0.32, 0.36) * pow(1.0 - c, 2.0) * 0.35;
          gl_FragColor = vec4(colU, 1.0);
          return;
        }

        float NdV = clamp(dot(N, V), 0.0, 1.0);
        // cap the mirror term: real water still shows its body colour at grazing
        float fres = clamp(0.03 + 0.97 * pow(1.0 - NdV, 5.0), 0.0, 1.0);
        fres = clamp(fres * 0.78, 0.0, 0.82);

        vec3 R = reflect(-V, N);
        R.y = abs(R.y) + 0.015;
        vec3 skyRefl = skyColor(R);

        float sunUp = smoothstep(-0.05, 0.18, uSunDir.y);

        // water body: strong slope shading so every wave reads in 3D
        float depthT = clamp(vCrest * 0.85 + 0.10, 0.0, 1.0);
        vec3 body = mix(uDeep, uShallow, depthT);
        float lambert = max(dot(N, uSunDir), 0.0);
        body *= 0.42 + lambert * 1.05;
        // slopes facing away from the eye sink into shadow
        float facing = clamp(dot(N, V), 0.0, 1.0);
        body *= 0.55 + 0.75 * facing;
        float backlit = pow(clamp(dot(V, -uSunDir) * 0.5 + 0.5, 0.0, 1.0), 5.0);
        body += uCrest * backlit * vCrest * 0.65;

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
        }
        col += vec3(1.0, 0.98, 0.92) * sp * 1.5 * detailFade;

        // foam on the crests, fading out with distance
        float crestFoam = smoothstep(0.70, 0.99, vCrest);
        float fm = texture2D(uFoamMap, vUv * 2.2 + vec2(uTime * 0.008, uTime * 0.004)).a;
        float foam = smoothstep(0.55, 0.9, fm * 0.9 + crestFoam * 0.7);
        float nearFade = 1.0 - smoothstep(25.0, 170.0, vFogDepth);
        col = mix(col, vec3(0.94, 0.985, 1.0), foam * 0.5 * nearFade);

        // aerial perspective: the far water settles slightly darker than the sky
        float haze = smoothstep(uFogNear, uFogFar, vFogDepth);
        col = mix(col, uHorizon * vec3(0.93, 0.97, 1.0), haze);

        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
      }`,
  });

  const sea = new THREE.Mesh(seaGeo, seaMat);
  sea.frustumCulled = false;
  scene.add(sea);

  // camera-relative swell height (one sample, used only for the eye bobbing)
  function seaHeight(x, z, t) {
    const w0 = Math.sin(0.1208 * (0.9394 * x + 0.3430 * z) - 0.50 * t) * 0.62;
    const w1 = Math.sin(0.2327 * (0.1205 * x + 0.9927 * z) - 0.80 * t) * 0.34;
    const w2 = Math.sin(0.4833 * (-0.8317 * x + 0.5552 * z) - 1.20 * t) * 0.17;
    const w3 = Math.sin(0.8976 * (0.6594 * x - 0.7518 * z) - 1.90 * t) * 0.07;
    return w0 + w1 + w2 + w3;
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

  // =================================================================== underwater
  // Everything below is only visible (and only costs anything) while diving.
  const underwater = new THREE.Group();
  underwater.visible = false;
  scene.add(underwater);

  // --- sunlight shafts fanning down from the surface
  const shaftTex = (function () {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 256;
    const g = c.getContext('2d');
    const grd = g.createLinearGradient(0, 0, 0, 256);
    grd.addColorStop(0, 'rgba(190,240,255,0.85)');
    grd.addColorStop(0.45, 'rgba(150,225,255,0.28)');
    grd.addColorStop(1, 'rgba(120,200,255,0)');
    g.fillStyle = grd;
    // soft-edged beam
    for (let i = 0; i < 64; i++) {
      const a = Math.sin((i / 64) * Math.PI);
      g.globalAlpha = a * a;
      g.fillRect(i, 0, 1, 256);
    }
    return new THREE.CanvasTexture(c);
  })();
  const shaftMat = new THREE.MeshBasicMaterial({
    map: shaftTex, transparent: true, opacity: 0.32, depthWrite: false,
    blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
  });
  const shafts = [];
  for (let i = 0; i < 9; i++) {
    const geo = new THREE.PlaneGeometry(rand(4, 11), rand(34, 60), 1, 1);
    const m = new THREE.Mesh(geo, shaftMat);
    m.position.set(rand(-60, 60), rand(-34, -8), rand(-70, 70));
    m.rotation.z = rand(-0.16, 0.16);
    m.rotation.y = rand(0, TAU);
    underwater.add(m);
    shafts.push({ m, ph: rand(0, TAU), sp: rand(0.2, 0.5) });
  }

  // --- suspended particles drifting in the water column
  const motes = (function () {
    const N = 260;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(N * 3);
    const data = [];
    for (let i = 0; i < N; i++) {
      data.push({ x: rand(-55, 55), y: rand(-40, 2), z: rand(-55, 55), ph: rand(0, TAU), sp: rand(0.2, 0.9) });
      pos[i * 3] = data[i].x; pos[i * 3 + 1] = data[i].y; pos[i * 3 + 2] = data[i].z;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.22, color: 0xd6f6ff, transparent: true, opacity: 0.55,
      depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, fog: false,
    });
    const p = new THREE.Points(geo, mat);
    p.frustumCulled = false;
    p.renderOrder = 4;
    underwater.add(p);
    return { p, geo, data, N };
  })();

  // --- bubbles rising toward the light
  const diveBubbles = (function () {
    const N = 90;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(N * 3);
    const data = [];
    for (let i = 0; i < N; i++) {
      data.push({ x: rand(-30, 30), y: rand(-40, 2), z: rand(-30, 30), sp: rand(1.2, 3.4), r: rand(0.7, 1.9), ph: rand(0, TAU) });
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.6, map: makeBubbleTexture(), color: 0xe9fbff, transparent: true, opacity: 0.8,
      depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, fog: false,
    });
    const p = new THREE.Points(geo, mat);
    p.frustumCulled = false;
    p.renderOrder = 5;
    underwater.add(p);
    return { p, geo, data, N };
  })();

  // --- the shimmering underside of the surface, right above the diver
  const surfaceGlow = (function () {
    const N = 46;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(N * 3);
    const data = [];
    for (let i = 0; i < N; i++) {
      data.push({ x: rand(-22, 22), z: rand(-22, 22), ph: rand(0, TAU), sp: rand(0.6, 1.6), s: rand(1.2, 3.4) });
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      size: 4.2, map: makeBubbleTexture(), color: 0xbdf4ff, transparent: true, opacity: 0.3,
      depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, fog: false,
    });
    const p = new THREE.Points(geo, mat);
    p.frustumCulled = false;
    p.renderOrder = 3;
    underwater.add(p);
    return { p, geo, data, N };
  })();

  // --- depth haze: a big sphere seen from inside, tinted by depth
  const hazeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTop: { value: new THREE.Color('#1d7f96') },
      uBottom: { value: new THREE.Color('#05253a') },
      uAmount: { value: 1 },
    },
    vertexShader: `
      varying vec3 vDir;
      void main(){
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      precision highp float;
      uniform vec3 uTop;
      uniform vec3 uBottom;
      varying vec3 vDir;
      void main(){
        float t = smoothstep(-0.35, 0.55, vDir.y);
        vec3 col = mix(uBottom, uTop, t);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const haze = new THREE.Mesh(new THREE.SphereGeometry(420, 20, 14), hazeMat);
  haze.frustumCulled = false;
  underwater.add(haze);

  // ------------------------------------------------------------- view / cam
  const view = {
    x: 0, z: 0, y: 6,
    angle: Math.PI,   // where the camera looks
    speed: 0,
    maxSpeed: 17,     // km per second
    height: 3.4,
    distance: 0,      // km travelled
    underwater: false,
    depth: 0,         // metres below the surface
    depthTarget: 0,
    milestone: 0,
    edgeWarned: false,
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
  const DIVE_MAX = 100000;    // km of water column available
  const DIVE_CRUISE = 18;     // km: the comfy shallow depth you start at
  // vertical speed grows with depth: a few m/s in the sunlit layer, thousands of
  // km/s far below, capped so the trip up from the very bottom stays a short ride
  const DIVE_RATE_CAP = 4200;      // km/s
  function diveRate(depth) {
    return Math.min(8 + Math.max(0, depth) * 0.35, DIVE_RATE_CAP);
  }
  // depth waypoints, with a comparison that makes 100,000 km mean something
  const DIVE_MARKS = [
    [1, 'عمق 1 كم — ضوء الشمس ما زال يصل 🌤️'],
    [11, '11 كم — أعمق من خندق ماريانا 🕳️'],
    [100, '100 كم — فوق الغلاف الجوي للأرض 🚀'],
    [1000, '1,000 كم — 8% من قطر الأرض'],
    [6371, '6,371 كم — نصف قطر الأرض كاملًا 🌍'],
    [12742, '12,742 كم — قطر الأرض تحتك 🌍'],
    [50000, '50,000 كم — 3.6 أضعاف قطر الأرض'],
    [100000, '100,000 كم — 7.2% من قطر الشمس ☀️ — أقصى عمق']
  ];
  function setDive(on) {
    if (view.underwater === on) return;
    view.underwater = on;
    view.depthTarget = on ? DIVE_CRUISE : 0;
    if (on) view.depth = Math.max(view.depth, DIVE_CRUISE);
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
    view.underwater = false; view.depth = 0; view.depthTarget = 0; view.depthVel = 0; view.diveMark = 0;
    underwater.visible = false;
    if (el.depthBox) el.depthBox.classList.remove('on');
    if (el.diveBtn) el.diveBtn.classList.remove('on');
    if (el.pad) el.pad.classList.remove('dive');
    if (el.diveCtrl) el.diveCtrl.classList.remove('on');
    if (el.boostLabel) el.boostLabel.textContent = 'تعزيز';
    input.ascend = 0;
    if (audio.noise) { audio.noise.bp.type = 'bandpass'; audio.noise.bp.frequency.value = 520; }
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

    const boost = input.boost ? 1 : 0;
    let target;
    if (view.underwater) {
      // swimming: cruise forward by itself, boost to sprint, no reverse needed
      const cruise = 4.2;
      target = cruise + (boost ? 5.5 : 0) + throttle * 3.2;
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
    seaMat.uniforms.uTime.value = t;
    seaMat.uniforms.uCamPos.value.copy(camera.position);

    // ---- surface vs. underwater eye
    const surfY = seaHeight(view.x, view.z, t);
    if (view.underwater) {
      // vertical: big ▲/▼ buttons, the stick's up/down axis, or W/S / arrows
      let ascend = input.ascend;
      if (keys['arrowup'] || keys['w']) ascend += 1;
      if (keys['arrowdown'] || keys['s']) ascend -= 1;
      if (pad.active) ascend += -pad.dy * 0.9;
      ascend = clamp(ascend, -1, 1);
      // vertical speed ramps with depth: metres/s in the shallows, km/s below
      // vertical glide: gentle near the surface, then a huge, capped speed so the
      // whole 100,000 km column is navigable in well under a minute either way
      const vmax = -ascend * diveRate(view.depth);
      view.depthVel = lerp(view.depthVel || 0, vmax, 1 - Math.pow(0.02, dt));
      if (Math.abs(ascend) < 0.02) view.depthVel = lerp(view.depthVel || 0, 0, 1 - Math.pow(0.15, dt));
      view.depth = clamp(view.depth + view.depthVel * dt, 1.2, DIVE_MAX);
      if (view.depth <= 1.25 && (view.depthVel || 0) > 0) view.depthVel = 0;
      if (view.depth >= DIVE_MAX - 0.5 && (view.depthVel || 0) < 0) view.depthVel = 0;
      view.depthTarget = view.depth;
      // breaking the surface clears the dive mode
      if (ascend > 0.15 && view.depthTarget <= 2.6) setDive(false);
      view.ascendSm = lerp(view.ascendSm || 0, ascend, 1 - Math.pow(0.05, dt));
    }
    if (!view.underwater) {
      view.depth = lerp(view.depth, 0, 1 - Math.pow(0.25, dt));
      view.depthVel = 0;
    }
    const submerged = view.underwater || view.depth > 0.8;

    seaMat.uniforms.uUnder.value = submerged ? 1 : 0;
    if (submerged) {
      view.y = lerp(view.y, surfY - Math.max(view.depth, 0.8), 1 - Math.pow(0.05, dt));
      camera.position.set(view.x, view.y, view.z);
      // look slightly upward, toward the light, while diving
      const pitch = 0.10 + Math.min(view.depth / 500, 1) * 0.10 - (view.ascendSm || 0) * 0.16;
      camera.lookAt(
        view.x + fx * 60,
        view.y + pitch * 60 + Math.sin(t * 0.5) * 0.6,
        view.z + fz * 60
      );
      camera.fov = lerp(camera.fov, 74, 1 - Math.pow(0.08, dt));
    } else {
      view.y = lerp(view.y, view.height + surfY * 0.9, 1 - Math.pow(0.02, dt));
      camera.position.set(view.x, view.y, view.z);
      camera.lookAt(
        view.x + fx * 60,
        view.y - 1.15 + Math.sin(t * 0.7) * 0.22,
        view.z + fz * 60
      );
      camera.fov = lerp(camera.fov, 62 + Math.min(Math.abs(view.speed) / view.maxSpeed, 1.4) * 8, 1 - Math.pow(0.08, dt));
    }
    camera.fov = lerp(camera.fov, 62 + Math.min(Math.abs(view.speed) / view.maxSpeed, 1.4) * 8, 1 - Math.pow(0.08, dt));
    camera.updateProjectionMatrix();

    // ---- underwater volume (light shafts, motes, bubbles, depth haze)
    underwater.visible = submerged;
    if (submerged) {
      // light decays exponentially: bright turquoise near the surface, ink black below
      const lum = Math.exp(-view.depth / 1800);          // sunlight reach
      const dark = 1 - lum;
      underwater.position.set(view.x, 0, view.z);
      haze.position.set(0, -view.depth * 0.35, 0);
      hazeMat.uniforms.uAmount.value = 1;
      hazeMat.uniforms.uTop.value.setRGB(
        lerp(0.113, 0.004, dark), lerp(0.498, 0.020, dark), lerp(0.588, 0.035, dark)
      );
      hazeMat.uniforms.uBottom.value.setRGB(
        lerp(0.020, 0.0, dark), lerp(0.145, 0.004, dark), lerp(0.227, 0.010, dark)
      );
      for (let i = 0; i < shafts.length; i++) {
        const sh = shafts[i];
        sh.m.position.y = lerp(sh.m.position.y, -Math.min(view.depth, 60) * 0.55 - 6 + Math.sin(t * sh.sp + sh.ph) * 2, 1 - Math.pow(0.2, dt));
        sh.m.rotation.z = Math.sin(t * sh.sp * 0.7 + sh.ph) * 0.2;
        sh.m.visible = lum > 0.06;
      }
      shaftMat.opacity = 0.40 * lum;

      const mp = motes.geo.attributes.position.array;
      for (let i = 0; i < motes.N; i++) {
        const m = motes.data[i];
        m.y += m.sp * dt * 0.25;
        m.x += Math.sin(t * 0.4 + m.ph) * dt * 0.35;
        if (m.y > 1.5) { m.y = -58 - rand(0, 12); m.x = rand(-55, 55); m.z = rand(-55, 55); }
        mp[i * 3] = m.x; mp[i * 3 + 1] = m.y; mp[i * 3 + 2] = m.z;
      }
      motes.geo.attributes.position.needsUpdate = true;

      const bp = diveBubbles.geo.attributes.position.array;
      for (let i = 0; i < diveBubbles.N; i++) {
        const b = diveBubbles.data[i];
        b.y += b.sp * dt;
        b.x += Math.sin(t * 1.3 + b.ph) * dt * 0.5;
        if (b.y > 1.0) { b.y = -58 - rand(0, 10); b.x = rand(-30, 30); b.z = rand(-30, 30); }
        bp[i * 3] = b.x; bp[i * 3 + 1] = b.y; bp[i * 3 + 2] = b.z;
      }
      diveBubbles.geo.attributes.position.needsUpdate = true;
      // the drifting volume travels with the diver
      motes.p.position.y = -view.depth;
      diveBubbles.p.position.y = -view.depth;
      motes.p.material.opacity = 0.12 + lum * 0.45;
      diveBubbles.p.material.opacity = 0.15 + lum * 0.65;

      const gp2 = surfaceGlow.geo.attributes.position.array;
      for (let i = 0; i < surfaceGlow.N; i++) {
        const g = surfaceGlow.data[i];
        gp2[i * 3] = Math.sin(t * 0.3 + g.ph) * 6 + g.x;
        gp2[i * 3 + 1] = -0.5 + Math.sin(t * 0.8 + g.ph) * 0.35;
        gp2[i * 3 + 2] = Math.cos(t * 0.25 + g.ph) * 6 + g.z;
      }
      surfaceGlow.geo.attributes.position.needsUpdate = true;
    }
    sunHalo.position.copy(sky.position).add(SUN_DIR.clone().multiplyScalar(620));
    sunGlow.position.copy(sunHalo.position);

    // waves get louder with speed
    if (audio.noise) {
      const s01 = Math.min(Math.abs(view.speed) / view.maxSpeed, 1.4);
      if (submerged) {
        audio.noise.gain.gain.value = 0.10 + s01 * 0.06;
        audio.noise.bp.frequency.value = 240 + s01 * 140;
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
        const d = Math.max(0, view.depth);
        el.depthNum.textContent = d >= 1000
          ? (d / 1000).toLocaleString('en-US', { maximumFractionDigits: d >= 10000 ? 0 : 1 })
          : Math.round(d).toLocaleString('en-US');
        if (el.depthUnit) el.depthUnit.textContent = d >= 1000 ? 'كم' : 'م';
        if (el.depthScale) {
          if (d >= 50) {
            const pct = (d / SUN_DIAMETER_KM) * 100;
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
  function idleCamera(t) {
    // slow drift on the title screen: just water moving by
    camera.position.set(Math.sin(t * 0.05) * 4, 5.5 + Math.sin(t * 0.4) * 0.6, 12 + Math.cos(t * 0.06) * 4);
    camera.lookAt(Math.sin(t * 0.05) * 8, 3.1, -40);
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
      idleCamera(elapsed);
      seaMat.uniforms.uTime.value = elapsed;
      seaMat.uniforms.uCamPos.value.copy(camera.position);
      sky.position.set(camera.position.x, 0, camera.position.z);
      sunHalo.position.copy(sky.position).add(SUN_DIR.clone().multiplyScalar(620));
      sunGlow.position.copy(sunHalo.position);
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
  drawMap(0);
  requestAnimationFrame(frame);

  window.SeaWorld = {
    view, scene, camera, renderer, reset,
    // diagnostic helpers (used by the automated check)
    diagnostics: {
      shaderErrors: () => (window.__shaderErrors || []),
      sampleWater: () => ({
        time: seaMat.uniforms.uTime.value,
        cam: seaMat.uniforms.uCamPos.value,
        detail: seaMat.uniforms.uDetail.value,
        horizon: '#' + seaMat.uniforms.uHorizon.value.getHexString(),
      }),
    },
  };
})();
