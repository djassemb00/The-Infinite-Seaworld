import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { BuildingPartKit } from './world/building-kit.js';
import { parseBuildingAssetLibrary } from './world/building-assets.js';
import {
  addBuildingInterior,
  createLighthouseWallGeometry,
  courtyardDimensions,
  getAnnexSpec,
  getAnnexWallRects,
  getCourtyardWallRects,
  getEmbeddedInteriorLightSpecs,
  getInteriorWallMaterial,
  getWallRects,
  getWindowSpecs,
} from './world/building-interior.js';
import { assignGtaInteriors } from './world/building-variants.js';
import { createBuildingTextureLibrary } from './world/textures.js';
import { createBuildingMaterialPalette } from './world/building-materials.js';

const canvases = [...document.querySelectorAll('.building-canvas')];
const detailToggle = document.querySelector('#detail-toggle');
const rotateToggle = document.querySelector('#rotate-toggle');
const interiorToggle = document.querySelector('#interior-toggle');
let interiorMode = interiorToggle?.checked ?? false;

// Filled from the same PBR palette used by the game after the embedded
// texture images have been decoded. Keeping this object shared also makes the
// cutaway and exterior views use identical materials.
const materials = {};

// The standalone viewer can remove the shell without touching the shared
// building kit. Structural pieces are hidden only in this presentation mode;
// the game always keeps its collision and exterior rendering unchanged.
const CUTAWAY_INTERIOR_PARTS = new Set([
  'interior-ceiling', 'interior-partition', 'ceiling-beam', 'baseboard',
  'wall-art', 'sconce', 'lamp', 'lamp-fixture',
]);

function isCutawayHidden(object) {
  if (!object.isMesh) return false;
  if (object.userData.interior) return CUTAWAY_INTERIOR_PARTS.has(object.userData.kitPart);
  // Keep the foundation and the open doorway as spatial anchors while the
  // roof, walls and exterior ornament are removed.
  return !/-(?:foundation|door-jamb|door-lintel|entrance-step)(?:-|$)/.test(object.name);
}

async function loadEmbeddedTextures() {
  const element = document.querySelector('#building-texture-data');
  if (!element) return {};
  const data = JSON.parse(element.textContent);
  const loader = new THREE.TextureLoader();
  const entries = await Promise.all(Object.entries(data).map(async ([key, url]) => {
    try {
      const texture = await loader.loadAsync(url);
      texture.name = key;
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      texture.colorSpace = key.endsWith('Color') ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      texture.anisotropy = 8;
      texture.needsUpdate = true;
      return [key, texture];
    } catch {
      return [key, null];
    }
  }));
  return Object.fromEntries(entries.filter(([, texture]) => texture));
}

