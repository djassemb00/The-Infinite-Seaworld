import * as THREE from 'three';
import { hashUnit } from './random.js';
import { CIVILIZATION_IDS, CIVILIZATION_PROFILES } from './civilizations.js';

/**
 * Shared physically based building palette.
 *
 * The same palette is used by the spawn settlement, streamed settlements and
 * the standalone showcase. Colour images are optional: the procedural maps in
 * `textures.js` remain a complete fallback when an image cannot be loaded.
 */
function colorOverride(overrides, kind) {
  const prefix = kind === 'roofTile'
    ? 'buildingRoofTile'
    : `building${kind[0].toUpperCase()}${kind.slice(1)}`;
  return Boolean(overrides?.[`${prefix}Color`]);
}

export function createBuildingMaterialPalette(textureLibrary = null, {
  overrides = {},
  createMaterial = (options) => new THREE.MeshStandardMaterial(options),
} = {}) {
  const textured = (kind, options = {}, surface = (kind === 'plaster' || kind === 'masonry' ? 'wall' : kind)) => {
    // roofTile is an optional photographic set. Until it is supplied, use the
    // procedural roof set so the fallback remains complete.
    const set = textureLibrary?.[kind] || (kind === 'roofTile' ? textureLibrary?.roof : null);
    const { brightness = 1, ...materialOptions } = options;
    if (set?.map) materialOptions.map = set.map;
    if (set?.normalMap) {
      materialOptions.normalMap = set.normalMap;
      materialOptions.normalScale = options.normalScale || new THREE.Vector2(0.35, 0.35);
    } else if (set?.bumpMap) {
      materialOptions.bumpMap = set.bumpMap;
      materialOptions.bumpScale = options.bumpScale ?? 0.025;
    }
    if (set?.roughnessMap) {
      materialOptions.roughnessMap = set.roughnessMap;
      materialOptions.roughness = 1;
    }
    const material = createMaterial(materialOptions, surface);
    // Several CC0 colour maps are intentionally mid-grey/brown. A restrained
    // multiplier on the material colour restores a sunlit facade without
    // discarding their normal/roughness detail or changing the fallback maps.
    if (brightness !== 1) material.color.multiplyScalar(brightness);
    material.userData.buildingSurface = surface;
    return material;
  };
  const standard = (options) => createMaterial(options, 'detail');

  const plasterPhoto = colorOverride(overrides, 'plaster');
  const masonryPhoto = colorOverride(overrides, 'masonry');
  const stonePhoto = colorOverride(overrides, 'stone');
  const woodPhoto = colorOverride(overrides, 'wood');
  const roofPhoto = colorOverride(overrides, 'roofTile');

  const wallVariants = {
    // Photographic plaster is neutral grey; near-white warm tints with a
    // stronger multiplier restore sunlit limewash (the whitewashed medina
    // walls these coastal settlements are modelled on) instead of the grey
    // concrete render the raw photo suggests.
    plaster: [
      textured('plaster', { color: plasterPhoto ? 0xfffbf4 : 0xeee0cb, roughness: 0.96, brightness: plasterPhoto ? 2.28 : 1 }),
      textured('plaster', { color: plasterPhoto ? 0xf8efdd : 0xe0cdb2, roughness: 0.97, brightness: plasterPhoto ? 2.2 : 1 }),
      textured('plaster', { color: plasterPhoto ? 0xfff8ec : 0xe9dcc4, roughness: 0.96, brightness: plasterPhoto ? 2.24 : 1 }),
    ],
    masonry: [
      textured('masonry', { color: masonryPhoto ? 0xe6ded2 : 0xc8baa8, roughness: 1, brightness: masonryPhoto ? 7.3 : 1 }),
      textured('masonry', { color: masonryPhoto ? 0xd4c8b8 : 0xb8a894, roughness: 1, brightness: masonryPhoto ? 7.0 : 1 }),
      textured('masonry', { color: masonryPhoto ? 0xeee5d8 : 0xd2c0aa, roughness: 1, brightness: masonryPhoto ? 7.6 : 1 }),
    ],
  };

  const flatRoof = textured('stone', {
    color: stonePhoto ? 0xd2cbc0 : 0xb8afa2,
    roughness: 1,
    brightness: stonePhoto ? 2.4 : 1,
    side: THREE.DoubleSide,
  }, 'roof');
  // Alternate flat-roof tone (pale limewashed slab) so neighbouring flat
  // roofs do not all share one cast. Chosen per building in
  // resolveBuildingPalette; shared instance, no clones.
  const flatRoofAlt = textured('stone', {
    color: stonePhoto ? 0xe2dbc9 : 0xcabfae,
    roughness: 1,
    brightness: stonePhoto ? 2.5 : 1,
    side: THREE.DoubleSide,
  }, 'roof');
  const tileRoof = textured('roofTile', {
    color: roofPhoto ? 0xd8c2ae : 0xb9a18e,
    roughness: 0.92,
    brightness: roofPhoto ? 1.25 : 1,
    side: THREE.DoubleSide,
  }, 'roof');
  // Warmer terracotta alternate for the clay tile tone.
  const tileRoofAlt = textured('roofTile', {
    color: roofPhoto ? 0xdcb49a : 0xc08a68,
    roughness: 0.94,
    brightness: roofPhoto ? 1.3 : 1,
    side: THREE.DoubleSide,
  }, 'roof');
  const cityRoof = textured('roofTile', {
    color: roofPhoto ? 0xcfc8bd : 0x9f9488,
    roughness: 0.94,
    brightness: roofPhoto ? 1.38 : 1,
    side: THREE.DoubleSide,
  }, 'roof');
  const stoneRoof = textured('stone', {
    color: stonePhoto ? 0xbdb5aa : 0x968d82,
    roughness: 1,
    brightness: stonePhoto ? 2.6 : 1,
    side: THREE.DoubleSide,
  }, 'roof');
  const ceramicDome = textured('roofTile', {
    color: roofPhoto ? 0xd9d2c6 : 0xa89a8c,
    roughness: 0.88,
    brightness: roofPhoto ? 1.28 : 1,
    side: THREE.DoubleSide,
  }, 'dome');
  const stoneDome = textured('stone', {
    color: stonePhoto ? 0xcac2b4 : 0x9b958b,
    roughness: 1,
    brightness: stonePhoto ? 2.6 : 1,
    side: THREE.DoubleSide,
  }, 'dome');
  const foundation = textured('stone', {
    color: stonePhoto ? 0xd8d0c2 : 0xb8aa98,
    roughness: 1,
    brightness: stonePhoto ? 2.6 : 1,
  }, 'foundation');
  // The plinth is a thin plastered course above the stone foundation. Using
  // the plaster set avoids sampling one dark mortar strip from the masonry
  // photograph across a 0.22 m band.
  const plinth = textured('plaster', {
    color: plasterPhoto ? 0xf3ead9 : 0xdcc7ab,
    roughness: 1,
    brightness: plasterPhoto ? 1.72 : 1,
  }, 'foundation');
  const trim = textured('plaster', {
    color: plasterPhoto ? 0xfbf5ea : 0xe6d8c2,
    roughness: 0.95,
    brightness: plasterPhoto ? 1.7 : 1,
  }, 'trim');
  const stone = textured('stone', {
    color: stonePhoto ? 0xc9c1b2 : 0x968d82,
    roughness: 1,
    brightness: stonePhoto ? 2.6 : 1,
  }, 'stone');
  const woodOptions = { roughness: 0.86 };
  const door = textured('wood', {
    ...woodOptions,
    color: woodPhoto ? 0xf0e8df : 0x6b5140,
    brightness: woodPhoto ? 1.52 : 1,
  }, 'door');
  const trunk = textured('wood', {
    ...woodOptions,
    color: woodPhoto ? 0xd8c8b8 : 0x65452f,
    brightness: woodPhoto ? 1.48 : 1,
  }, 'wood');
  const shutter = textured('wood', {
    ...woodOptions,
    color: woodPhoto ? 0xd0c8bc : 0x756b60,
    brightness: woodPhoto ? 1.38 : 1,
  }, 'shutter');
  const shutterPainted = textured('wood', {
    ...woodOptions,
    color: woodPhoto ? 0xa9c9b4 : 0x7fa393,
    roughness: 0.82,
    brightness: woodPhoto ? 3.1 : 1,
  }, 'shutter-painted');
  // Roads and plazas use the stone sett set: at street scale the regular
  // ashlar blocks read as worn Mediterranean lane paving, where the smooth
  // plaster set looked like poured concrete.
  const road = textured('stone', {
    color: stonePhoto ? 0xd9d2c4 : 0xa89f92,
    roughness: 1,
    brightness: stonePhoto ? 2.3 : 1,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  }, 'road');
  const alleyRoad = textured('stone', {
    color: stonePhoto ? 0xcabfa9 : 0x998f82,
    roughness: 1,
    brightness: stonePhoto ? 2.05 : 1,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  }, 'road');
  const plaza = textured('stone', {
    color: stonePhoto ? 0xe3dbcb : 0xb4a793,
    roughness: 1,
    brightness: stonePhoto ? 2.5 : 1,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  }, 'plaza');

  const materials = {
    walls: wallVariants.plaster,
    wallVariants,
    roofVariants: { flat: flatRoof, flatAlt: flatRoofAlt, tile: tileRoof, tileAlt: tileRoofAlt, stone: stoneRoof },
    domeVariants: { ceramic: ceramicDome, stone: stoneDome },
    foundation,
    plinth,
    trim,
    roof: flatRoof,
    dome: ceramicDome,
    door,
    window: textured('glass', {
      color: 0x748891,
      roughness: 0.16,
      metalness: 0.24,
    }, 'window'),
    // Opaque facade panes for buildings whose interior is elsewhere (GTA
    // facades): dark by day, warmed by emissive at night through
    // updateBuildingGlow. Embedded walk-in buildings keep windowClear,
    // so their real lamps glow through the glass directly.
    windowLit: textured('glass', {
      color: 0x8a6f52,
      roughness: 0.35,
      metalness: 0.1,
      emissive: 0xffb45c,
      emissiveIntensity: 0,
    }, 'window'),
    // Clear glass for walk-in buildings only: their panes sit between a
    // modelled interior and the modelled exterior, so they must stay
    // see-through from both sides. Facade panes keep the opaque window
    // above (a GTA facade has no modelled room behind its glass).
    windowClear: standard({
      color: 0xa9c6d4,
      roughness: 0.08,
      metalness: 0.05,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    // Frosted daylight glass for GTA separate rooms: the room sits at a
    // pseudo anchor far below the terrain, so a fully clear pane would
    // show the void and neighbouring anchors. Semi-transparent with a
    // soft emissive lift reads as a bright window without the artifacts.
    interiorGlass: standard({
      color: 0xb4c7d4,
      roughness: 0.28,
      metalness: 0.05,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      side: THREE.DoubleSide,
      emissive: 0x77899a,
      emissiveIntensity: 0.5,
    }),
    shutter,
    shutterPainted,
    trunk,
    leaf: standard({ color: 0x53624a, roughness: 1 }, 'leaf'),
    road,
    alleyRoad,
    plaza,
    stone,
    // Stone coursing used as the trim hierarchy level on masonry and
    // landmark buildings (cornices, plinths, caps read as dressed stone).
    trimStone: stone,
    interiorFloor: textured('wood', {
      ...woodOptions,
      color: woodPhoto ? 0xd8c7b4 : 0x9a6f48,
      brightness: woodPhoto ? 1.28 : 1,
    }, 'floor'),
    ceiling: textured('plaster', {
      color: plasterPhoto ? 0xe5ddd0 : 0xe2d2b4,
      roughness: 0.98,
      brightness: plasterPhoto ? 1.24 : 1,
    }, 'ceiling'),
    interiorWall: textured('plaster', {
      color: plasterPhoto ? 0xeee6d8 : 0xf0dfc2,
      roughness: 0.98,
      brightness: plasterPhoto ? 1.32 : 1,
    }, 'interior-wall'),
    fabric: standard({ color: 0x9a8d7b, roughness: 0.98 }, 'fabric'),
    canvas: standard({ color: 0xd3c8b4, roughness: 0.98 }, 'canvas'),
    metal: standard({ color: 0x8b8d89, roughness: 0.42, metalness: 0.72 }, 'metal'),
    water: standard({ color: 0x4f7f86, roughness: 0.28, metalness: 0.04 }, 'water'),
    light: standard({
      color: 0xffd8a0,
      emissive: 0xffb45c,
      emissiveIntensity: 0.35,
      roughness: 0.42,
    }, 'light'),
    // Aliases used by the streamed renderer and older visual adapters.
    villageWall: wallVariants.plaster[0],
    cityWall: wallVariants.masonry[0],
    villageRoof: tileRoof,
    cityRoof,
  };
  // Civilization palettes: each civilization re-skins the shared
  // hierarchy (walls, roofs, domes, trim, lit glass) with its own
  // colours over the same procedural/photo maps. Instances are
  // shared per palette, never cloned per building. The lit-glass
  // wrappers register separately so the night glow pass drives
  // every civilization's windows in its own emissive colour.
  const civilizations = {};
  for (const civId of CIVILIZATION_IDS) {
    const p = CIVILIZATION_PROFILES[civId].palette;
    const metal = civId === 'tech' ? 0.35 : (civId === 'sacred' || civId === 'magic') ? 0.22 : 0.05;
    civilizations[civId] = {
      plaster: [
        textured('plaster', { color: p.plaster, roughness: 0.95, brightness: plasterPhoto ? 2.2 : 1 }, 'wall'),
        textured('plaster', { color: p.plasterAlt, roughness: 0.95, brightness: plasterPhoto ? 2.1 : 1 }, 'wall'),
      ],
      masonry: [
        textured('masonry', { color: p.masonry, roughness: 1, brightness: masonryPhoto ? 7.0 : 1 }, 'wall'),
        textured('masonry', { color: p.masonryAlt, roughness: 1, brightness: masonryPhoto ? 6.8 : 1 }, 'wall'),
      ],
      roof: textured('roofTile', { color: p.roof, roughness: 0.9, metalness: metal, side: THREE.DoubleSide, brightness: roofPhoto ? 1.25 : 1 }, 'roof'),
      roofAlt: textured('roofTile', { color: p.roofAlt, roughness: 0.9, metalness: metal, side: THREE.DoubleSide, brightness: roofPhoto ? 1.28 : 1 }, 'roof'),
      flat: textured('stone', { color: p.flat, roughness: 1, metalness: metal * 0.5, side: THREE.DoubleSide, brightness: stonePhoto ? 2.4 : 1 }, 'roof'),
      dome: textured('roofTile', { color: p.dome, roughness: 0.55, metalness: metal + 0.1, side: THREE.DoubleSide, brightness: roofPhoto ? 1.28 : 1 }, 'dome'),
      trim: textured('plaster', { color: p.trim, roughness: 0.8, metalness: metal, brightness: plasterPhoto ? 1.7 : 1 }, 'trim'),
      windowLit: textured('glass', {
        color: p.glassColor, roughness: 0.3, metalness: 0.15,
        emissive: p.glassEmissive, emissiveIntensity: 0,
      }, 'window'),
    };
    registerBuildingMaterials({ windowLit: civilizations[civId].windowLit });
  }
  materials.civilizations = civilizations;
  registerBuildingMaterials(materials);
  return materials;
}

/**
 * Hierarchical per-building palette shared by both settlement renderers.
 *
 * Hierarchy, from the ground up: stone foundation or plaster plinth ->
 * plaster/masonry wall tone (with the next tone reserved for annex and
 * penthouse sub-volumes) -> trim coursing (pale plaster, or dressed stone
 * on masonry/landmark buildings) -> roof tone (flat/tile alternate casts
 * rolled per building) -> dome and shutters. Every entry is a shared
 * palette instance; nothing is cloned per building.
 *
 * `hints` carries the environment the caller sampled: `biome` and `slope`
 * (Settlements passes exact terrain data; the streamed field estimates
 * slope from its height sampler) and the settlement `style` when the
 * building object itself does not carry one.
 */
export function resolveBuildingPalette(materials, building, hints = {}) {
  const biome = hints.biome;
  const slope = Number.isFinite(hints.slope) ? hints.slope : 0;
  const style = building?.style || hints.style;
  const island = style === 'island';
  // Island villages use light lime plaster and clay roofs; exposed mountain
  // stone is reserved for genuinely steep sites and foundation details.
  const stoneEnvironment = biome === 'mountain'
    || slope > 0.45
    || (biome === 'dryland' && slope > 0.20);
  const useMasonry = island
    ? stoneEnvironment
    : building?.type === 'tower' || building?.type === 'spire' || style === 'stone' || stoneEnvironment;
  const wallKind = useMasonry ? 'masonry' : 'plaster';
  const variants = materials?.wallVariants?.[wallKind] || materials?.walls || [];
  const toneCount = Math.max(1, variants.length);
  const seed = building?.id || 'building';
  const tone = Number.isFinite(building?.wallTone)
    ? Math.abs(Math.floor(building.wallTone)) % toneCount
    : Math.floor(hashUnit(seed, 'mat-tone-v1') * toneCount);
  const domeKind = biome === 'mountain' ? 'stone' : 'ceramic';
  const roofStyle = building?.roofStyle || (building?.type === 'dome' ? 'dome' : 'flat');
  const roofVariants = materials?.roofVariants || {};
  const altRoof = hashUnit(seed, 'mat-roof-v1') < 0.4;
  let roof;
  if (roofStyle === 'hip' || roofStyle === 'gable' || (island && roofStyle === 'dome')) {
    roof = (altRoof && roofVariants.tileAlt) || roofVariants.tile || materials?.roof;
  } else if (roofStyle === 'dome') {
    roof = materials?.domeVariants?.[domeKind] || materials?.dome;
  } else if (useMasonry) {
    roof = roofVariants.stone || materials?.roof;
  } else {
    roof = (altRoof && roofVariants.flatAlt) || roofVariants.flat || materials?.roof;
  }
  const stoneTrim = useMasonry
    || building?.type === 'tower'
    || building?.type === 'spire'
    || building?.variant === 'castle'
    || building?.variant === 'lighthouse';
  const result = {
    wallKind,
    wall: variants[tone] || variants[0],
    // Next tone in the same family dresses annex/penthouse sub-volumes so
    // added massing reads as a second, slightly weathered layer.
    wallSecondary: variants[(tone + 1) % toneCount] || variants[tone],
    roof,
    roofStyle,
    foundation: materials?.foundation,
    plinth: stoneTrim && materials?.stone ? materials.stone : (materials?.plinth || materials?.foundation),
    trim: stoneTrim
      ? (materials?.trimStone || materials?.stone || materials?.trim)
      : (materials?.trim || materials?.plinth || materials?.foundation),
    door: materials?.door,
    window: materials?.windowLit || materials?.window,
    shutter: hashUnit(seed, 'mat-shutter-v1') < 0.35 && materials?.shutterPainted
      ? materials.shutterPainted
      : materials?.shutter,
    dome: materials?.domeVariants?.[domeKind] || materials?.dome,
  };
  // Civilization skin: same hierarchy, civilization colours/glass.
  const civilization = building?.civilization || hints.civilization;
  const civPal = civilization ? materials?.civilizations?.[civilization] : null;
  if (civPal) {
    const civWalls = wallKind === 'masonry' ? civPal.masonry : civPal.plaster;
    const civTone = tone % civWalls.length;
    result.wall = civWalls[civTone];
    result.wallSecondary = civWalls[(civTone + 1) % civWalls.length];
    if (roofStyle === 'dome' || roofStyle === 'onion') {
      result.roof = civPal.dome;
    } else if (roofStyle === 'flat' || roofStyle === 'slab') {
      result.roof = civPal.flat;
    } else {
      result.roof = altRoof && civPal.roofAlt ? civPal.roofAlt : civPal.roof;
    }
    result.dome = civPal.dome;
    result.trim = civPal.trim;
    result.window = civPal.windowLit;
  }
  return result;
}

/**
 * Live palette registry for the day/night glow pass. Palettes are created
 * per renderer field and never cloned per building, so one shared
 * `windowLit`/`light` adjustment reaches every facade. Disposed fields
 * leave harmless stale entries (setting a property on a disposed
 * material is a no-op visually).
 */
const liveBuildingPalettes = new Set();

export function registerBuildingMaterials(palette) {
  if (palette) liveBuildingPalettes.add(palette);
  return palette;
}

const liveGlowMaterials = new Set();

/** Register a shared glow-sprite material driven by updateBuildingGlow. */
export function registerGlowMaterial(material) {
  if (material) liveGlowMaterials.add(material);
  return material;
}

export function unregisterGlowMaterial(material) {
  liveGlowMaterials.delete(material);
}

/** Drive facade window glow and lantern emissive from the night factor. */
export function updateBuildingGlow(nightFactor) {
  const glow = Math.max(0, Math.min(1, nightFactor));
  for (const palette of liveBuildingPalettes) {
    if (palette.windowLit) palette.windowLit.emissiveIntensity = glow * 1.35;
    if (palette.light) palette.light.emissiveIntensity = 0.35 + glow * 1.1;
  }
  for (const material of liveGlowMaterials) {
    material.opacity = glow * 0.8;
  }
}
