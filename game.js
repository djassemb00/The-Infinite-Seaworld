/* =========================================================================
   The Infinite Seaworld — عالم البحار اللانهائي
   Open-world low-poly ocean for mobile browsers.
   Pure HTML + Three.js (r149, bundled locally). No external assets.
   ========================================================================= */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (a, b) => a + Math.random() * (b - a);
  const TAU = Math.PI * 2;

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
  function pickPixelRatio() {
    const d = Math.min(window.devicePixelRatio || 1, screen.width > 900 ? 1.75 : 2);
    return Math.min(d, 1.6);
  }
  DPR = pickPixelRatio();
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
  const hemi = new THREE.HemisphereLight(0xdff6ff, 0x1c5d78, 0.95);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff3d6, 1.25);
  sun.position.set(-0.55, 0.72, -0.42).multiplyScalar(200);
  scene.add(sun);
  const sunHalo = new THREE.Mesh(
    new THREE.SphereGeometry(26, 20, 12),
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
  sea.renderOrder = -1; // draw before every other transparent effect
  scene.add(sea);
  // dark deep-water plane far below: gives the shallows their depth
  const seaFloor = new THREE.Mesh(
    new THREE.PlaneGeometry(1200, 1200),
    new THREE.MeshPhongMaterial({ color: 0x0a4664 })
  );
  seaFloor.rotation.x = -Math.PI / 2;
  seaFloor.position.y = -17;
  scene.add(seaFloor);

  // simple baked foam texture
  const texCache = {};
  function makeFoamTexture() {
    if (texCache.foam) return texCache.foam;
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
    texCache.foam = t;
    return t;
  }
  const foamTex = makeFoamTexture();
  foamTex.repeat.set(9, 9);

  // foam patches near the surface
  const foamMat = new THREE.PointsMaterial({
    size: 16,
    map: foamTex,
    transparent: true,
    opacity: 0.75,
    depthWrite: false,
    color: 0xffffff,
    sizeAttenuation: true,
  });
  const foamCount = 260;
  const foamGeo = new THREE.BufferGeometry();
  const foamPos = new Float32Array(foamCount * 3);
  for (let i = 0; i < foamCount; i++) {
    foamPos[i * 3] = rand(-260, 260);
    foamPos[i * 3 + 1] = rand(0.45, 1.4);
    foamPos[i * 3 + 2] = rand(-260, 260);
  }
  foamGeo.setAttribute('position', new THREE.BufferAttribute(foamPos, 3));
  const foam = new THREE.Points(foamGeo, foamMat);
  foam.renderOrder = 1;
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
  hull.scale.set(1, 1, 1);
  boat.add(hull);
  // tapered bow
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
  const sailGeo = new THREE.PlaneGeometry(3.0, 3.6, 1, 3);
  const sailMat = new THREE.MeshPhongMaterial({
    color: 0xfdfaf2, side: THREE.DoubleSide, flatShading: true, shininess: 4,
  });
  const sail = new THREE.Mesh(sailGeo, sailMat);
  sail.position.set(0, 3.5, 0.05);
  sail.rotation.y = Math.PI / 2 + 0.5;
  boat.add(sail);
  const boom = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.1, 0.1), darkWood);
  boom.position.set(0, 1.75, 0);
  boat.add(boom);
  const flagGeo = new THREE.PlaneGeometry(0.9, 0.5, 1, 1);
  const flagMat = new THREE.MeshPhongMaterial({ color: 0xff5a3c, side: THREE.DoubleSide, flatShading: true });
  const flag = new THREE.Mesh(flagGeo, flagMat);
  flag.position.set(0.5, 5.75, 0);
  boat.add(flag);

  // lantern bow light
  const lantern = new THREE.Mesh(
    new THREE.SphereGeometry(0.16, 8, 6),
    new THREE.MeshBasicMaterial({ color: 0xffd27a })
  );
  lantern.position.set(0, 1.15, 3.1);
  boat.add(lantern);
  const lanternLight = new THREE.PointLight(0xffb84d, 0.9, 16, 2);
  lanternLight.position.copy(lantern.position);
  boat.add(lanternLight);

  // player (captain) — seen from a chase camera, so keep it simple & charming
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

  // -------------------------------------------------------------- bubbles
  const bubbles = (function () {
    const N = 420;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(N * 3);
    const data = [];
    for (let i = 0; i < N; i++) {
      data.push({ ox: rand(-16, 16), oz: rand(-16, 16), oy: rand(-14, 3), sp: rand(0.5, 1.7) });
      pos[i * 3 + 1] = -999;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.22, color: 0xe9fbff, transparent: true, opacity: 0.8, depthWrite: false,
    });
    const p = new THREE.Points(geo, mat);
    p.frustumCulled = false;
    p.renderOrder = 2;
    scene.add(p);
    return { points: p, geo, data, N };
  })();

  // ------------------------------------------------------------- islands
  const islands = [];
  const ISLAND_MATS = [0xe8d9a8, 0xdfcf99, 0xf0e3bb].map(
    (c) => new THREE.MeshPhongMaterial({ color: c, flatShading: true, shininess: 2 })
  );
  const rockMat = new THREE.MeshPhongMaterial({ color: 0x8d9499, flatShading: true });
  const grassMat = new THREE.MeshPhongMaterial({ color: 0x6cbf5b, flatShading: true });
  const palmTrunkMat = new THREE.MeshPhongMaterial({ color: 0x8b5a33, flatShading: true });
  const palmLeafMat = new THREE.MeshPhongMaterial({ color: 0x3f9e4d, flatShading: true, side: THREE.DoubleSide });

  const palmLeafGeo = (() => {
    const g = new THREE.ConeGeometry(0.42, 2.6, 3, 1);
    g.translate(0, 1.3, 0);
    g.scale(1, 1, 0.28);
    return g;
  })();

  // one shared tapered trunk for every palm (single draw call per island)
  const palmTrunkGeo = (() => {
    const g = new THREE.CylinderGeometry(0.11, 0.22, 4.6, 5, 1);
    g.translate(0, 2.3, 0);
    return g;
  })();
  const nutGeo = new THREE.SphereGeometry(0.14, 6, 5);
  const nutMat = new THREE.MeshPhongMaterial({ color: 0x6b4a2a, flatShading: true });
  const leafMatrix = new THREE.Matrix4();
  const leafQuat = new THREE.Quaternion();
  const leafEuler = new THREE.Euler();

  function makePalm(scale) {
    const palm = new THREE.Group();
    const trunk = new THREE.Mesh(palmTrunkGeo, palmTrunkMat);
    trunk.rotation.z = rand(-0.08, 0.08);
    palm.add(trunk);

    // crown: 7 leaves merged into a single InstancedMesh
    const crown = new THREE.InstancedMesh(palmLeafGeo, palmLeafMat, 7);
    for (let i = 0; i < 7; i++) {
      leafEuler.set(0, (i / 7) * TAU + rand(-0.2, 0.2), 0.58 + (i % 2) * 0.2 + rand(-0.08, 0.08));
      leafQuat.setFromEuler(leafEuler);
      leafMatrix.compose(new THREE.Vector3(0, 4.5, 0), leafQuat, new THREE.Vector3(1, 1, 1));
      crown.setMatrixAt(i, leafMatrix);
    }
    crown.instanceMatrix.needsUpdate = true;
    palm.add(crown);

    const nut = new THREE.Mesh(nutGeo, nutMat);
    nut.position.set(0.22, 4.3, 0.2);
    palm.add(nut);
    palm.scale.setScalar(scale);

    return palm;
  }

  function makeIsland(x, z, radius, opts) {
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    const seed = Math.random() * 10;
    const sand = new THREE.Mesh(new THREE.IcosahedronGeometry(radius, 1), ISLAND_MATS[Math.floor(seed * 3) % 3]);
    const posAttr = sand.geometry.attributes.position;
    for (let i = 0; i < posAttr.count; i++) {
      const vx = posAttr.getX(i), vy = posAttr.getY(i), vz = posAttr.getZ(i);
      const n = Math.sin(vx * 1.7 + seed) * Math.cos(vz * 1.9 - seed) * 0.06;
      posAttr.setXYZ(i, vx * (1 + n), vy * (1 + n), vz * (1 + n));
    }
    sand.geometry.computeVertexNormals();
    sand.scale.set(1, 0.42, 1);
    sand.position.y = -radius * 0.16;
    group.add(sand);

    const top = new THREE.Mesh(new THREE.IcosahedronGeometry(radius * 0.58, 1), grassMat);
    top.scale.set(1, 0.34, 1);
    top.position.y = radius * 0.24;
    group.add(top);

    // palms
    const palmCount = 2 + ((Math.random() * 3) | 0);
    for (let i = 0; i < palmCount; i++) {
      const a = Math.random() * TAU;
      const r = radius * rand(0.15, 0.5);
      const palm = makePalm(rand(0.85, 1.35) * (radius / 9 + 0.55));
      palm.position.set(Math.cos(a) * r, radius * 0.3, Math.sin(a) * r);
      group.add(palm);
    }
    // rocks
    for (let i = 0; i < 3; i++) {
      const a = Math.random() * TAU;
      const r = radius * rand(0.7, 1.0);
      const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(radius * rand(0.08, 0.15), 0), rockMat);
      rock.position.set(Math.cos(a) * r, radius * 0.02, Math.sin(a) * r);
      rock.rotation.set(rand(0, 3), rand(0, 3), rand(0, 3));
      group.add(rock);
    }
    scene.add(group);
    const island = { group, x, z, radius, phase: Math.random() * TAU, active: true };
    islands.push(island);
    return island;
  }

  // ------------------------------------------------------ lighthouses
  const lighthouseTrunkMat = new THREE.MeshPhongMaterial({ color: 0xf6f2ea, flatShading: true });
  const lighthouseStripeMat = new THREE.MeshPhongMaterial({ color: 0xff5a3c, flatShading: true });
  const lighthouseLampMat = new THREE.MeshBasicMaterial({ color: 0xffe08a });
  const lighthouseGlowMat = new THREE.SpriteMaterial({
    map: makeFoamTexture(), color: 0xffd27a, transparent: true, opacity: 0.9,
    depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const lighthouses = [];
  function makeLighthouse(x, z, scale, baseY) {
    const g = new THREE.Group();
    g.position.set(x, baseY || 0, z);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 2.1, 0.9, 8), rockMat);
    base.position.y = 0.35;
    g.add(base);
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 1.15, 7.2, 8, 4), lighthouseTrunkMat);
    tower.position.y = 4.3;
    g.add(tower);
    for (let i = 0; i < 2; i++) {
      const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.95 - i * 0.17, 1.06 - i * 0.17, 1.1, 8, 1), lighthouseStripeMat);
      stripe.position.y = 2.7 + i * 2.5;
      g.add(stripe);
    }
    const gallery = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.0, 0.22, 8), lighthouseStripeMat);
    gallery.position.y = 8.0;
    g.add(gallery);
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.52, 0.9, 8), lighthouseLampMat);
    lamp.position.y = 8.6;
    g.add(lamp);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(0.78, 0.9, 8), lighthouseStripeMat);
    roof.position.y = 9.5;
    g.add(roof);
    const glow = new THREE.Sprite(lighthouseGlowMat);
    glow.scale.setScalar(3.2);
    glow.position.y = 8.6;
    g.add(glow);
    const beam = new THREE.PointLight(0xffd27a, 1.1, 46, 2);
    beam.position.y = 8.6;
    g.add(beam);
    g.scale.setScalar(scale || 1);
    scene.add(g);
    lighthouses.push({ group: g, x, z, glow, lamp, phase: Math.random() * TAU, far: false, baseY: baseY || 0 });
  }

  // starting archipelago
  makeIsland(9, -46, 8.5);
  makeIsland(-34, -84, 11);
  makeIsland(48, -26, 7.5);
  makeIsland(-52, 14, 9.5);
  makeIsland(26, 34, 6.5);
  makeLighthouse(9, -46, 1.05, 3.4);

  // ------------------------------------------------------------- treasure
  const gems = []; // {mesh, halo, light, collected, x,y,z}
  const gemMat = new THREE.MeshPhongMaterial({
    color: 0xffd84d, emissive: 0x8a5f00, shininess: 140, flatShading: true,
  });
  const haloMat = new THREE.MeshBasicMaterial({
    color: 0xffe9a3, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false,
  });
  const gemGeo = new THREE.OctahedronGeometry(0.62, 0);
  const haloTex = makeFoamTexture();
  const haloSpriteMat = new THREE.SpriteMaterial({
    map: haloTex, color: 0xffdf8a, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const ringGeo = new THREE.RingGeometry(1.15, 1.45, 10);

  function spawnGem(x, z, islandIdx) {
    const group = new THREE.Group();
    group.position.set(x, 2.4, z);
    const mesh = new THREE.Mesh(gemGeo, gemMat);
    mesh.scale.set(1, 1.35, 1);
    group.add(mesh);
    const glow = new THREE.Sprite(haloSpriteMat);
    glow.scale.setScalar(3.4);
    glow.renderOrder = 5;
    group.add(glow);
    const ring = new THREE.Mesh(ringGeo, haloMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = -1.9;
    group.add(ring);
    scene.add(group);
    gems.push({ group, mesh, ring, glow, x, z, islandIdx, collected: false, t: Math.random() * 5 });
  }

  // crystals / coral
  const crystalColors = [0x9b5de5, 0x00c2a8, 0xff5d8f, 0x2ec4e6, 0xffbe3d];
  const crystalMats = crystalColors.map(
    (c) => new THREE.MeshPhongMaterial({ color: c, emissive: new THREE.Color(c).multiplyScalar(0.3), flatShading: true, shininess: 120 })
  );
  const crystalGeo = new THREE.ConeGeometry(0.22, 1.4, 5, 1);
  const crystals = []; // {group, x, z}
  function makeCrystals(x, z, n) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(crystalGeo, crystalMats[(Math.random() * crystalMats.length) | 0]);
      m.position.set(rand(-0.9, 0.9), rand(0.2, 0.6), rand(-0.9, 0.9));
      m.rotation.set(rand(-0.5, 0.5), rand(0, TAU), rand(-0.5, 0.5));
      m.scale.setScalar(rand(0.6, 1.5));
      g.add(m);
    }
    scene.add(g);
    crystals.push({ group: g, x, z });
    return g;
  }

  // dolphins / fish schools
  const fishMat = new THREE.MeshPhongMaterial({ color: 0x7fb7d1, flatShading: true });
  const fishGeo = new THREE.ConeGeometry(0.12, 0.65, 4);
  fishGeo.rotateX(Math.PI / 2);
  const schools = [];
  for (let s = 0; s < 9; s++) {
    const count = 7 + ((Math.random() * 7) | 0);
    const mesh = new THREE.InstancedMesh(fishGeo, fishMat, count);
    mesh.frustumCulled = false;
    const items = [];
    for (let i = 0; i < count; i++) {
      items.push({ ox: rand(-2.2, 2.2), oy: rand(-1.0, 1.0), oz: rand(-2.2, 2.2), ph: rand(0, TAU) });
    }
    scene.add(mesh);
    schools.push({
      mesh, items, count,
      cx: rand(-180, 180), cz: rand(-180, 180), cy: rand(-4.2, -1.4),
      ang: Math.random() * TAU, speed: rand(1.8, 4.2),
    });
  }

  // ----------------------------------------------------------------- seagulls
  const gullMat = new THREE.MeshPhongMaterial({ color: 0xffffff, flatShading: true, side: THREE.DoubleSide });
  const gulls = [];
  const gullWingGeo = new THREE.BoxGeometry(1.1, 0.05, 0.3);
  gullWingGeo.translate(0.55, 0, 0);
  for (let i = 0; i < 7; i++) {
    const g = new THREE.Group();
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.22, 6, 4), gullMat);
    b.scale.set(1, 0.8, 1.7);
    g.add(b);
    const wl = new THREE.Mesh(gullWingGeo, gullMat);
    const wr = new THREE.Mesh(gullWingGeo, gullMat);
    wr.rotation.y = Math.PI;
    g.add(wl, wr);
    scene.add(g);
    gulls.push({ g, wl, wr, r: rand(8, 30), h: rand(9, 22), ang: Math.random() * TAU, sp: rand(0.25, 0.6), ph: rand(0, 9) });
  }

  // ------------------------------------------------------------- spawner
  function nearIsland(x, z, pad) {
    for (const isl of islands) {
      if (Math.hypot(x - isl.x, z - isl.z) < isl.radius * 0.95 + (pad || 4)) return true;
    }
    return false;
  }

  let gemSpawnTimer = 0;
  let beaconTimer = 0;
  function ensureGems(n) {
    let active = gems.filter((g) => !g.collected);
    while (active.length < n) {
      let x = 0, z = 0;
      for (let tries = 0; tries < 8; tries++) {
        const a = Math.random() * TAU;
        const d = rand(40, 150);
        x = ship.x + Math.cos(a) * d;
        z = ship.z + Math.sin(a) * d;
        if (!nearIsland(x, z, 5)) break;
      }
      spawnGem(x, z, -1);
      active = gems.filter((g) => !g.collected);
      // sprinkle scenery around the new gem (kept within tight budget)
      if (Math.random() < 0.35 && islands.length < 13) {
        const ix = x + rand(-26, 26), iz = z + rand(-26, 26);
        if (Math.hypot(ix - x, iz - z) > 14 && Math.hypot(ix - ship.x, iz - ship.z) > 30) {
          makeIsland(ix, iz, rand(4.5, 9));
        }
      }
      if (crystals.length < 26) makeCrystals(x + rand(-9, 9), z + rand(-9, 9), 5);
      if (gems.length > 40) break;
    }
  }

  // --------------------------------------------------------- beacons
  let beacon = null;
  function ensureBeacon() {
    if (beacon && Math.hypot(beacon.x - ship.x, beacon.z - ship.z) < 230) return;
    const a = Math.random() * TAU;
    const d = rand(120, 200);
    const x = ship.x + Math.cos(a) * d;
    const z = ship.z + Math.sin(a) * d;
    if (beacon) {
      scene.remove(beacon.group);
      const idx = lighthouses.indexOf(beacon);
      if (idx >= 0) lighthouses.splice(idx, 1);
    }
    makeLighthouse(x, z, rand(0.85, 1.2));
    beacon = lighthouses[lighthouses.length - 1];
  }

  // --------------------------------------------------------- world recycle
  const WORLD_R = 300;
  let islandTimer = 0;
  function recycleWorld(dt) {
    for (let i = islands.length - 1; i >= 0; i--) {
      const isl = islands[i];
      const d = Math.hypot(isl.x - ship.x, isl.z - ship.z);
      if (d > WORLD_R) {
        scene.remove(isl.group);
        isl.group.traverse((o) => {
          if (o.isMesh && o.geometry && o.geometry !== palmLeafGeo) o.geometry.dispose();
        });
        islands.splice(i, 1);
      }
    }
    for (let i = gems.length - 1; i >= 0; i--) {
      const gm = gems[i];
      const d = Math.hypot(gm.x - ship.x, gm.z - ship.z);
      if (d > WORLD_R) {
        scene.remove(gm.group);
        gems.splice(i, 1);
      }
    }
    for (let i = crystals.length - 1; i >= 0; i--) {
      const c = crystals[i];
      if (Math.hypot(c.x - ship.x, c.z - ship.z) > 260) {
        scene.remove(c.group);
        crystals.splice(i, 1);
      }
    }
    // spawn new islands ahead in the ring so the sea is truly infinite
    islandTimer += dt;
    if (islands.length < 12 && islandTimer > 0.8) {
      islandTimer = 0;
      const a = Math.random() * TAU;
      const d = rand(190, 270);
      makeIsland(ship.x + Math.cos(a) * d, ship.z + Math.sin(a) * d, rand(5, 13));
    }
    ensureGems(10);
  }

  // --------------------------------------------------------------- world
  // procedurally-tiled endless water: move the tile, keep it centred
  function wrapTile() {
    sea.position.x = Math.round(ship.x / 25) * 25;
    sea.position.z = Math.round(ship.z / 25) * 25;
    seaFloor.position.x = sea.position.x;
    seaFloor.position.z = sea.position.z;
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

  // ------------------------------------------------------------------ ship
  const ship = {
    x: 0, z: 0,
    vx: 0, vz: 0,
    angle: Math.PI,        // heading, +Z forward initially... we steer with left/right
    speed: 0,
    maxSpeed: 17,
    turn: 0,
    bob: 0,
    boost: 0,
    gold: 0,
  };
  const anchor = { x: 0, z: 0 };

  const input = { left: false, right: false, up: false, down: false, boost: false };
  const keys = {};

  // -------------------------------------------------------------- UI refs
  const el = {
    gold: $('gold'),
    speed: $('speedNum'),
    speedBar: $('speedBar'),
    dist: $('dist'),
    pad: $('pad'),
    knob: $('knob'),
    boost: $('boostBtn'),
    toast: $('toast'),
    splash: $('splash'),
    compass: $('compass'),
    dial: $('dial'),
    pause: $('pause'),
    pauseScore: $('pauseScore'),
  };
  function toast(msg, ms) {
    el.toast.textContent = msg;
    el.toast.classList.add('show');
    clearTimeout(el.toast._t);
    el.toast._t = setTimeout(() => el.toast.classList.remove('show'), ms || 1600);
  }

  // -------------------------------------------------------- touch joystick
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

    // gyro — optional, iOS asks permission from a user gesture
    const gyroBtn = $('gyro');
    if (gyroBtn) gyroBtn.addEventListener('click', async () => {
      try {
        if (typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) {
          const res = await DeviceOrientationEvent.requestPermission();
          if (res !== 'granted') return toast('لم يتم السماح بإذن الحركة');
        }
        window.addEventListener('deviceorientation', onTilt);
        gyroBtn.classList.add('on');
        toast('وضع إمالة الهاتف مفعّل');
      } catch (err) { toast('هذا الجهاز لا يدعم المستشعر'); }
    });

    $('startBtn').addEventListener('click', startGame);
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', () => setTimeout(onResize, 250));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) pauseGame();
    });
    $('resumeBtn').addEventListener('click', resumeGame);
    $('newBtn').addEventListener('click', () => { pauseGame(false); resetGame(); });
    $('soundBtn').addEventListener('click', toggleSound);
    $('pauseBtn').addEventListener('click', () => togglePause());
  }

  let tilt = null;
  function onTilt(e) {
    if (e.gamma == null) return;
    tilt = clamp(e.gamma / 28, -1, 1);
  }

  // --------------------------------------------------------------- audio
  const audio = { ctx: null, master: null, engine: null, lp: null, gain: null, on: true };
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

    // engine drone (sawtooth through low-pass)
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
    g.gain.value = 0.0;
    osc.connect(lp); osc2.connect(lp); lp.connect(g); g.connect(master);
    osc.start(); osc2.start();
    audio.engine = { osc, osc2, lp, gain: g };

    // surf / wind noise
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
    const ng = ctx.createGain();
    ng.gain.value = 0.16;
    src.connect(bp); bp.connect(ng); ng.connect(master);
    src.start();
    audio.noise = { gain: ng, bp };
  }

  function blip(freq, dur, type, vol, slideTo) {
    if (!audio.ctx || !audio.on) return;
    const ctx = audio.ctx;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, ctx.currentTime);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, ctx.currentTime + dur);
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(vol || 0.25, ctx.currentTime + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
    o.connect(g); g.connect(audio.master);
    o.start(); o.stop(ctx.currentTime + dur + 0.05);
  }
  function chime() {
    blip(880, 0.16, 'triangle', 0.3);
    setTimeout(() => blip(1320, 0.22, 'triangle', 0.24), 90);
    setTimeout(() => blip(1760, 0.3, 'triangle', 0.18), 180);
  }
  function toggleSound() {
    audio.on = !audio.on;
    $('soundBtn').textContent = audio.on ? '🔊' : '🔇';
    if (audio.master) audio.master.gain.value = audio.on ? 0.5 : 0;
    toast(audio.on ? 'الصوت مفعّل' : 'الصوت مكتوم');
  }

  // ------------------------------------------------------------- wake
  const wake = (function () {
    const N = 70;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) pos[i * 3 + 1] = -999;
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      size: 3.4, map: foamTex, transparent: true, opacity: 0.62,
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

  // ------------------------------------------------------------- particles
  const sparks = (function () {
    const N = 90;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(N * 3);
    const col = new Float32Array(N * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.42, vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    points.renderOrder = 4;
    scene.add(points);
    const parts = [];
    for (let i = 0; i < N; i++) parts.push({ life: 0, x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0 });
    return { geo, parts, N, points, cursor: 0 };
  })();

  function burst(x, y, z, nColor) {
    const c = new THREE.Color(nColor || 0xffd75e);
    const col = sparks.geo.attributes.color.array;
    for (let i = 0; i < 26; i++) {
      const idx = sparks.cursor;
      const p = sparks.parts[idx];
      sparks.cursor = (idx + 1) % sparks.N;
      p.life = rand(0.6, 1.3);
      p.x = x; p.y = y; p.z = z;
      const a = Math.random() * TAU, e = rand(-0.4, 1);
      const sp = rand(2, 7);
      p.vx = Math.cos(a) * sp; p.vz = Math.sin(a) * sp; p.vy = e * sp;
      const i3 = idx * 3;
      col[i3] = c.r; col[i3 + 1] = c.g; col[i3 + 2] = c.b;
    }
    sparks.geo.attributes.color.needsUpdate = true;
  }
  function updateSparks(dt) {
    const pos = sparks.geo.attributes.position.array;
    for (let i = 0; i < sparks.N; i++) {
      const p = sparks.parts[i];
      if (p.life > 0) {
        p.life -= dt;
        p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
        p.vy -= 7.5 * dt;
        pos[i * 3] = p.x; pos[i * 3 + 1] = p.y; pos[i * 3 + 2] = p.z;
      } else {
        pos[i * 3 + 1] = -999;
      }
    }
    sparks.geo.attributes.position.needsUpdate = true;
  }

  // ------------------------------------------------------------ game state
  let state = 'splash'; // splash | playing | paused
  let best = Number(localStorage.getItem('seaworld_best') || 0);
  $('best').textContent = best;

  function startGame() {
    el.splash.classList.add('hide');
    state = 'playing';
    initAudio();
    if (audio.ctx && audio.ctx.state === 'suspended') audio.ctx.resume();
    ensureGems(10);
    toast('أبحر واجمع الكنوز المضيئة ✨', 2600);
  }
  function resetGame() {
    ship.x = 0; ship.z = 0; ship.vx = ship.vz = 0; ship.speed = 0; ship.angle = Math.PI; ship.gold = 0;
    anchor.x = 0; anchor.z = 0;
    // clear & reseed
    islands.slice().forEach((i) => { scene.remove(i.group); });
    islands.length = 0;
    gems.slice().forEach((g) => scene.remove(g.group));
    gems.length = 0;
    crystals.slice().forEach((c) => scene.remove(c.group));
    crystals.length = 0;
    wake.parts.forEach((p) => { p.life = 0; });
    makeIsland(9, -46, 8.5);
    makeIsland(-34, -84, 11);
    makeIsland(48, -26, 7.5);
    makeIsland(-52, 14, 9.5);
    makeIsland(26, 34, 6.5);
    ensureGems(10);
    lighthouses.slice().forEach((lh) => scene.remove(lh.group));
    lighthouses.length = 0;
    beacon = null;
    makeLighthouse(9, -46, 1.05, 3.4);
    ensureBeacon();
    el.splash.classList.remove('hide');
    state = 'splash';
    el.pause.classList.remove('show');
  }
  function pauseGame() {
    if (state !== 'playing') return;
    state = 'paused';
    el.pause.classList.add('show');
    if (el.pauseScore) el.pauseScore.innerHTML = 'جمعت <b style="color:#ffd75e">' + ship.gold + '</b> 💎 &nbsp;·&nbsp; أفضل نتيجة ' + best;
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

  // ------------------------------------------------------------- sea waves
  function wave(x, z, t) {
    return Math.sin(x * 0.085 + t * 1.1) * 0.22 +
      Math.cos(z * 0.12 - t * 0.85) * 0.15 +
      Math.sin((x + z) * 0.045 + t * 0.6) * 0.26;
  }

  // ---------------------------------------------------------------- update
  let hudT = 0;
  const tmpV = new THREE.Vector3();
  const camLook = new THREE.Vector3();
  const dummy = new THREE.Object3D();

  function update(dt, t) {
    // ------- input to steering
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

    // rudder effectiveness grows with speed (like a real boat)
    const steerPower = 0.55 + Math.min(Math.abs(ship.speed) / ship.maxSpeed, 1.2) * 1.45;
    ship.angle += steer * steerPower * dt * (ship.speed < -0.4 ? -1 : 1);

    // bank the boat in turns
    const bankTarget = steer * (0.10 + Math.min(Math.abs(ship.speed) / ship.maxSpeed, 1) * 0.22);
    boat.rotation.z = lerp(boat.rotation.z, bankTarget, 1 - Math.pow(0.02, dt));

    // position
    const fx = Math.sin(ship.angle), fz = Math.cos(ship.angle);
    ship.x += fx * ship.speed * dt;
    ship.z += fz * ship.speed * dt;
    ship.x = clamp(ship.x, -5000, 5000);
    ship.z = clamp(ship.z, -5000, 5000);

    // soft collision with islands: glide around the shoreline
    for (const isl of islands) {
      const dx = ship.x - isl.x, dz = ship.z - isl.z;
      const dist = Math.hypot(dx, dz);
      const keep = isl.radius * 0.92 + 1.6;
      if (dist < keep && dist > 0.001) {
        const nx = dx / dist, nz = dz / dist;
        ship.x = isl.x + nx * keep;
        ship.z = isl.z + nz * keep;
        // slide along the tangent instead of sticking
        const dot = fx * nx + fz * nz;
        if (dot < 0) {
          ship.speed *= 0.55;
          if (Math.abs(ship.speed) > 6) {
            blip(120, 0.18, 'square', 0.12, 70);
            burst(ship.x, 1.2, ship.z, 0xffffff);
          }
        }
      }
    }

    // sail flap
    const flap = Math.sin(t * 6) * 0.06 + Math.sin(t * 2.3) * 0.06;
    sail.scale.z = 1 + flap;
    sail.rotation.y = Math.PI / 2 + 0.5 + Math.sin(t * 3.1) * 0.06;
    flag.rotation.y = Math.sin(t * 8) * 0.35;
    flag.rotation.z = Math.sin(t * 7.2) * 0.18;

    // float on waves
    const wy = wave(ship.x, ship.z, t);
    ship.bob = lerp(ship.bob, wy, 1 - Math.pow(0.05, dt));
    boat.position.set(ship.x, ship.bob * 0.85 + 0.05, ship.z);
    boat.rotation.y = ship.angle;
    boat.rotation.x = Math.sin(t * 1.3 + 0.4) * 0.025 + ship.speed * 0.0016;

    // wake behind the stern
    if (Math.abs(ship.speed) > 1.2) {
      wake.acc += dt * Math.min(Math.abs(ship.speed) * 2.4, 42);
      const sternX = ship.x - fx * 3.2, sternZ = ship.z - fz * 3.2;
      while (wake.acc >= 1) {
        wake.acc -= 1;
        emitWake(sternX, ship.bob, sternZ, fx, fz, Math.random() < 0.5 ? -1 : 1);
      }
    }
    updateWake(dt);

    // captain idle
    captain.rotation.y = Math.sin(t * 0.9) * 0.18 + steer * 0.3;
    capHead.rotation.z = Math.sin(t * 1.6) * 0.05;

    // ------- sea tile follows the ship
    wrapTile();
    updateSea(t);

    // ------- foam drift
    foam.position.set(sea.position.x, 0, sea.position.z);
    foam.rotation.y = Math.sin(t * 0.05) * 0.04;
    foamMat.opacity = 0.55 + Math.sin(t * 1.7) * 0.12;

    // ------- islands & gems
    for (const isl of islands) {
      isl.group.position.y = Math.sin(t * 0.9 + isl.phase) * 0.12 - 0.25;
      const far = Math.hypot(isl.x - ship.x, isl.z - ship.z) > 150;
      if (far !== isl.far) {
        isl.far = far;
        for (let i = 2; i < isl.group.children.length; i++) isl.group.children[i].visible = !far;
      }
    }
    for (const c of crystals) c.group.rotation.y += dt * 0.12;
    for (const lh of lighthouses) {
      const pulse = 0.55 + Math.sin(t * 2.2 + lh.phase) * 0.45;
      lh.glow.material.opacity = 0.35 + pulse * 0.6;
      lh.glow.scale.setScalar(2.4 + pulse * 1.6);
      const far = Math.hypot(lh.x - ship.x, lh.z - ship.z) > 200;
      if (far !== lh.far) {
        lh.far = far;
        lh.group.children.forEach((c) => { if (c !== lh.glow) c.visible = !far; });
      }
    }
    for (const g of gems) {
      if (g.collected) {
        g.group.scale.multiplyScalar(Math.max(0, 1 - dt * 6));
        if (g.group.scale.x < 0.04) { scene.remove(g.group); g.dead = true; }
        continue;
      }
      g.t += dt;
      g.mesh.rotation.y += dt * 1.8;
      g.group.position.y = 2.4 + Math.sin(g.t * 1.9) * 0.35;
      g.ring.rotation.z += dt * 0.7;
      g.ring.scale.setScalar(1 + Math.sin(g.t * 2.4) * 0.09);
      g.glow.material.opacity = 0.75 + Math.sin(g.t * 3) * 0.15;
      // collect check
      const d = Math.hypot(g.x - ship.x, g.z - ship.z);
      if (d < 4.2) {
        g.collected = true;
        ship.gold += 1;
        burst(g.x, g.group.position.y, g.z, 0xffd75e);
        chime();
        toast('+1 كنز!  (' + ship.gold + ')', 900);
        if (ship.gold > best) {
          best = ship.gold;
          localStorage.setItem('seaworld_best', String(best));
        }
      }
    }
    for (let i = gems.length - 1; i >= 0; i--) if (gems[i].dead) gems.splice(i, 1);

    // ------- fish schools
    for (const s of schools) {
      s.ang += dt * 0.12 * (s.speed > 3 ? 1 : -1);
      s.cx += Math.cos(s.ang) * s.speed * dt;
      s.cz += Math.sin(s.ang) * s.speed * dt;
      if (Math.hypot(s.cx - ship.x, s.cz - ship.z) > 220) {
        s.cx = ship.x + rand(-170, 170);
        s.cz = ship.z + rand(-170, 170);
      }
      for (let i = 0; i < s.count; i++) {
        const it = s.items[i];
        it.ph += dt * 6;
        dummy.position.set(
          s.cx + it.ox + Math.sin(it.ph * 0.5) * 0.35,
          0.4 + s.cy + it.oy + Math.sin(it.ph) * 0.16,
          s.cz + it.oz + Math.cos(it.ph * 0.5) * 0.35
        );
        dummy.rotation.y = -s.ang + Math.PI / 2;
        dummy.scale.setScalar(0.8 + (i % 3) * 0.22);
        dummy.updateMatrix();
        s.mesh.setMatrixAt(i, dummy.matrix);
      }
      s.mesh.instanceMatrix.needsUpdate = true;
    }

    // ------- seagulls follow and keep a loose formation near the boat
    for (const gl of gulls) {
      gl.ang += dt * gl.sp;
      const tx = ship.x + Math.cos(gl.ang) * gl.r;
      const tz = ship.z + Math.sin(gl.ang) * gl.r;
      gl.g.position.x = lerp(gl.g.position.x, tx, 1 - Math.pow(0.2, dt));
      gl.g.position.z = lerp(gl.g.position.z, tz, 1 - Math.pow(0.2, dt));
      gl.g.position.y = gl.h + Math.sin(t * 1.4 + gl.ph) * 0.6;
      gl.g.rotation.y = -gl.ang + Math.PI / 2;
      const f = Math.sin(t * 7 + gl.ph) * 0.6;
      gl.wl.rotation.z = f + 0.08;
      gl.wr.rotation.z = -f - 0.08;
    }

    // ------- bubbles rise around the boat
    const bp = bubbles.geo.attributes.position.array;
    for (let i = 0; i < bubbles.N; i++) {
      const b = bubbles.data[i];
      b.oy += b.sp * dt;
      if (b.oy > 2.2) { b.oy = -12; b.ox = rand(-15, 15); b.oz = rand(-15, 15); }
      bp[i * 3] = ship.x + b.ox;
      bp[i * 3 + 1] = b.oy;
      bp[i * 3 + 2] = ship.z + b.oz;
    }
    bubbles.geo.attributes.position.needsUpdate = true;

    updateSparks(dt);

    // ------- camera chase
    const back = 9.2 + Math.abs(ship.speed) * 0.16;
    const up = 4.6 + Math.abs(ship.speed) * 0.045;
    tmpV.set(ship.x - fx * back, up + ship.bob * 0.4, ship.z - fz * back);
    camera.position.lerp(tmpV, 1 - Math.pow(0.0015, dt));
    camera.position.y = lerp(camera.position.y, tmpV.y, 1 - Math.pow(0.002, dt));
    camLook.set(ship.x + fx * 9, 1.9 + ship.bob * 0.3, ship.z + fz * 9);
    camera.lookAt(camLook);
    const fovTarget = 62 + Math.min(Math.abs(ship.speed) / ship.maxSpeed, 1.4) * 10;
    camera.fov = lerp(camera.fov, fovTarget, 1 - Math.pow(0.08, dt));
    camera.updateProjectionMatrix();

    // sky & fog follow camera
    sky.position.set(camera.position.x, 0, camera.position.z);
    sunHalo.position.copy(sky.position).add(
      new THREE.Vector3().copy(sun.position).normalize().multiplyScalar(620)
    );

    // ------- audio engine pitch
    if (audio.engine) {
      const sp01 = Math.min(Math.abs(ship.speed) / ship.maxSpeed, 1.4);
      audio.engine.gain.gain.value = lerp(audio.engine.gain.gain.value, 0.05 + sp01 * 0.13, dt * 4);
      audio.engine.osc.frequency.value = 46 + sp01 * 50;
      audio.engine.osc2.frequency.value = 68 + sp01 * 72;
      audio.engine.lp.frequency.value = 280 + sp01 * 700;
      audio.noise.gain.gain.value = 0.10 + sp01 * 0.12;
    }

    // ------- HUD (throttled)
    hudT += dt;
    if (hudT > 0.1) {
      hudT = 0;
      el.gold.textContent = ship.gold;
      el.speed.textContent = Math.round(Math.abs(ship.speed) * 3.4);
      el.speedBar.style.width = Math.min(100, (Math.abs(ship.speed) / (ship.maxSpeed * 1.7)) * 100) + '%';
      anchor.x = lerp(anchor.x, ship.x, 0.12);
      anchor.z = lerp(anchor.z, ship.z, 0.12);
      el.dist.textContent = Math.round(Math.hypot(anchor.x, anchor.z) * 12.4).toLocaleString('en-US');
      // compass: heading measured clockwise from north (-Z)
      const heading = Math.atan2(Math.sin(ship.angle), -Math.cos(ship.angle));
      el.dial.style.setProperty('--rot', `${(-heading * 180) / Math.PI}deg`);
    }

    // ------- gem respawn timer
    gemSpawnTimer += dt;
    if (gemSpawnTimer > 1.2) { gemSpawnTimer = 0; ensureGems(10); }

    // ------- world recycling
    recycleWorld(dt);
    beaconTimer += dt;
    if (beaconTimer > 4) { beaconTimer = 0; ensureBeacon(); }

    // ------- minimap
    drawMap();
  }

  // ---------------------------------------------------------------- minimap
  const mapCanvas = $('map');
  const mctx = mapCanvas.getContext('2d');
  function drawMap() {
    const W = mapCanvas.width, H = mapCanvas.height;
    const R = 120; // world units visible on the map
    mctx.clearRect(0, 0, W, H);
    mctx.save();
    mctx.beginPath();
    mctx.rect(0, 0, W, H);
    mctx.arc(W / 2, H / 2, W / 2 - 2, 0, TAU, true);
    mctx.clip('evenodd');
    mctx.fillStyle = 'rgba(8,45,70,0.72)';
    mctx.fillRect(0, 0, W, H);
    // grid
    mctx.strokeStyle = 'rgba(130,220,255,0.09)';
    mctx.lineWidth = 1;
    for (let i = -4; i <= 4; i++) {
      mctx.beginPath();
      mctx.moveTo(W / 2 + (i * W) / 9, 0); mctx.lineTo(W / 2 + (i * W) / 9, H); mctx.stroke();
      mctx.beginPath();
      mctx.moveTo(0, H / 2 + (i * H) / 9); mctx.lineTo(W, H / 2 + (i * H) / 9); mctx.stroke();
    }
    const sx = W / 2, sy = H / 2;
    // islands
    for (const isl of islands) {
      const dx = ((isl.x - ship.x) / R) * (W / 2);
      const dz = ((isl.z - ship.z) / R) * (H / 2);
      if (Math.hypot(dx, dz) > W / 2 - 3) continue;
      mctx.fillStyle = '#e8d9a0';
      mctx.beginPath();
      mctx.arc(sx + dx, sy + dz, Math.max(2, (isl.radius / R) * (W / 2)), 0, TAU);
      mctx.fill();
    }
    // gems
    for (const g of gems) {
      if (g.collected) continue;
      const dx = ((g.x - ship.x) / R) * (W / 2);
      const dz = ((g.z - ship.z) / R) * (H / 2);
      if (Math.hypot(dx, dz) > W / 2 - 3) continue;
      mctx.fillStyle = '#ffd75e';
      mctx.beginPath();
      mctx.arc(sx + dx, sy + dz, 2.6, 0, TAU);
      mctx.fill();
    }
    mctx.restore();
    // boat arrow (always centres, pointing up)
    mctx.save();
    mctx.translate(sx, sy);
    mctx.fillStyle = '#7ef0ff';
    mctx.beginPath();
    mctx.moveTo(0, -7); mctx.lineTo(5, 6); mctx.lineTo(0, 3); mctx.lineTo(-5, 6);
    mctx.closePath();
    mctx.fill();
    mctx.restore();
    // rim
    mctx.strokeStyle = 'rgba(160,235,255,0.55)';
    mctx.lineWidth = 2;
    mctx.beginPath();
    mctx.arc(W / 2, H / 2, W / 2 - 2, 0, TAU);
    mctx.stroke();
  }

  // ------------------------------------------------------------------ loop
  let last = performance.now();
  let elapsed = 0;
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
    if (dt > 0.1) dt = 0.1;  // don't explode after tab switch
    if (state !== 'playing') {
      // keep the sea alive on the title / pause screens
      elapsed += dt * 0.35;
      updateSea(elapsed);
      foam.position.set(sea.position.x, 0, sea.position.z);
      boat.position.set(ship.x, Math.sin(elapsed * 1.2) * 0.2, ship.z);
      boat.rotation.y = ship.angle + Math.sin(elapsed * 0.25) * 0.06;
      camera.position.set(ship.x - Math.sin(ship.angle) * 11, 6.2, ship.z - Math.cos(ship.angle) * 11);
      camera.lookAt(ship.x, 2.2, ship.z + 4);
      sky.position.set(camera.position.x, 0, camera.position.z);
      for (const gl of gulls) {
        gl.ang += dt * gl.sp;
        gl.g.position.set(ship.x + Math.cos(gl.ang) * gl.r, gl.h + Math.sin(elapsed * 1.2 + gl.ph) * 0.6, ship.z + Math.sin(gl.ang) * gl.r);
        gl.g.rotation.y = -gl.ang + Math.PI / 2;
        const f = Math.sin(elapsed * 6 + gl.ph) * 0.6;
        gl.wl.rotation.z = f; gl.wr.rotation.z = -f;
      }
      for (const g of gems) {
        g.t += dt;
        g.mesh.rotation.y += dt * 1.9;
        g.group.position.y = 2.4 + Math.sin(g.t * 1.9) * 0.35;
      }
      drawMap();
      renderer.render(scene, camera);
      return;
    }
    elapsed += dt;
    update(dt, elapsed);
    monitorPerf(dt);
    renderer.render(scene, camera);
  }

  // ------------------------------------------------------------- resize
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

  // ---------------------------------------------------------------- boot
  setupControls();
  onResize();
  // a couple of tutorial gems right in front of the start position
  makeIsland(70, -140, 14);
  makeIsland(-120, 90, 16);
  spawnGem(3, -14, -1);
  spawnGem(-8, -30, -1);
  spawnGem(12, -38, -1);
  ensureGems(10);
  drawMap();
  requestAnimationFrame(frame);

  // expose a tiny debug handle (handy on phones / for tinkering)
  window.SeaWorld = { ship, islands, gems, scene, camera, renderer, resetGame };
})();