async function init() {
  let assetLibrary = null;
  const embedded = document.querySelector('#building-asset-data');
  if (embedded) {
    try {
      assetLibrary = await parseBuildingAssetLibrary(JSON.parse(embedded.textContent));
    } catch (error) {
      console.warn('Embedded building assets are unavailable; using the procedural showcase kit.', error);
    }
  }
  const textureOverrides = await loadEmbeddedTextures();
  const textureLibrary = createBuildingTextureLibrary(128, textureOverrides);
  const palette = createBuildingMaterialPalette(textureLibrary, { overrides: textureOverrides });
  Object.assign(materials, {
    wall: palette.wallVariants.plaster[0],
    wallShade: palette.interiorWall,
    roof: palette.roofVariants.tile,
    flatRoof: palette.roofVariants.flat,
    roofDark: palette.roofVariants.stone,
    stone: palette.stone,
    stoneLight: palette.plinth,
    wood: palette.trunk,
    door: palette.door,
    shutter: palette.shutter,
    glass: palette.window,
    water: palette.water,
    light: palette.light,
    dome: palette.domeVariants.ceramic,
    leaf: palette.leaf,
    grass: new THREE.MeshStandardMaterial({ color: 0x77806a, roughness: 1 }),
  });
  const kit = new BuildingPartKit(assetLibrary);
  const kitMaterials = {
    ...palette,
    wall: materials.wall,
    roof: materials.roof,
    dome: materials.dome,
    walls: [materials.wall],
    roofStyle: 'flat',
  };

  function addParapets(group, building) {
    const { width, depth, height } = building;
    const y = height + 0.16;
    for (const side of [-1, 1]) {
      kit.box(group, materials.wall, [0.14, 0.42, depth + 0.18], [side * width / 2, y + 0.21, 0], `${building.id}-parapet`, 'base', 'wall');
      kit.trimBox(group, materials.stoneLight, [0.20, 0.07, depth + 0.22], [side * width / 2, y + 0.45, 0], `${building.id}-parapet-cap`, 'high', 'trim');
      kit.box(group, materials.wall, [width + 0.18, 0.42, 0.14], [0, y + 0.21, side * depth / 2], `${building.id}-parapet`, 'base', 'wall');
      kit.trimBox(group, materials.stoneLight, [width + 0.22, 0.07, 0.20], [0, y + 0.45, side * depth / 2], `${building.id}-parapet-cap`, 'high', 'trim');
    }
  }

  function addDome(group, building) {
    const radius = building.domeRadius || Math.min(building.width, building.depth) * 0.3;
    kit.box(group, materials.roof, [building.width + 0.18, 0.16, building.depth + 0.18], [0, building.height + 0.08, 0], `${building.id}-roof`, 'base', 'roof');
    kit.cylinder(group, materials.roofDark, [radius], 0.28, 24, [0, building.height + 0.28, 0], `${building.id}-dome-drum`, 'base', 'dome');
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(radius, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2),
      materials.dome,
    );
    dome.name = `${building.id}-dome`;
    dome.position.y = building.height + 0.42;
    dome.scale.y = 0.82;
    group.add(dome);
  }

  function addShell(group, building) {
    const { width, depth, height, id } = building;
    if (building.variant === 'lighthouse') {
      const radius = Math.min(width, depth) * 0.42;
      kit.cylinder(group, materials.stone, [radius + 0.18], 0.35, 24, [0, 0.175, 0], `${id}-foundation`, 'base', 'foundation');
      materials.wall.side = THREE.DoubleSide;
      for (const inner of [false, true]) {
        const wall = new THREE.Mesh(createLighthouseWallGeometry(building, inner), materials.wall);
        wall.name = `${id}-lighthouse-${inner ? 'inner' : 'outer'}`;
        wall.position.y = height / 2;
        group.add(wall);
      }
      return;
    }

    kit.box(group, materials.stone, [width + 0.16, 0.25, depth + 0.16], [0, 0.125, 0], `${id}-foundation`, 'base', 'foundation');
    if (building.type === 'courtyard') {
      for (const part of getCourtyardWallRects(building)) {
        kit.box(group, materials.wall, [part.w, part.maxY - part.minY, part.d], [part.x, (part.minY + part.maxY) / 2, part.z], `${id}-wall`, 'base', 'wall');
      }
      const { openingWidth, openingDepth, sideWidth, endDepth } = courtyardDimensions(building);
      for (const side of [-1, 1]) {
        kit.box(group, materials.roof, [sideWidth + 0.08, 0.16, depth + 0.16], [side * (width / 2 - sideWidth / 2), height + 0.08, 0], `${id}-roof`, 'base', 'roof');
        kit.box(group, materials.roof, [openingWidth, 0.16, endDepth + 0.08], [0, height + 0.08, side * (depth / 2 - endDepth / 2)], `${id}-roof`, 'base', 'roof');
      }
      return;
    }

    for (const part of getWallRects(building)) {
      kit.box(group, materials.wall, [part.w, part.maxY - part.minY, part.d], [part.x, (part.minY + part.maxY) / 2, part.z], `${id}-wall`, 'base', 'wall');
    }
    if (building.roofStyle === 'hip') kit.hipRoof(group, building, materials.roof);
    else if (building.roofStyle === 'gable') kit.gableRoof(
      group,
      building,
      materials.roof,
      materials.wall,
      { ...kitMaterials, roofStyle: building.roofStyle },
    );
    else if ((building.roofStyle === 'dome' || building.type === 'dome') && building.variant !== 'observatory') addDome(group, building);
    else {
      kit.box(group, materials.flatRoof, [width + 0.34, 0.14, depth + 0.34], [0, height + 0.07, 0], `${id}-roof`, 'base', 'roof');
      addParapets(group, building);
    }
  }

  function makeModel(config) {
    const group = new THREE.Group();
    const roofStyle = config.roofStyle || 'flat';
    const building = {
      id: `showcase-${config.variant || (config.roofStyle === 'gable' ? 'gable' : config.type)}`,
      type: config.type || 'flat',
      variant: config.variant || 'house',
      style: 'island',
      position: { x: 0, y: 0, z: 0 },
      width: config.width,
      depth: config.depth,
      height: config.height,
      floors: config.floors || Math.max(1, Math.round(config.height / 3.2)),
      sizeClass: config.sizeClass || 'medium',
      roofStyle,
      roofHeight: config.roofHeight ?? (roofStyle === 'hip' || roofStyle === 'gable' ? 0.9 : 0.45),
      domeRadius: config.domeRadius || 0,
      doorOffset: config.doorOffset || 0,
      wallTone: 0,
      roofAccess: false,
      // Showcase specimens carry an explicit massing kind so the preview
      // displays the new annex/turret/bay/penthouse/arcade silhouettes that
      // the layout pass assigns in-game; null keeps the plain volume.
      massing: config.massing || null,
      ...config.extra,
    };
    addShell(group, building);
    const detailMaterials = { ...kitMaterials, roofStyle, walls: [materials.wall] };
    if (getEmbeddedInteriorLightSpecs(building).length) {
      detailMaterials.window = detailMaterials.windowClear || detailMaterials.window;
    }
    kit.addDetails(group, building, detailMaterials);
    // Walk-in specimens (courtyard, lighthouse, observatory) carry the same
    // real warm point lights as in game; one building per scene, always on.
    for (const spec of getEmbeddedInteriorLightSpecs(building)) {
      const light = new THREE.PointLight(spec.color ?? 0xffc98a, spec.intensity, spec.distance, spec.decay);
      light.position.set(...spec.position);
      group.add(light);
    }
    group.traverse(object => {
      if (!object.isMesh) return;
      object.castShadow = true;
      object.receiveShadow = true;
    });
    return group;
  }

  // True in-game GTA interiors: the same enlarged separate rooms the game
  // teleports into (assignGtaInteriors), with warm shell walls, annex wing,
  // denser furniture/fireplaces and the room's two warm point lights. In
  // cutaway mode the shell/partition/ceiling hide like the exterior
  // specimens' structure, leaving floor and furniture visible.
  function makeInteriorModel(variant, massing) {
    const facade = {
      id: `showcase-${variant}-room`,
      type: 'flat',
      variant,
      style: 'island',
      sizeClass: 'large',
      position: { x: 0, y: 0, z: 0 },
      rotation: 0,
      width: 5,
      depth: 4.2,
      // The inn specimen shows off the two-story GTA room with its stair.
      height: variant === 'inn' ? 6.4 : 3.2,
      floors: variant === 'inn' ? 2 : 1,
      doorOffset: 0,
      wallTone: 0,
      roofStyle: 'flat',
      roofHeight: 0.45,
      massing: massing || null,
      gtaInterior: null,
    };
    assignGtaInteriors([facade], { x: 0, y: 0, z: 0 });
    const pseudo = facade.gtaInterior;
    pseudo.position = { x: 0, y: 0, z: 0 };
    const group = new THREE.Group();
    const shellMaterial = getInteriorWallMaterial(materials.wall);
    const shellBox = (rect, name, material = shellMaterial) => kit.box(
      group,
      material,
      [rect.w, rect.maxY - rect.minY, rect.d],
      [rect.x, (rect.minY + rect.maxY) / 2, rect.z],
      name,
      'base',
      'wall',
    );
    for (const rect of getWallRects(pseudo)) shellBox(rect, `${pseudo.id}-wall`);
    const annex = getAnnexSpec(pseudo);
    if (annex) {
      for (const rect of getAnnexWallRects(pseudo)) shellBox(rect, `${pseudo.id}-annex-wall`);
      for (const win of annex.windows) shellBox(win, `${pseudo.id}-glass`, kitMaterials.interiorGlass || materials.glass);
      if (annex.junction.windowRect) shellBox(annex.junction.windowRect, `${pseudo.id}-glass`, kitMaterials.interiorGlass || materials.glass);
    }
    for (const spec of getWindowSpecs(pseudo)) shellBox(spec, `${pseudo.id}-glass`, kitMaterials.interiorGlass || materials.glass);
    addBuildingInterior(kit, group, pseudo, { ...kitMaterials }, { entranceSteps: false });
    const lamp = new THREE.PointLight(0xffc98a, 14, 20, 1.7);
    lamp.position.set(0, 2.5, 0);
    group.add(lamp);
    const entryLight = new THREE.PointLight(0xffc98a, 10, 16, 1.7);
    entryLight.position.set(0, 2.35, pseudo.depth * 0.26);
    group.add(entryLight);
    group.traverse((object) => {
      if (!object.isMesh) return;
      object.castShadow = true;
      object.receiveShadow = true;
    });
    return group;
  }

  const factories = {
    flat: () => makeModel({ type: 'flat', width: 4.2, depth: 3.6, height: 3.2, roofStyle: 'flat', massing: { kind: 'side-annex', side: 1, extension: 1.7 } }),
    gable: () => makeModel({ type: 'flat', width: 4.2, depth: 3.6, height: 3.2, roofStyle: 'gable', massing: { kind: 'rear-annex', side: -1, extension: 1.6 } }),
    courtyard: () => makeModel({ type: 'courtyard', width: 5.6, depth: 5.6, height: 3.2, roofStyle: 'flat' }),
    dome: () => makeModel({ type: 'dome', width: 4.8, depth: 4.2, height: 3.2, roofStyle: 'dome', domeRadius: 1.25, roofHeight: 1.6, massing: { kind: 'turret', corners: [-1, 1] } }),
    tower: () => makeModel({ type: 'tower', width: 4.0, depth: 4.0, height: 6.8, floors: 2, roofStyle: 'hip' }),
    shop: () => makeModel({ type: 'flat', variant: 'shop', width: 4.6, depth: 3.8, height: 3.2, roofStyle: 'flat', massing: { kind: 'arcade', side: 1 } }),
    workshop: () => makeModel({ type: 'flat', variant: 'workshop', width: 4.6, depth: 3.8, height: 3.2, roofStyle: 'gable', massing: { kind: 'bay-front', side: -1, extension: 0.85 } }),
    villa: () => makeModel({ type: 'flat', variant: 'villa', width: 5.2, depth: 4.4, height: 6.4, floors: 2, roofStyle: 'flat', massing: { kind: 'penthouse', side: 1 } }),
    bathhouse: () => makeModel({ type: 'dome', variant: 'bathhouse', width: 4.8, depth: 4.2, height: 3.2, roofStyle: 'dome', domeRadius: 1.25, roofHeight: 1.6, massing: { kind: 'side-annex', side: 1, extension: 1.6 } }),
    watchtower: () => makeModel({ type: 'tower', variant: 'watchtower', width: 4.0, depth: 4.0, height: 6.8, floors: 2, roofStyle: 'flat' }),
    boathouse: () => makeModel({ type: 'flat', variant: 'boathouse', width: 4.4, depth: 3.8, height: 3.2, roofStyle: 'flat', massing: { kind: 'turret', corners: [1] } }),
    lighthouse: () => makeModel({ type: 'tower', variant: 'lighthouse', width: 5.4, depth: 5.4, height: 10.2, floors: 3, roofStyle: 'flat' }),
    tavern: () => makeModel({ type: 'flat', variant: 'tavern', sizeClass: 'large', width: 6.0, depth: 4.6, height: 6.4, floors: 2, roofStyle: 'gable', massing: { kind: 'bay-front', side: 1, extension: 0.9 } }),
    granary: () => makeModel({ type: 'flat', variant: 'granary', sizeClass: 'large', width: 6.4, depth: 5.0, height: 3.6, floors: 1, roofStyle: 'gable', massing: { kind: 'side-annex', side: 1, extension: 2.0 } }),
    inn: () => makeModel({ type: 'flat', variant: 'inn', sizeClass: 'large', width: 6.8, depth: 5.2, height: 6.4, floors: 2, roofStyle: 'hip', massing: { kind: 'penthouse', side: -1 } }),
    factory: () => makeModel({ type: 'flat', variant: 'factory', sizeClass: 'large', width: 7.2, depth: 5.6, height: 6.4, floors: 2, roofStyle: 'gable', massing: { kind: 'side-annex', side: 1, extension: 2.0 } }),
    observatory: () => makeModel({ type: 'dome', variant: 'observatory', sizeClass: 'landmark', width: 6.4, depth: 5.6, height: 6.4, floors: 2, roofStyle: 'dome', domeRadius: 1.55, roofHeight: 2.2 }),
    castle: () => makeModel({ type: 'flat', variant: 'castle', sizeClass: 'landmark', width: 8.0, depth: 6.2, height: 6.8, floors: 2, roofStyle: 'flat' }),
    'house-interior': () => makeInteriorModel('house', { kind: 'side-annex', side: 1, extension: 2.1 }),
    'shop-interior': () => makeInteriorModel('shop'),
    'tavern-interior': () => makeInteriorModel('tavern'),
    'inn-interior': () => makeInteriorModel('inn'),
    'workshop-interior': () => makeInteriorModel('workshop'),
  };
  const viewers = [];
  const models = [];

  function makeEnvironment() {
    const environment = new THREE.Scene();
    environment.background = new THREE.Color(0xc3cfd2);
    environment.fog = new THREE.Fog(0xc3cfd2, 20, 42);
    environment.add(new THREE.HemisphereLight(0xeaf3f7, 0x8a8175, 1.3));
    const sun = new THREE.DirectionalLight(0xfff3e0, 2.6);
    sun.position.set(-7, 13, 9);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -12;
    sun.shadow.camera.right = 12;
    sun.shadow.camera.top = 12;
    sun.shadow.camera.bottom = -12;
    sun.shadow.bias = -0.0003;
    sun.shadow.normalBias = 0.03;
    environment.add(sun);
    const fill = new THREE.DirectionalLight(0xcfe0ea, 0.5);
    fill.position.set(8, 5, -6);
    environment.add(fill);

    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(11, 64),
      new THREE.MeshStandardMaterial({ color: 0x948c7e, roughness: 1 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.04;
    ground.receiveShadow = true;
    environment.add(ground);
    return environment;
  }

  // One offscreen WebGL context is shared by every panel. Each visible canvas
  // is a 2D presentation surface, so adding designs cannot exhaust the
  // browser's per-page WebGL context limit. OrbitControls still use each
  // panel's own canvas and camera.
  let renderer = null;
  let rendererError = null;
  let rendererUnavailable = false;

  function getRenderer() {
    if (rendererUnavailable) throw rendererError || new Error('WebGL is unavailable');
    if (renderer) return renderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: true,
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.12;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.shadowMap.autoUpdate = false;
      renderer.domElement.style.cssText = 'position:fixed;left:-10000px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;';
      document.body.appendChild(renderer.domElement);
      return renderer;
    } catch (error) {
      rendererError = error;
      rendererUnavailable = true;
      throw error;
    }
  }

  function resizeViewer(viewer) {
    const width = viewer.canvas.clientWidth || 640;
    const height = viewer.canvas.clientHeight || 340;
    const ratio = Math.min(window.devicePixelRatio || 1, 1.25);
    viewer.canvas.width = Math.max(1, Math.round(width * ratio));
    viewer.canvas.height = Math.max(1, Math.round(height * ratio));
    viewer.camera.aspect = width / height;
    viewer.camera.updateProjectionMatrix();
    viewer.needsRender = true;
  }

  function visibleModelBounds(model) {
    const bounds = new THREE.Box3();
    let hasVisibleMesh = false;
    model.updateMatrixWorld(true);
    model.traverse((object) => {
      if (!object.isMesh || !object.visible) return;
      if (!object.geometry.boundingBox) object.geometry.computeBoundingBox();
      const box = object.geometry.boundingBox.clone().applyMatrix4(object.matrixWorld);
      bounds.union(box);
      hasVisibleMesh = true;
    });
    return hasVisibleMesh ? bounds : new THREE.Box3().setFromObject(model);
  }

  function frameViewer(viewer) {
    const bounds = visibleModelBounds(viewer.model);
    const size = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    const maxDimension = Math.max(size.x, size.y, size.z, 1);
    const fitHeight = maxDimension / (2 * Math.tan(THREE.MathUtils.degToRad(viewer.camera.fov / 2)));
    const fitWidth = fitHeight / viewer.camera.aspect;
    const distance = Math.max(interiorMode ? 3.5 : 6, Math.max(fitHeight, fitWidth) * (interiorMode ? 1.12 : 1.35));
    const direction = new THREE.Vector3(0.65, interiorMode ? 0.78 : 0.48, 1).normalize();
    viewer.controls.target.copy(center);
    viewer.camera.position.copy(center).addScaledVector(direction, distance);
    viewer.controls.minDistance = Math.max(interiorMode ? 1.5 : 3, distance * (interiorMode ? 0.25 : 0.45));
    viewer.controls.maxDistance = distance * 2.4;
    viewer.controls.update();
  }

  function showFallback(viewer, error) {
    viewer.failed = true;
    viewer.canvas.hidden = true;
    const fallback = viewer.canvas.closest('.building-panel')?.querySelector('.webgl-fallback');
    if (fallback) {
      fallback.hidden = false;
      fallback.textContent = `تعذر تشغيل WebGL في هذا المتصفح: ${error.message}`;
    }
  }

  function renderViewer(viewer) {
    if (viewer.failed) return;
    try {
      const gl = getRenderer();
      const width = viewer.canvas.clientWidth || 640;
      const height = viewer.canvas.clientHeight || 340;
      gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
      gl.setSize(width, height, false);
      gl.shadowMap.needsUpdate = true;
      gl.render(viewer.scene, viewer.camera);
      const context = viewer.context;
      context.clearRect(0, 0, viewer.canvas.width, viewer.canvas.height);
      context.drawImage(gl.domElement, 0, 0, viewer.canvas.width, viewer.canvas.height);
      viewer.renderer = gl;
      viewer.needsRender = false;
    } catch (error) {
      showFallback(viewer, error);
    }
  }

  function createViewer(type, canvas) {
    const context = canvas.getContext('2d');
    if (!context) {
      showFallback({ canvas }, new Error('Canvas 2D is unavailable'));
      return;
    }
    const scene = makeEnvironment();
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.maxPolarAngle = Math.PI / 2.05;
    controls.autoRotate = rotateToggle.checked;
    controls.autoRotateSpeed = 0.65;

    const model = factories[type]();
    model.name = type;
    scene.add(model);
    models.push(model);

    const viewer = { type, canvas, context, renderer: null, scene, camera, controls, model, needsRender: true, failed: false };
    viewer.controls.addEventListener('change', () => { viewer.needsRender = true; });
    viewers.push(viewer);
    resizeViewer(viewer);
    frameViewer(viewer);
    const observer = new ResizeObserver(() => resizeViewer(viewer));
    observer.observe(canvas.parentElement);
    viewer.observer = observer;
  }

  for (const canvas of canvases) {
    const type = canvas.dataset.model;
    if (factories[type]) createViewer(type, canvas);
  }

  function applyShowcaseVisibility() {
    const highDetailVisible = detailToggle?.checked ?? true;
    for (const model of models) {
      model.traverse(object => {
        if (!object.isMesh) return;
        const qualityVisible = !(object.userData.highDetail || object.userData.kitDetail === 'high') || highDetailVisible;
        const cutawayVisible = !interiorMode || !isCutawayHidden(object);
        object.visible = qualityVisible && cutawayVisible;
      });
    }
    for (const viewer of viewers) {
      if (viewer.renderer) viewer.renderer.shadowMap.needsUpdate = true;
      viewer.needsRender = true;
    }
  }

  function setInteriorMode(enabled) {
    interiorMode = Boolean(enabled);
    if (interiorToggle) interiorToggle.checked = interiorMode;
    applyShowcaseVisibility();
    for (const viewer of viewers) frameViewer(viewer);
  }

  applyShowcaseVisibility();
  for (const viewer of viewers) frameViewer(viewer);
  detailToggle?.addEventListener('change', () => applyShowcaseVisibility());
  interiorToggle?.addEventListener('change', event => setInteriorMode(event.target.checked));
  rotateToggle?.addEventListener('change', event => {
    for (const viewer of viewers) {
      viewer.controls.autoRotate = event.target.checked;
      viewer.needsRender = true;
    }
  });
  document.querySelector('#print-button').addEventListener('click', () => window.print());

  window.addEventListener('resize', () => {
    for (const viewer of viewers) resizeViewer(viewer);
  });

  const clock = new THREE.Clock();
  function animate() {
    requestAnimationFrame(animate);
    const delta = Math.min(clock.getDelta(), 0.05);
    for (const viewer of viewers) {
      const changed = viewer.controls.update(delta);
      if (changed || viewer.controls.autoRotate || viewer.needsRender) renderViewer(viewer);
    }
  }
  animate();
  window.__buildingShowcase = {
    viewers,
    models,
    assetLibrary,
    textureLibrary,
    setInteriorMode,
    get interiorMode() { return interiorMode; },
    get renderer() { return renderer; },
    get rendererError() { return rendererError; },
  };
}

init().catch((error) => {
  console.error('Could not initialize the standalone building showcase.', error);
  for (const canvas of canvases) {
    canvas.hidden = true;
    const fallback = canvas.closest('.building-panel')?.querySelector('.webgl-fallback');
    if (fallback) {
      fallback.hidden = false;
      fallback.textContent = `تعذر تشغيل المعرض: ${error.message}`;
    }
  }
});
