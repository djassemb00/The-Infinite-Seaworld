import * as THREE from 'three';
import './style.css';
import { Ocean } from './world/Ocean.js';
import { DayNightCycle, snapShadowTarget } from './world/day-night.js';
import { updateBuildingGlow } from './world/building-materials.js';
import { DungeonField } from './world/DungeonField.js';
import { EnvironmentField } from './world/Environment.js';
import { PlayerController, isEditableTarget } from './world/PlayerController.js';
import { SaveStore, createSaveDocument } from './world/SaveGame.js';
import { SkyIslandField } from './world/SkyIslands.js';
import { InhabitedIslandRegistry } from './world/InhabitedIslands.js';
import { InhabitedSettlementField } from './world/InhabitedSettlementField.js';
import { SettlementField } from './world/Settlements.js';
import { UnderwaterField } from './world/UnderwaterField.js';
import { World } from './world/World.js';
import { WorldMap, formatMapCoordinate, formatMapScale } from './world/WorldMap.js';
import { CHUNK_SEGMENTS, sampleHeight, sampleSandAmount, setCloudShadowTexture, updateCloudShadow, updateSnow, updateSandTime } from './world/terrain.js';
import { precipitationMode, sampleTemperature, seasonAt, snowAmountFor, snowLineFor, vegetationTintAt } from './world/seasons.js';
import { SandSimulation } from './world/sand.js';
import { WindStream, compassName, sampleWind, seaRoughness, seaStateLabel, updateWindUniforms } from './world/wind.js';
import { CloudPuffs, Rain, createCloudNoiseTexture, createSkyDomeMaterial, sampleSkyWeather } from './world/sky.js';
import { createBuildingTextureLibrary, loadDetailTextures } from './world/textures.js';
import { loadBuildingAssetLibrary } from './world/building-assets.js';
import { bindTouchControls } from './touch.js';
import {
  INTERIOR_FLOOR_HEIGHT,
  INTERIOR_STAIR_RISE,
  PLAYER_FURNITURE_CATALOG,
  addPlayerFurniture,
  doorKeyFor,
  findPlayerFurnitureAt,
  findSeatSpec,
  getAnnexSpec,
  getDoorRecordFor,
  getDoorSpec,
  getDoorStatesSnapshot,
  getEmbeddedInteriorLightSpecs,
  getFurnitureSpecs,
  getGtaInteriorBounds,
  getGtaRoomLampSpecs,
  getGtaTransition,
  getBalconySpec,
  getInteriorStairSpec,
  getLampStatesSnapshot,
  getPartitionSpec,
  getServiceDoorSpec,
  getPlayerFurnitureSnapshot,
  isAtBuildingDoor,
  isDoorPassable,
  isLampOn,
  lampKeyFor,
  makePlayerFurnitureSpec,
  partitionDoorKeyFor,
  serviceDoorKeyFor,
  refreshAllPlayerFurnitureLayers,
  removePlayerFurnitureAt,
  resetDoorStates,
  resetLampStates,
  resetPlayerFurniture,
  restoreDoorStates,
  restoreLampStates,
  restorePlayerFurniture,
  seatEyeHeight,
  toggleDoor,
  validatePlayerFurniturePlacement,
  toggleLamp,
  updateDoorPivots,
  worldToBuildingLocal,
} from './world/building-interior.js';
import { localToWorld } from './world/building-geometry.js';

const canvas = document.querySelector('#world');
const loading = document.querySelector('#loading');
const errorPanel = document.querySelector('#error');
const coordinates = document.querySelector('#coordinates');
const layerLabel = document.querySelector('#layer');
const windLabel = document.querySelector('#wind');
const altitude = document.querySelector('#altitude');
const chunkLabel = document.querySelector('#chunks');
const inhabitedCount = document.querySelector('#inhabited-count');
const loadedSettlements = document.querySelector('#loaded-settlements');
const discovery = document.querySelector('#discovery');
const villagerGreetingEl = document.querySelector('#villager-greeting');
const villagerGreetingText = document.querySelector('#villager-greeting-text');
const seedInput = document.querySelector('#seed-input');
const seedForm = document.querySelector('#seed-form');
const qualityButton = document.querySelector('#quality-button');
const resetButton = document.querySelector('#reset-button');
const saveButton = document.querySelector('#save-button');
const loadButton = document.querySelector('#load-button');
const saveStatus = document.querySelector('#save-status');
const mapButton = document.querySelector('#map-button');
const mapPanel = document.querySelector('#world-map');
const mapCanvas = document.querySelector('#world-map-canvas');
const mapGlobeButton = document.querySelector('#map-globe');
const mapGestureHint = document.querySelector('#map-gesture-hint');
const mapCloseButton = document.querySelector('#map-close');
const mapWorldButton = document.querySelector('#map-world');
const mapPlayerButton = document.querySelector('#map-player');
const mapZoomInButton = document.querySelector('#map-zoom-in');
const mapZoomOutButton = document.querySelector('#map-zoom-out');
const mapCoordinates = document.querySelector('#map-coordinates');
const mapScale = document.querySelector('#map-scale');
const mapVisibleCount = document.querySelector('#map-visible-count');
const mapVisibleLabel = document.querySelector('#map-visible-label');
const mapInhabitedCount = document.querySelector('#map-inhabited-count');
const mapMode = document.querySelector('#map-mode');
const mapLegendLand = document.querySelector('#map-legend-land');
const mapLegendLandLabel = document.querySelector('#map-legend-land-label');
const mapLegendFlying = document.querySelector('#map-legend-flying');
const mapLegendFlyingLabel = document.querySelector('#map-legend-flying-label');
const gameUi = [...document.querySelectorAll('.topbar, .status-panel, .discovery, .villager-greeting, .touch-controls, .controls')];

let villagerGreetingTimer = null;
function showVillagerGreeting(text) {
  if (!villagerGreetingEl || !villagerGreetingText) return;
  villagerGreetingText.textContent = text;
  villagerGreetingEl.hidden = false;
  if (villagerGreetingTimer) clearTimeout(villagerGreetingTimer);
  villagerGreetingTimer = setTimeout(() => { villagerGreetingEl.hidden = true; }, 3200);
}

function drainVillagerGreetings() {
  const queues = [settlements?.greetingQueue, inhabitedSettlements?.greetingQueue];
  let latest = null;
  for (const queue of queues) {
    if (!Array.isArray(queue) || !queue.length) continue;
    latest = queue[queue.length - 1];
    queue.length = 0;
  }
  if (latest?.text) showVillagerGreeting(latest.text);
}

const params = new URLSearchParams(window.location.search);
const worldSeed = (params.get('seed') || 'SEA-2026').slice(0, 48);
seedInput.value = worldSeed;

let renderer;
let scene;
let camera;
let world;
let ocean;
let skyIslands;
let inhabitedIslands;
let inhabitedSettlements;
let settlements;
let environment;
let underwater;
let sandSim;
let lastSandStep = null;
let windStream;
let currentWind = null;
let windSampleTime = 0;
let dungeon;
let player;
let sunLight = null;
let fillLight = null;
let hemiLight = null;
let starPoints = null;
let starMaterial = null;
let sunGlowSprite = null;
let moonCtx = null;
let moonTexture = null;
let lastMoonPhaseDrawn = -1;
let moonMesh = null;
let sunDiscMesh = null;
let skyDomeMesh = null;
let skyDomeMaterial = null;
let cloudPuffs = null;
let rainField = null;
let currentWeather = { cloudCover: 0.35, rainIntensity: 0 };
let currentTemperatureC = 16;
let currentSeasonName = 'ربيع';
let currentPrecipMode = 'rain';
const seasonTmpColor = new THREE.Color();
const cloudOffsetMeters = { x: 0, z: 0 };
let skyClockSec = 0;
let lastSkyNow = null;
const skyTmpColor = new THREE.Color();
const WHITE_CLOUD = new THREE.Color(0xf4f7fa);
const dayCycle = new DayNightCycle();
const SKY_HIGH_ALTITUDE = new THREE.Color(0xb7d2dc);
let saveStore = null;
let worldMap = null;
let mapReturnFocus = null;
let highQuality = true;
// Phones (coarse pointer) and modest CPUs start on the low preset: no
// shadow pass, fewer detail batches, tighter streaming radii. The
// quality button still toggles either way.
const coarsePointer = window.matchMedia?.('(pointer: coarse)')?.matches;
const weakCpu = (navigator.hardwareConcurrency || 8) <= 4
  || (navigator.deviceMemory && navigator.deviceMemory <= 4);
if (coarsePointer || weakCpu) highQuality = false;
let softwareRenderer = false;
let lastSettlementRevision = null;
let lastHudUpdate = 0;
let lastDiscoveryHtml = '';

function showError(error) {
  console.error(error);
  loading.hidden = true;
  errorPanel.hidden = false;
  errorPanel.textContent = `تعذر بدء النموذج: ${error.message}`;
}

function setSaveStatus(message, isError = false) {
  saveStatus.textContent = message;
  saveStatus.classList.toggle('error-text', isError);
}

function getMapPlayerPosition() {
  // A dungeon has its own local coordinates; the world map shows the return
  // position while the player is inside one.
  return player.dungeonMode && player.worldReturn ? player.worldReturn.position : player.position;
}

function updateMapHud() {
  if (!worldMap?.isOpen) return;
  const position = getMapPlayerPosition();
  const globe = worldMap.globeMode;
  mapCoordinates.textContent = `X ${formatMapCoordinate(position.x)} · Z ${formatMapCoordinate(position.z)}`;
  mapGlobeButton.textContent = globe ? 'الخريطة المسطحة' : 'كرة أرضية 3D';
  mapGlobeButton.setAttribute('aria-pressed', String(globe));
  mapScale.textContent = globe
    ? `كروي · ${(worldMap.globeZoom ?? 1).toFixed(1)}×`
    : formatMapScale(worldMap.view.scale);
  mapVisibleCount.textContent = worldMap.visibleIslandCount.toLocaleString('en-US');
  mapVisibleLabel.textContent = globe ? 'جزر في النصف الظاهر' : 'جزر في الإطار';
  mapInhabitedCount.textContent = worldMap.visibleInhabitedCount.toLocaleString('en-US');
  mapMode.textContent = globe
    ? worldMap.showingAllIslands
      ? 'كرة العالم: كل الفئات (تنسيق تلقائي)'
      : worldMap.overviewCategory === 'giant'
        ? 'كرة العالم: الجزر العملاقة فقط'
        : 'كرة العالم: الجزر الكبيرة والعملاقة'
    : worldMap.showingAllIslands
      ? 'عرض كل الجزر في الإطار'
      : worldMap.overviewCategory === 'giant'
        ? 'العالم كله: الجزر العملاقة فقط'
        : 'الجزر الكبيرة والعملاقة';
  const legend = worldMap.showingAllIslands
    ? {
        landLabel: 'أرضية: كل الفئات', landBackground: '#7fe0a8',
        flyingLabel: 'طائرة: كل الفئات', flyingBackground: '#d0c2ff',
      }
    : worldMap.overviewCategory === 'giant'
      ? {
          landLabel: 'أرضية عملاقة', landBackground: '#ff8c69',
          flyingLabel: 'طائرة عملاقة', flyingBackground: '#ffd1f2',
        }
      : {
          landLabel: 'أرضية كبيرة/عملاقة', landBackground: 'linear-gradient(135deg, #ffd166 50%, #ff8c69 50%)',
          flyingLabel: 'طائرة كبيرة/عملاقة', flyingBackground: 'linear-gradient(135deg, #f0c2ff 50%, #ffd1f2 50%)',
        };
  mapLegendLandLabel.textContent = legend.landLabel;
  mapLegendFlyingLabel.textContent = legend.flyingLabel;
  mapLegendLand.style.background = legend.landBackground;
  mapLegendFlying.style.background = legend.flyingBackground;
  mapGestureHint.textContent = globe
    ? 'اسحب لتدوير الكرة · عجلة الفأرة للتكريب'
    : 'اسحب للتحريك · عجلة الفأرة للتكبير';
}

function refreshMap() {
  if (!worldMap?.isOpen || !player || !skyIslands) return;
  worldMap.update(getMapPlayerPosition(), {
    yaw: player.yaw,
    discoveredIds: skyIslands.discoveredIds,
  });
  updateMapHud();
}

function setMapOpen(open) {
  if (!worldMap || !player || open === worldMap.isOpen) return;
  if (open) {
    mapReturnFocus = document.activeElement;
    mapPanel.hidden = false;
    for (const element of gameUi) element.inert = true;
    player.setInputEnabled(false);
    worldMap.open(getMapPlayerPosition());
    refreshMap();
    mapButton.setAttribute('aria-expanded', 'true');
    mapCloseButton.focus();
  } else {
    worldMap.close();
    mapPanel.hidden = true;
    for (const element of gameUi) element.inert = false;
    player.setInputEnabled(true);
    mapButton.setAttribute('aria-expanded', 'false');
    mapReturnFocus?.focus?.();
    mapReturnFocus = null;
  }
}

function setSceneMode(isDungeon) {
  world.group.visible = !isDungeon;
  ocean.mesh.visible = !isDungeon;
  skyIslands.group.visible = !isDungeon;
  settlements.group.visible = !isDungeon;
  if (inhabitedSettlements) inhabitedSettlements.group.visible = !isDungeon;
  if (environment) environment.group.visible = !isDungeon;
  if (underwater) underwater.group.visible = !isDungeon;
  dungeon.setVisible(isDungeon);
}

function syncInhabitedEnvironment() {
  if (!environment || !inhabitedSettlements) return;
  const revision = inhabitedSettlements.revision;
  if (lastSettlementRevision === null) {
    lastSettlementRevision = revision;
    return;
  }
  if (revision === lastSettlementRevision) return;
  // Environment chunks are generated only once. Refresh the loaded local
  // window so vegetation cannot remain inside a newly streamed building.
  environment.refresh();
  lastSettlementRevision = revision;
}

/** Paint the moon disc for a synodic phase (0 = new, 0.5 = full). */
function drawMoonPhase(phase01) {
  if (!moonCtx || !moonTexture) return;
  const size = moonCtx.canvas.width;
  const c = size / 2;
  const r = size * 0.44;
  const ctx = moonCtx;
  ctx.clearRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'source-over';
  // Faint earthshine disc peeking through the dark side.
  ctx.fillStyle = 'rgba(185, 198, 216, 0.18)';
  ctx.beginPath();
  ctx.arc(c, c, r, 0, Math.PI * 2);
  ctx.fill();
  const waxing = phase01 < 0.5;
  const cosP = Math.cos(phase01 * Math.PI * 2);
  ctx.save();
  ctx.beginPath();
  ctx.arc(c, c, r, 0, Math.PI * 2);
  ctx.clip();
  // Lit half-disc (right for waxing, left for waning).
  ctx.fillStyle = '#e9edf3';
  ctx.beginPath();
  if (waxing) ctx.arc(c, c, r, -Math.PI / 2, Math.PI / 2);
  else ctx.arc(c, c, r, Math.PI / 2, Math.PI * 1.5);
  ctx.closePath();
  ctx.fill();
  // Sparse craters on the lit face.
  ctx.fillStyle = 'rgba(150, 162, 182, 0.16)';
  let craterSeed = 1234567;
  const craterRand = () => {
    craterSeed = (craterSeed * 1664525 + 1013904223) >>> 0;
    return craterSeed / 4294967296;
  };
  for (let i = 0; i < 16; i++) {
    const a = craterRand() * Math.PI * 2;
    const d = Math.sqrt(craterRand()) * r * 0.82;
    ctx.beginPath();
    ctx.arc(c + Math.cos(a) * d, c + Math.sin(a) * d, r * (0.03 + craterRand() * 0.05), 0, Math.PI * 2);
    ctx.fill();
  }
  // Terminator: erase the lit fill inside the phase ellipse, leaving a
  // crescent near new moon and a gibbous bulge near full.
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath();
  ctx.ellipse(c, c, Math.max(0.001, Math.abs(cosP) * r), r, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.globalCompositeOperation = 'source-over';
  moonTexture.needsUpdate = true;
  lastMoonPhaseDrawn = phase01;
}

function updateMoonTexture(phase01) {
  if (!moonTexture || !Number.isFinite(phase01)) return;
  const delta = Math.abs(phase01 - lastMoonPhaseDrawn);
  const wrapped = Math.min(delta, 1 - delta);
  if (wrapped > 0.004) drawMoonPhase(phase01);
}

function updateEnvironment() {
  // Keep the ocean and nearby terrain visible when the player is hundreds of
  // kilometres above or below sea level, while retaining the original view at
  // ordinary altitudes.
  const desiredFar = Math.max(3400, Math.abs(camera.position.y) * 2 + 1000);
  if (camera.far !== desiredFar) {
    camera.far = desiredFar;
    camera.updateProjectionMatrix();
  }
  const altitudeScale = Math.max(1, Math.abs(camera.position.y) / 1000);

  if (player.dungeonMode) {
    scene.background.set(0x050b12);
    scene.fog.color.set(0x050b12);
    scene.fog.density = 0.035;
    if (starPoints) starPoints.visible = false;
    if (moonMesh) moonMesh.visible = false;
    if (sunDiscMesh) sunDiscMesh.visible = false;
    if (sunGlowSprite) sunGlowSprite.visible = false;
    if (skyDomeMesh) skyDomeMesh.visible = false;
    if (cloudPuffs) cloudPuffs.group.visible = false;
    if (rainField) rainField.points.visible = false;
    updateCloudShadow(cloudOffsetMeters.x * 0.00032, cloudOffsetMeters.z * 0.00032, 0);
    return;
  }
  const underwater = camera.position.y < 0;
  const sky = camera.position.y > 35;
  const cycleState = dayCycle.state;
  // Sky weather: slow cloud/rain state from the clock + wind. The
  // cloud field advects at cloud-layer speed and drives the dome,
  // the 3D puffs, terrain cloud shadows, and the rain field.
  const skyNow = performance.now() / 1000;
  const skyDt = lastSkyNow === null ? 0 : Math.min(0.1, Math.max(0, skyNow - lastSkyNow));
  lastSkyNow = skyNow;
  skyClockSec += skyDt;
  currentWeather = sampleSkyWeather(skyClockSec, currentWind?.speed || 0);
  const windVecX = currentWind?.x || 0;
  const windVecZ = currentWind?.z || 0;
  cloudOffsetMeters.x += windVecX * skyDt * 0.9;
  cloudOffsetMeters.z += windVecZ * skyDt * 0.9;
  const skyDayAmt = THREE.MathUtils.clamp((cycleState.elevation + 0.06) / 0.34, 0, 1);
  updateCloudShadow(
    cloudOffsetMeters.x * 0.00032,
    cloudOffsetMeters.z * 0.00032,
    underwater ? 0 : currentWeather.cloudCover * 0.5 * skyDayAmt,
  );
  // Seasons: temperature (camera altitude), snow cover above the
  // freezing line, and the vegetation tint for the current season.
  const seasonInfo = seasonAt(dayCycle.totalDays);
  currentSeasonName = seasonInfo.name;
  currentTemperatureC = sampleTemperature({
    totalDays: dayCycle.totalDays, phase: dayCycle.phase,
    altitude: camera.position.y, cloudCover: currentWeather.cloudCover,
    elevation: cycleState.elevation,
  });
  const seaTemperatureC = sampleTemperature({
    totalDays: dayCycle.totalDays, phase: dayCycle.phase,
    altitude: 0, cloudCover: currentWeather.cloudCover,
    elevation: cycleState.elevation,
  });
  currentPrecipMode = precipitationMode(currentTemperatureC);
  updateSnow(
    underwater ? 0 : snowAmountFor(seaTemperatureC),
    snowLineFor(seaTemperatureC),
  );
  const vegMaterial = environment?.assets?.materials?.vegetation;
  if (vegMaterial?.color) {
    vegMaterial.color.copy(vegetationTintAt(seasonInfo.season01, seasonTmpColor));
  }
  if (underwater) {
    if (cloudPuffs) cloudPuffs.group.visible = false;
    if (rainField) rainField.points.visible = false;
    scene.background.set(0x062f47);
    scene.fog.color.set(0x062f47);
    scene.fog.density = 0.010 / altitudeScale;
  } else {
    scene.background.copy(cycleState.skyColor);
    if (sky) scene.background.lerp(SKY_HIGH_ALTITUDE, 0.35);
    scene.fog.color.copy(scene.background);
    // Rough seas come with storm haze: wind-driven fog thickening.
    const coldFog = 1 + Math.min(1, Math.max(0, (2 - currentTemperatureC) / 10)) * 0.55 * (1 - skyDayAmt * 0.4);
    const stormHaze = (1 + seaRoughness(currentWind?.speed || 0) * 0.45) * coldFog;
    scene.fog.density = (sky ? 0.0011 : 0.0015) / altitudeScale * cycleState.fogScale * stormHaze;
  }

  // Keep the short shadow frustum centred on the player. The world is far too
  // large for one static shadow camera, but settlements are local geometry.
  // Direction, colour, and intensity follow the day/night cycle (the
  // mirrored moon path keeps faint shadows after sunset).
  if (sunLight && player) {
    const sd = cycleState.sunDir;
    // Quantized frustum centre: the 150 m shadow box only recentres
    // every few metres of travel, which stops shadow swimming.
    const [shadowX, shadowZ] = snapShadowTarget(player.position.x, player.position.z, 3);
    sunLight.position.set(
      shadowX + sd.x * 108,
      player.position.y + Math.max(0.18, sd.y) * 108,
      shadowZ + sd.z * 108,
    );
    sunLight.target.position.set(shadowX, player.position.y, shadowZ);
    sunLight.target.updateMatrixWorld();
    sunLight.intensity = cycleState.sunIntensity * (1 - currentWeather.cloudCover * 0.5 * skyDayAmt);
    sunLight.color.copy(cycleState.sunColor);
  }
  if (fillLight && player) {
    fillLight.position.set(player.position.x + 70, player.position.y + 45, player.position.z - 55);
    fillLight.target.position.copy(player.position);
    fillLight.target.updateMatrixWorld();
    fillLight.intensity = cycleState.fillIntensity;
    if (cycleState.bounceColor) fillLight.color.copy(cycleState.bounceColor);
  }
  if (hemiLight) {
    hemiLight.intensity = cycleState.hemiIntensity;
    hemiLight.color.copy(cycleState.hemiSkyColor);
    hemiLight.groundColor.copy(cycleState.hemiGroundColor);
  }
  renderer.toneMappingExposure = cycleState.exposure;
  updateBuildingGlow(cycleState.windowGlow);
  if (ocean?.uniforms) {
    ocean.uniforms.uSunDir.value.copy(cycleState.sunDir);
    ocean.uniforms.uSunColor.value.copy(cycleState.sunColor);
    ocean.uniforms.uSkyColor.value.copy(cycleState.skyColor);
  }
  if (skyDomeMesh) skyDomeMesh.visible = !underwater;
  if (starPoints) {
    starPoints.visible = !underwater;
    moonMesh.visible = !underwater;
    sunDiscMesh.visible = !underwater;
    if (sunGlowSprite) sunGlowSprite.visible = !underwater;
    if (!underwater) {
      const eclipse = cycleState.eclipse || 0;
      starPoints.position.copy(camera.position);
      starMaterial.opacity = Math.min(1, cycleState.nightFactor + eclipse * 0.85) * 0.95;
      // The real moon: follows its own vector, lit by phase.
      moonMesh.position.copy(camera.position).addScaledVector(cycleState.moonVec, 1650);
      moonMesh.lookAt(camera.position);
      const moonUp = Math.max(0, Math.min(1, (cycleState.moonVec.y + 0.05) / 0.1));
      moonMesh.material.opacity = moonUp * (0.3 + 0.7 * (cycleState.moonIllumination ?? 1));
      updateMoonTexture(cycleState.moonPhase ?? 0.5);
      sunDiscMesh.position.copy(camera.position).addScaledVector(cycleState.sunVec, 1650);
      sunDiscMesh.lookAt(camera.position);
      sunDiscMesh.material.color.copy(cycleState.sunColor);
      const sunUp = Math.max(0, Math.min(1, (cycleState.elevation + 0.04) / 0.1));
      sunDiscMesh.material.opacity = sunUp * 0.95 * (1 - eclipse * 0.94);
      if (sunGlowSprite) {
        // Halo around the disc; during totality it becomes the corona.
        sunGlowSprite.position.copy(sunDiscMesh.position);
        const glow = Math.max(0, Math.min(1, (cycleState.elevation + 0.05) / 0.14));
        sunGlowSprite.material.opacity = Math.min(1, glow * 0.55 + eclipse * 0.8);
        sunGlowSprite.material.color.copy(cycleState.sunColor);
        const glowSize = 520 + eclipse * 300;
        sunGlowSprite.scale.set(glowSize, glowSize, 1);
        sunGlowSprite.visible = glow > 0.02 || eclipse > 0.02;
      }
      // Simulated sky dome: gradient, sun glow, procedural clouds.
      if (skyDomeMesh && skyDomeMaterial) {
        skyDomeMesh.position.copy(camera.position);
        const du = skyDomeMaterial.uniforms;
        du.uHorizon.value.copy(scene.background);
        du.uZenith.value.copy(scene.background).multiplyScalar(0.55)
          .lerp(SKY_HIGH_ALTITUDE, sky ? 0.25 : 0);
        du.uSunDir.value.copy(cycleState.sunVec);
        du.uSunColor.value.copy(cycleState.sunColor)
          .multiplyScalar((1 - (cycleState.eclipse || 0) * 0.92) * (1 - currentWeather.cloudCover * 0.4));
        du.uCloudCover.value = currentWeather.cloudCover;
        du.uCloudOffset.value.set(cloudOffsetMeters.x * 0.0011, cloudOffsetMeters.z * 0.0011);
        skyTmpColor.copy(cycleState.sunColor).lerp(WHITE_CLOUD, 0.25 + skyDayAmt * 0.6)
          .multiplyScalar(0.3 + 0.7 * skyDayAmt);
        du.uCloudLit.value.copy(skyTmpColor);
        du.uCloudShade.value.copy(skyTmpColor).multiplyScalar(0.55);
      }
      if (cloudPuffs) {
        cloudPuffs.update(skyDt, camera.position, windVecX, windVecZ,
          0.15 + currentWeather.cloudCover * 0.85, skyTmpColor);
      }
      if (rainField) {
        rainField.setPrecipitation(currentPrecipMode);
        rainField.update(skyDt, camera.position, windVecX, windVecZ, currentWeather.rainIntensity);
      }
    }
  }
}

function updateInhabitedHud() {
  if (!inhabitedIslands || !inhabitedSettlements) return;
  const registryStats = inhabitedIslands.stats;
  const fieldStats = inhabitedSettlements.stats;
  inhabitedCount.textContent = `${registryStats.inhabited.toLocaleString('en-US')} / ${registryStats.habitable.toLocaleString('en-US')}`;
  loadedSettlements.textContent = `${fieldStats.loaded} · ${fieldStats.buildings} مبنى`;
}

function updateHud(time) {
  const setDiscovery = (html) => {
    if (html !== lastDiscoveryHtml) {
      lastDiscoveryHtml = html;
      discovery.innerHTML = html;
    }
    discovery.classList.add('discovered');
  };
  if (time - lastHudUpdate < 0.12) return;
  lastHudUpdate = time;
  updateInhabitedHud();
  coordinates.textContent = `${Math.round(player.position.x)}, ${Math.round(player.position.z)}`;
  altitude.textContent = `${Math.round(player.position.y)} م`;
  chunkLabel.textContent = String(world.loadedChunkCount);
  const labels = { underwater: 'تحت الماء', surface: 'سطح الماء', sky: 'السماء', dungeon: 'دنجون', interior: 'داخل مبنى' };
  layerLabel.textContent = labels[player.layer];
  if (windLabel && currentWind) {
    windLabel.textContent = `${compassName(currentWind.x, currentWind.z)} · ${currentWind.speed.toFixed(0)} م/ث · بحر ${seaStateLabel(currentWind.speed)} · سحب ${Math.round(currentWeather.cloudCover * 100)}%${currentWeather.rainIntensity > 0.05 ? (currentPrecipMode === 'snow' ? ' · ثلج' : ' · مطر') : ''} · ${Math.round(currentTemperatureC)}°م · ${currentSeasonName}`;
  }

  if (player.dungeonMode) {
    const collected = dungeon.getLootSnapshot().length;
    const total = dungeon.lootItems.length;
    const alerted = dungeon.enemies.filter((enemy) => enemy.state === 'chase').length;
    const enemyStatus = alerted > 0 ? ` — ${alerted} من الأعداء يقترب` : '';
    setDiscovery(`<span class="discovery-icon" aria-hidden="true">◆</span><div><strong>أنت داخل الدنجون</strong><p>اضغط E للعودة إلى العالم. الكنز: ${collected} من ${total}. الأعداء: ${dungeon.enemies.length}${enemyStatus}.</p></div>`);
    return;
  }

  const discoveredIsland = skyIslands.discoverNearest(player.position);
  const nearbyInhabited = inhabitedSettlements.nearestSettlement(player.position, 140);
  if (discoveredIsland) {
    setDiscovery(`<span class="discovery-icon" aria-hidden="true">✦</span><div><strong>اكتشفت جزيرة طائرة!</strong><p>اكتشاف ${skyIslands.discoveredCount} من ${skyIslands.flyingCount} جزر طائرة في السجل.</p></div>`);
  } else if (nearbyInhabited) {
    const descriptor = nearbyInhabited.descriptor;
    const typeLabel = descriptor.settlementType === 'city' ? 'مدينة مأهولة' : 'قرية مأهولة';
    setDiscovery(`<span class="discovery-icon" aria-hidden="true">◆</span><div><strong>${typeLabel}</strong><p>استطاعة تحمل ${descriptor.capacity.toLocaleString('en-US')} نسمة · ${nearbyInhabited.blueprint.buildings.length} مبنى مرئي قريبًا.</p></div>`);
  } else if (settlements.nearestDungeonDistance(player.position) < 12) {
    setDiscovery('<span class="discovery-icon" aria-hidden="true">◆</span><div><strong>مدخل دنجون</strong><p>Blueprint متصل وفيه غرف ونقاط ظهور وكنز.</p></div>');
  }
}

function animate() {
  requestAnimationFrame(animate);
  const delta = Math.min(clock.getDelta(), 0.05);
  const time = clock.elapsedTime;
  dayCycle.update(delta);

  if (worldMap?.isOpen) {
    refreshMap();
    renderer.render(scene, camera);
    return;
  }

  // One wind sample per frame drives the ocean waves, sand drift,
  // tree sway, player air drift, visible streaks and the HUD readout
  // so they all agree. Sampled before the player moves so the drift
  // sampler inside PlayerController sees the same air.
  windSampleTime = time;
  currentWind = sampleWind(player.position.x, player.position.y, player.position.z, time, worldSeed, dayCycle.state.season01 || 0);
  if (ocean?.uniforms?.uWindDir) {
    const windLen = Math.max(0.01, currentWind.speed);
    ocean.uniforms.uWindDir.value.set(currentWind.x / windLen, currentWind.z / windLen);
    ocean.uniforms.uWindSpeed.value = Math.min(1.6, currentWind.speed / 10);
    ocean.setSeaState?.(currentWind.speed);
  }
  updateWindUniforms(time, currentWind);
  player.update(delta);
  updateGtaDoorTransitions();
  updateDoorPivots(delta);
  updateInteraction();
  updatePlacementGhost();
  if (player.dungeonMode) {
    const gainedLoot = dungeon.collectLoot(player.position);
    if (gainedLoot.length) grantLootRewards(gainedLoot.length);
    dungeon.updateEnemies(delta, player.position);
  }
  if (!player.dungeonMode && !player.interiorMode) {
    skyIslands.update(time, player.position);
    inhabitedSettlements.update(time, player.position);
    inhabitedSettlements.setViewPosition(player.position);
    syncInhabitedEnvironment();
    world.update(player.position);
    environment.update(player.position);
    underwater.update(player.position, { time });
    // Sand simulation: wind drift + footstep puffs on sandy ground, and
    // the animated shoreline ripple clock in the terrain shader.
    updateSandTime(time);
    if (sandSim) {
      const onSurface = player.layer === 'surface';
      const sandAmount = onSurface
        ? sampleSandAmount(player.position.x, player.position.z, worldSeed)
        : 0;
      sandSim.group.visible = sandAmount > 0.04;
      sandSim.update(delta, player.position, sandAmount, currentWind);
      if (sandAmount > 0.35) {
        const groundY = sampleHeight(player.position.x, player.position.z, worldSeed);
        const grounded = Math.abs(player.position.y - groundY) < 1.6;
        if (!lastSandStep) lastSandStep = { x: player.position.x, z: player.position.z };
        const stepped = Math.hypot(
          player.position.x - lastSandStep.x,
          player.position.z - lastSandStep.z,
        );
        if (grounded && stepped > 0.6) {
          sandSim.spawnPuff(player.position.x, groundY + 0.06, player.position.z, 5);
          lastSandStep = { x: player.position.x, z: player.position.z };
        }
      } else {
        lastSandStep = null;
      }
    }
    if (windStream) {
      const showWind = player.layer !== 'underwater';
      windStream.group.visible = showWind;
      if (showWind) windStream.update(delta, player.position, time);
    }
  } else {
    if (sandSim) sandSim.group.visible = false;
    if (windStream) windStream.group.visible = false;
    lastSandStep = null;
  }
  ocean.update(time, player.position, camera);
  if (!player.interiorMode) settlements.update(time, player.position);
  if (!player.dungeonMode && !player.interiorMode) drainVillagerGreetings();
  setSceneMode(player.dungeonMode);
  updateEnvironment();
  updateHud(time);
  // Riding the swell: while swimming near the surface the camera bobs
  // and rolls with the local wave instead of sitting dead-level.
  if (ocean && !player.dungeonMode && !player.interiorMode
    && player.position.y < 1.8 && player.position.y > -3.2) {
    const seabedY = sampleHeight(player.position.x, player.position.z, worldSeed);
    if (seabedY < player.position.y - 2) {
      const waveH = ocean.sampleWaveHeight(player.position.x, player.position.z, time);
      camera.position.y += waveH * 0.55;
      const waveSlope = ocean.sampleWaveHeight(player.position.x + 2, player.position.z, time) - waveH;
      camera.rotateZ(THREE.MathUtils.clamp(waveSlope * 0.35, -0.08, 0.08));
    }
  }
  renderer.render(scene, camera);
}

const clock = new THREE.Clock();

function setLoadingStage(text) {
  const label = loading?.querySelectorAll('span')[1];
  if (label) label.textContent = text;
}

/** Let the loading overlay paint between heavy synchronous build stages. */
function nextPaint() {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

async function start() {
  try {
    setLoadingStage('جارٍ تحميل القوام والنماذج…');
    const [detailMaps, buildingAssetLibrary] = await Promise.all([
      loadDetailTextures().catch(() => ({})),
      loadBuildingAssetLibrary().catch(() => null),
    ]);
    // Lazy bulk decor parts keep streaming in after boot; once they land,
    // swap any procedural fallbacks in placed furniture for real models.
    buildingAssetLibrary?.backgroundDone?.then(() => refreshAllPlayerFurnitureLayers()).catch(() => {});
    setLoadingStage('جارٍ تجهيز محرك العرض والعالم…');
    await nextPaint();
    // One procedural building-texture library shared by the spawn village
    // and the streamed inhabited settlements; generating it per field in
    // the browser costs seconds of canvas work at boot.
    const buildingTextureLibrary = createBuildingTextureLibrary(128, detailMaps, { cloneOverrides: true });
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: highQuality,
      powerPreference: 'high-performance',
    });
    const gl = renderer.getContext();
    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererName = debugInfo
      ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL)
      : gl.getParameter(gl.RENDERER);
    softwareRenderer = /swiftshader|llvmpipe|software/i.test(rendererName);
    const pixelRatioCap = softwareRenderer ? 0.75 : highQuality ? 1.5 : 1;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, pixelRatioCap));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0xa9c9d4);
    scene.fog = new THREE.FogExp2(0xa9c9d4, 0.0015);
    camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 3400);

    const hemisphere = new THREE.HemisphereLight(0xeaf3f7, 0x8a7f70, 1.25);
    hemiLight = hemisphere;
    scene.add(hemisphere);
    const sun = new THREE.DirectionalLight(0xfff3e0, 2.7);
    sun.castShadow = highQuality;
    sun.shadow.mapSize.set(softwareRenderer ? 1024 : 2048, softwareRenderer ? 1024 : 2048);
    sun.shadow.camera.left = -75;
    sun.shadow.camera.right = 75;
    sun.shadow.camera.top = 75;
    sun.shadow.camera.bottom = -75;
    sun.shadow.camera.near = 10;
    sun.shadow.camera.far = 280;
    sun.shadow.bias = -0.00035;
    // ~2.5 shadow texels (150 m / 2048): enough to kill terrain acne
    // without light leaking under eaves and thin walls.
    sun.shadow.normalBias = 0.18;
    sun.position.set(-55, 85, 38);
    scene.add(sun);
    scene.add(sun.target);
    sunLight = sun;
    const fill = new THREE.DirectionalLight(0xcfe0ea, 0.45);
    fill.position.set(70, 45, -55);
    scene.add(fill);
    scene.add(fill.target);
    fillLight = fill;

    // Celestial dome: seeded stars, moon, and sun disc ride the cycle.
    {
      let seedState = 987654321;
      const rand = () => {
        seedState = (seedState * 1664525 + 1013904223) >>> 0;
        return seedState / 4294967296;
      };
      const starCount = 900;
      const positions = new Float32Array(starCount * 3);
      for (let i = 0; i < starCount; i++) {
        const az = rand() * Math.PI * 2;
        const y = rand() * 1.15 - 0.12;
        const r = Math.sqrt(Math.max(0, 1 - y * y));
        positions[i * 3] = Math.cos(az) * r * 1700;
        positions[i * 3 + 1] = y * 1700;
        positions[i * 3 + 2] = Math.sin(az) * r * 1700;
      }
      const starGeo = new THREE.BufferGeometry();
      starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      starMaterial = new THREE.PointsMaterial({
        color: 0xcfe0f5, size: 1.6, sizeAttenuation: false,
        transparent: true, opacity: 0, fog: false, depthWrite: false,
      });
      starPoints = new THREE.Points(starGeo, starMaterial);
      starPoints.frustumCulled = false;
      scene.add(starPoints);
      // Moon disc painted per synodic phase (canvas texture, redrawn
      // only when the phase moved enough to see).
      const moonCanvas = document.createElement('canvas');
      moonCanvas.width = 256;
      moonCanvas.height = 256;
      moonCtx = moonCanvas.getContext('2d');
      moonTexture = new THREE.CanvasTexture(moonCanvas);
      drawMoonPhase(0.5);
      moonMesh = new THREE.Mesh(
        new THREE.CircleGeometry(52, 32),
        new THREE.MeshBasicMaterial({ map: moonTexture, transparent: true, opacity: 0, fog: false, depthWrite: false }),
      );
      moonMesh.frustumCulled = false;
      scene.add(moonMesh);
      sunDiscMesh = new THREE.Mesh(
        new THREE.CircleGeometry(80, 32),
        new THREE.MeshBasicMaterial({ color: 0xffe9b0, transparent: true, opacity: 0, fog: false, depthWrite: false }),
      );
      sunDiscMesh.frustumCulled = false;
      scene.add(sunDiscMesh);
      // Sun halo/c corona: radial-gradient sprite tracked to the disc.
      const glowCanvas = document.createElement('canvas');
      glowCanvas.width = 256;
      glowCanvas.height = 256;
      const glowCtx = glowCanvas.getContext('2d');
      const gradient = glowCtx.createRadialGradient(128, 128, 0, 128, 128, 128);
      gradient.addColorStop(0, 'rgba(255,255,255,0.9)');
      gradient.addColorStop(0.25, 'rgba(255,255,255,0.38)');
      gradient.addColorStop(0.6, 'rgba(255,255,255,0.12)');
      gradient.addColorStop(1, 'rgba(255,255,255,0)');
      glowCtx.fillStyle = gradient;
      glowCtx.fillRect(0, 0, 256, 256);
      const glowTexture = new THREE.CanvasTexture(glowCanvas);
      sunGlowSprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTexture, color: 0xffe9b0, transparent: true, opacity: 0,
        fog: false, depthWrite: false,
      }));
      sunGlowSprite.scale.set(520, 520, 1);
      sunGlowSprite.frustumCulled = false;
      scene.add(sunGlowSprite);
      // Simulated sky: dome shader, drifting puffs, rain, and the
      // shared noise field behind the terrain cloud shadows.
      skyDomeMaterial = createSkyDomeMaterial();
      skyDomeMesh = new THREE.Mesh(new THREE.SphereGeometry(1650, 32, 16), skyDomeMaterial);
      skyDomeMesh.frustumCulled = false;
      skyDomeMesh.renderOrder = -5;
      scene.add(skyDomeMesh);
      cloudPuffs = new CloudPuffs();
      scene.add(cloudPuffs.group);
      rainField = new Rain();
      scene.add(rainField.points);
      setCloudShadowTexture(createCloudNoiseTexture());
    }

    player = new PlayerController(camera, canvas, worldSeed);
    bindTouchControls(player, toggleDungeon, interactWithTarget);
    world = new World(scene, worldSeed, {
      renderRadius: highQuality ? 3 : 2,
      terrainMap: detailMaps.terrain ?? null,
      terrainBump: detailMaps.terrainBump ?? null,
      terrainSurfaceMap: detailMaps.surface ?? null,
      terrainSurfaceBump: detailMaps.surfaceBump ?? null,
    });
    ocean = new Ocean(scene, worldSeed);
    skyIslands = new SkyIslandField(scene, worldSeed, {
      renderRadius: highQuality ? 8000 : 5000,
      position: player.position,
    });
    setLoadingStage('جارٍ فهرسة الجزر المأهولة…');
    await nextPaint();
    inhabitedIslands = new InhabitedIslandRegistry(worldSeed, skyIslands.catalog);
    inhabitedSettlements = new InhabitedSettlementField(scene, worldSeed, {
      registry: inhabitedIslands,
      catalog: skyIslands.catalog,
      renderRadius: highQuality ? 8000 : 5000,
      // Null position: no instant settlement builds at boot (the ctor
      // default position would build near spawn anyway); animate() streams
      // them in over the first frames.
      position: null,
      maxLoaded: highQuality ? 4 : 2,
      assetLibrary: buildingAssetLibrary,
      textureOverrides: detailMaps,
      cloneTextureOverrides: true,
      textureLibrary: buildingTextureLibrary,
    });
    worldMap = new WorldMap(mapCanvas, skyIslands.catalog, { inhabitedRegistry: inhabitedIslands });
    player.setWorldHeightSampler((x, z, eyeY = null) => {
      const islandFloor = skyIslands.heightAt(x, z);
      const buildingFloor = Math.max(
        settlements?.floorAt(x, z, eyeY) ?? -Infinity,
        inhabitedSettlements.floorAt(x, z, eyeY),
      );
      return Math.max(Number.isFinite(islandFloor) ? islandFloor : -Infinity, buildingFloor);
    });
    player.setFloorSnap(true);
    setLoadingStage('جارٍ بناء القرية والمنطقة المحيطة…');
    await nextPaint();
    settlements = new SettlementField(scene, worldSeed, detailMaps, {
      assetLibrary: buildingAssetLibrary,
      cloneTextureOverrides: true,
      textureLibrary: buildingTextureLibrary,
    });
    settlements.setViewPosition(player.position);
    environment = new EnvironmentField(scene, worldSeed, {
      renderRadius: highQuality ? 2 : 1,
      isBlocked: (x, y, z) => settlements.isEnvironmentBlocked(x, z, y)
        || inhabitedSettlements.isEnvironmentBlocked(x, z, y),
      environmentMaps: detailMaps,
    });
    underwater = new UnderwaterField(scene, worldSeed, {
      renderRadius: 1,
      environmentMaps: detailMaps,
    });
    sandSim = new SandSimulation(scene, `${worldSeed}:sand`);
    windStream = new WindStream(scene, worldSeed);
    player.setWorldCollision(buildingCollision);
    player.setWindSampler((x, y, z) => sampleWind(x, y, z, windSampleTime, worldSeed, dayCycle.state.season01 || 0));
    dungeon = new DungeonField(scene, worldSeed);
    try {
      saveStore = new SaveStore(window.localStorage);
    } catch {
      saveStore = null;
    }
    syncInhabitedEnvironment();
    world.update(player.position, { instant: true });
    environment.update(player.position, { instant: true });
    underwater.update(player.position, { instant: true, time: 0 });
    skyIslands.update(0, player.position, { instant: true });
    // Stream inhabited settlements in over the first frames instead of
    // building them all synchronously before the world becomes interactive.
    inhabitedSettlements.update(0, player.position);
    inhabitedSettlements.setViewPosition(player.position);
    syncInhabitedEnvironment();
    ocean.update(0, player.position, camera);
    updateEnvironment();
    renderer.render(scene, camera);
    loading.hidden = true;

    window.__seaworld = {
      scene, camera, renderer, world, player, skyIslands, inhabitedIslands, inhabitedSettlements, worldMap, settlements, environment, underwater, dungeon, worldSeed, saveGame, loadGame,
    };
    applyQuality();
    animate();
    // Precompilation is an optimization only; run it after the world is
    // already interactive instead of holding the loading screen for it. A
    // browser without parallel shader compilation still uses the normal path.
    Promise.resolve()
      .then(() => world.precompile(renderer, camera))
      .catch((error) => console.warn('Terrain low-quality precompile was skipped.', error));
  } catch (error) {
    showError(error);
  }
}

function toggleDungeon() {
  if (!player || worldMap?.isOpen) return;
  if (player.dungeonMode) {
    player.exitDungeon();
    setSceneMode(false);
    return;
  }

  if (settlements.nearestDungeonDistance(player.position) >= 12) return;
  player.enterDungeon(
    dungeon.getSpawn(),
    dungeon.getBounds(),
    (x, z) => dungeon.isWalkable(x, z),
  );
  setSceneMode(true);
}

let doorFadeEl = null;
let doorTransitionBusy = false;
let lastDoorTransitionAt = 0;

function setBuildingInteriorLit(buildingId, lit) {
  settlements?.setInteriorLit?.(buildingId, lit);
  inhabitedSettlements?.setInteriorLit?.(buildingId, lit);
}

function buildingCollision(x, z, y) {
  return settlements.isBlocked(x, z, y) || inhabitedSettlements.isBlocked(x, z, y);
}

function gtaBuildingSources() {
  const sources = [];
  const spawn = settlements?.blueprint?.settlement?.buildings;
  if (spawn) sources.push(spawn);
  const items = inhabitedSettlements?.items;
  if (items) {
    for (const item of items.values()) {
      if (item.blueprint?.buildings) sources.push(item.blueprint.buildings);
    }
  }
  return sources;
}

function findBuildingById(id) {
  if (!id) return null;
  for (const buildings of gtaBuildingSources()) {
    const found = buildings.find((building) => building.id === id);
    if (found) return found;
  }
  return null;
}

function surfaceEyeY(x, z) {
  const sampled = player.worldHeightSampler?.(x, z);
  const terrain = sampleHeight(x, z, worldSeed);
  return Math.max(terrain, Number.isFinite(sampled) ? sampled : -Infinity) + 1.4;
}

function ensureDoorFade() {
  if (doorFadeEl) return doorFadeEl;
  doorFadeEl = document.createElement('div');
  doorFadeEl.style.cssText = 'position:fixed;inset:0;background:#000;opacity:0;pointer-events:none;transition:opacity .18s ease;z-index:9999;';
  document.body.appendChild(doorFadeEl);
  return doorFadeEl;
}

function fadeThroughDoorTransition(midpoint) {
  const fade = ensureDoorFade();
  fade.style.opacity = '1';
  setTimeout(() => {
    midpoint();
    fade.style.opacity = '0';
  }, 200);
}

/**
 * GTA-style door transitions: walking into a facade doorway fades to black
 * and teleports the player into the separate interior room; walking into
 * the interior door brings them back outside the facade door. A short
 * cooldown plus arrival points outside both trigger zones prevents loops.
 */
function updateGtaDoorTransitions() {
  if (!player || doorTransitionBusy || worldMap?.isOpen || !player.inputEnabled) return;
  if (performance.now() - lastDoorTransitionAt < 650) return;
  if (player.interiorMode) {
    const building = findBuildingById(player.interiorBuildingId);
    if (!building?.gtaInterior) return;
    if (!isAtBuildingDoor(building.gtaInterior, player.position.x, player.position.z, true)) return;
    if (player.isSitting || !isDoorPassable(building.id)) return;
    doorTransitionBusy = true;
    player.setInputEnabled(false);
    fadeThroughDoorTransition(() => {
      const transition = getGtaTransition(building, true);
      setBuildingInteriorLit(building.id, false);
      player.exitInterior();
      player.position.set(transition.x, surfaceEyeY(transition.x, transition.z), transition.z);
      player.yaw = transition.yaw;
      player.pitch = -0.08;
      player.updateCamera();
      player.setInputEnabled(true);
      doorTransitionBusy = false;
      lastDoorTransitionAt = performance.now();
    });
    return;
  }
  if (player.dungeonMode) return;
  for (const buildings of gtaBuildingSources()) {
    const building = buildings.find((candidate) => candidate.gtaInterior
      && isDoorPassable(candidate.id)
      && isAtBuildingDoor(candidate, player.position.x, player.position.z, false));
    if (!building) continue;
    doorTransitionBusy = true;
    player.setInputEnabled(false);
    fadeThroughDoorTransition(() => {
      const transition = getGtaTransition(building, false);
      player.enterInterior({
        position: { x: transition.x, y: transition.y, z: transition.z },
        yaw: transition.yaw,
        pitch: -0.08,
        buildingId: building.id,
        bounds: getGtaInteriorBounds(building.gtaInterior),
        collision: buildingCollision,
      });
      setBuildingInteriorLit(building.id, true);
      player.setInputEnabled(true);
      doorTransitionBusy = false;
      lastDoorTransitionAt = performance.now();
    });
    return;
  }
}

/**
 * Context interaction (problem 8): the nearest usable door or seat within
 * reach gets a prompt; F toggles the door swing or sits the player down.
 * Doors default closed on GTA facades and open in walk-in rooms; sitting
 * freezes the eye at the seat until the player moves or presses F again.
 */
let interactPromptEl = null;
let currentInteract = null;

function ensureInteractPrompt() {
  if (interactPromptEl) return interactPromptEl;
  interactPromptEl = document.createElement('div');
  interactPromptEl.id = 'interact-prompt';
  interactPromptEl.style.cssText = 'position:fixed;left:50%;bottom:96px;transform:translateX(-50%);z-index:60;pointer-events:none;display:none;background:rgba(12,18,24,.82);color:#f2e9d8;border:1px solid rgba(242,233,216,.35);border-radius:999px;padding:7px 16px;font-size:15px;font-family:inherit;direction:rtl;';
  document.body.appendChild(interactPromptEl);
  return interactPromptEl;
}

/**
 * Player furniture customization: buildings keep their fixed themed
 * pieces; the player places personal furniture (catalog pieces) from an
 * inventory earned through dungeon loot (+coins, occasional furniture
 * drops), gathering placed pieces back up, and buying at shop buildings.
 * G toggles placement mode (ghost preview, [ ] choose, R rotate, F
 * place), T opens the shop near shop buildings, F picks a placed piece
 * back up. All state persists in the save's furniture field.
 */
const STARTER_INVENTORY = { chair: 2, bench: 1, rug: 1, table: 1 };
const SPECIAL_LOOT_CYCLE = ['armchair', 'pouf', 'cabinet', 'rocking-chair', 'sofa', 'lounge-chair', 'tool-chest', 'chinese-armchair', 'spinning-wheel', 'drill-press'];
const CATALOG_KINDS = Object.keys(PLAYER_FURNITURE_CATALOG);
let furnitureInventory = new Map(Object.entries(STARTER_INVENTORY));
let furnitureCoins = 0;
let furnitureLootCounter = 0;
let placementMode = false;
let shopMode = false;
let placementKind = 'chair';
let placementRot = 0;
let shopKindIndex = 0;
let placementGhost = null;
let placementCandidate = null;

function grantFurniture(kind, count = 1) {
  furnitureInventory.set(kind, (furnitureInventory.get(kind) || 0) + count);
}

function grantLootRewards(count) {
  furnitureCoins += count * 5;
  for (let i = 0; i < count; i++) {
    furnitureLootCounter += 1;
    if (furnitureLootCounter % 4 === 0) {
      const kind = SPECIAL_LOOT_CYCLE[(furnitureLootCounter / 4 - 1) % SPECIAL_LOOT_CYCLE.length];
      grantFurniture(kind);
    }
  }
}

function firstOwnedKind() {
  return CATALOG_KINDS.find((kind) => (furnitureInventory.get(kind) || 0) > 0) || null;
}

function findFurnitureHost() {
  if (!player || player.dungeonMode) return null;
  if (player.interiorMode) {
    const host = findBuildingById(player.interiorBuildingId)?.gtaInterior;
    return host ? { building: host, host } : null;
  }
  for (const buildings of gtaBuildingSources()) {
    for (const building of buildings) {
      if (building.gtaInterior) continue;
      const local = worldToBuildingLocal(building, player.position.x, player.position.z);
      const inMain = Math.abs(local.x) <= building.width / 2 && Math.abs(local.z) <= building.depth / 2;
      let inAnnex = false;
      if (!inMain) {
        const bounds = getAnnexSpec(building)?.bounds;
        inAnnex = Boolean(bounds && local.x >= bounds.minX && local.x <= bounds.maxX
          && local.z >= bounds.minZ && local.z <= bounds.maxZ);
      }
      if (inMain || inAnnex) return { building, host: building };
    }
  }
  return null;
}

const _aimDir = new THREE.Vector3();
function placementAimLocal(host) {
  camera.getWorldDirection(_aimDir);
  _aimDir.y = 0;
  if (_aimDir.lengthSq() < 1e-6) _aimDir.set(0, 0, -1);
  _aimDir.normalize();
  return worldToBuildingLocal(host, player.position.x + _aimDir.x * 1.6, player.position.z + _aimDir.z * 1.6);
}

function computePlacementCandidate() {
  const found = findFurnitureHost();
  if (!found || !camera) return null;
  const { host } = found;
  const local = placementAimLocal(host);
  const snap = (v) => Math.round(v / 0.25) * 0.25;
  const relativeY = player.position.y - host.position.y;
  const floors = [...new Set(getFurnitureSpecs(host).map((s) => s.baseY ?? 0))].sort((a, b) => a - b);
  if (host.floors >= 2 && !floors.some((fy) => fy > 0.1) && getInteriorStairSpec(host)) {
    floors.push(INTERIOR_STAIR_RISE);
  }
  const balconySpec = getBalconySpec(host);
  if (balconySpec && !floors.some((fy) => Math.abs(fy - balconySpec.y) < 0.3)) {
    floors.push(balconySpec.y);
  }
  let baseY = floors[0] ?? 0;
  let bestDiff = Infinity;
  for (const fy of floors) {
    const diff = Math.abs(relativeY - 1.65 - fy);
    if (diff < bestDiff) { bestDiff = diff; baseY = fy; }
  }
  const spec = makePlayerFurnitureSpec(placementKind, snap(local.x), snap(local.z), placementRot, baseY);
  if (!spec) return null;
  return { host, spec, valid: validatePlayerFurniturePlacement(host, spec).ok };
}

function ensurePlacementGhost() {
  if (!placementGhost) {
    placementGhost = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({ color: 0x7dff7a, transparent: true, opacity: 0.45, depthWrite: false }),
    );
    placementGhost.visible = false;
    scene.add(placementGhost);
  }
  return placementGhost;
}

function updatePlacementGhost() {
  const ghost = ensurePlacementGhost();
  if (!placementMode || !scene) {
    ghost.visible = false;
    placementCandidate = null;
    return;
  }
  const candidate = computePlacementCandidate();
  placementCandidate = candidate;
  if (!candidate) {
    ghost.visible = false;
    return;
  }
  const { host, spec } = candidate;
  const world = localToWorld(host, spec.x, spec.z);
  ghost.visible = true;
  ghost.position.set(world.x, host.position.y + (spec.baseY ?? 0) + spec.h / 2 + 0.04, world.z);
  ghost.scale.set(spec.w, spec.h, spec.d);
  ghost.rotation.set(0, (host.rotation || 0) + (spec.rotY || 0), 0);
  ghost.material.color.setHex(candidate.valid ? 0x7dff7a : 0xff5555);
}

function cyclePlacementKind(dir) {
  const owned = CATALOG_KINDS.filter((kind) => (furnitureInventory.get(kind) || 0) > 0);
  if (!owned.length) return;
  const idx = owned.indexOf(placementKind);
  placementKind = owned[(idx + dir + owned.length) % owned.length];
}

function isNearShop() {
  const building = findInteractBuilding();
  return Boolean(building && building.variant === 'shop');
}

function updateModePrompt() {
  const prompt = ensureInteractPrompt();
  if (placementMode) {
    const candidate = placementCandidate || computePlacementCandidate();
    const entry = PLAYER_FURNITURE_CATALOG[placementKind];
    const owned = furnitureInventory.get(placementKind) || 0;
    const valid = candidate?.valid && owned > 0;
    prompt.textContent = `وضع الأثاث: ${entry.label} (لديك ×${owned}) — [ ] اختيار · R تدوير · F ${valid ? 'ضع هنا' : owned > 0 ? 'المكان غير صالح' : 'انتهت القطع'} · G خروج`;
  } else if (shopMode) {
    const kind = CATALOG_KINDS[shopKindIndex];
    const entry = PLAYER_FURNITURE_CATALOG[kind];
    const afford = furnitureCoins >= entry.price;
    prompt.textContent = `متجر الأثاث: ${entry.label} — ${entry.price} عملة (لديك ${furnitureCoins}) · [ ] تنقّل · F ${afford ? 'شراء' : 'لا تملك ما يكفي'} · T خروج`;
  }
  prompt.style.display = 'block';
}

function confirmPlacement() {
  const candidate = placementCandidate || computePlacementCandidate();
  if (!candidate || !candidate.valid) return;
  const owned = furnitureInventory.get(placementKind) || 0;
  if (owned <= 0) return;
  if (!addPlayerFurniture(candidate.host, candidate.spec)) return;
  furnitureInventory.set(placementKind, owned - 1);
  if (owned - 1 <= 0) {
    const next = firstOwnedKind();
    if (next) placementKind = next;
    else placementMode = false;
  }
}

function buyShopItem() {
  const kind = CATALOG_KINDS[shopKindIndex];
  const price = PLAYER_FURNITURE_CATALOG[kind]?.price;
  if (price === undefined || furnitureCoins < price) return;
  furnitureCoins -= price;
  grantFurniture(kind);
}

function findInteractBuilding() {
  if (!player) return null;
  if (player.interiorMode) {
    return findBuildingById(player.interiorBuildingId)?.gtaInterior || null;
  }
  if (player.dungeonMode) return null;
  let best = null;
  let bestDistanceSq = Infinity;
  for (const buildings of gtaBuildingSources()) {
    for (const building of buildings) {
      const reach = Math.max(building.width, building.depth) * 0.75 + 2.5;
      const dx = player.position.x - building.position.x;
      const dz = player.position.z - building.position.z;
      const distanceSq = dx * dx + dz * dz;
      if (distanceSq <= reach * reach && distanceSq < bestDistanceSq) {
        best = building;
        bestDistanceSq = distanceSq;
      }
    }
  }
  return best;
}

function updateInteraction() {
  const prompt = ensureInteractPrompt();
  currentInteract = null;
  if (!player || player.dungeonMode || worldMap?.isOpen || !player.inputEnabled) {
    prompt.style.display = 'none';
    return;
  }
  if (player.isSitting) {
    currentInteract = { type: 'stand' };
    prompt.textContent = 'F — قف';
    prompt.style.display = 'block';
    return;
  }
  if (placementMode || shopMode) {
    updatePlacementGhost();
    if ((placementMode && !findFurnitureHost()) || (shopMode && !isNearShop())) {
      placementMode = false;
      shopMode = false;
      prompt.style.display = 'none';
      return;
    }
    updateModePrompt();
    return;
  }
  const building = findInteractBuilding();
  if (!building) {
    prompt.style.display = 'none';
    return;
  }
  const local = worldToBuildingLocal(building, player.position.x, player.position.z);
  const relativeY = player.position.y - building.position.y;
  let best = null;
  let bestDistance = Infinity;
  const door = getDoorSpec(building);
  const key = doorKeyFor(building);
  const doorRecord = key ? getDoorRecordFor(key) : null;
  if (doorRecord && !door.radius) {
    const distance = Math.hypot(local.x - door.x, local.z - door.z);
    if (distance <= 2.2) {
      best = { type: 'door', building, key, dist: distance };
      bestDistance = distance;
    }
  }
  // Interior partition door (same toggle path, its own registry key).
  const partition = getPartitionSpec(building);
  if (partition) {
    const pkey = partitionDoorKeyFor(building);
    const precord = pkey ? getDoorRecordFor(pkey) : null;
    if (precord && relativeY > partition.minY - 0.6 && relativeY < partition.openingTop + 0.6) {
      const distance = Math.hypot(local.x - partition.openingX, local.z - partition.z);
      if (distance <= 2.2 && distance < bestDistance) {
        best = { type: 'door', building, key: pkey, dist: distance };
        bestDistance = distance;
      }
    }
  }
  // Rear service door (walk-in buildings, ground floor; own registry key).
  const serviceDoor = getServiceDoorSpec(building);
  if (serviceDoor) {
    const skey = serviceDoorKeyFor(building);
    const srecord = skey ? getDoorRecordFor(skey) : null;
    if (srecord && relativeY > INTERIOR_FLOOR_HEIGHT - 0.6
      && relativeY < INTERIOR_FLOOR_HEIGHT + serviceDoor.height + 0.6) {
      const distance = Math.hypot(local.x - serviceDoor.x, local.z - serviceDoor.z);
      if (distance <= 2.2 && distance < bestDistance) {
        best = { type: 'door', building, key: skey, dist: distance };
        bestDistance = distance;
      }
    }
  }
  const seat = findSeatSpec(building, local, relativeY, 1.7);
  if (seat) {
    const distance = Math.hypot(local.x - seat.x, local.z - seat.z);
    if (distance < bestDistance) best = { type: 'seat', building, spec: seat, dist: distance };
  }
  // Toggleable interior lamps: nearest fixture within reach on this floor
  // (own registry keys; F flips the lamp state and field gating follows).
  const lampSpecs = player.interiorMode
    ? getGtaRoomLampSpecs(building)
    : getEmbeddedInteriorLightSpecs(building);
  lampSpecs.forEach((spec, index) => {
    const [lx, ly, lz] = spec.position;
    if (relativeY < ly - 1.4 || relativeY > ly + 1.9) return;
    const key = lampKeyFor(building, index);
    if (!key) return;
    const distance = Math.hypot(local.x - lx, local.z - lz);
    if (distance <= 2.2 && distance < bestDistance) {
      best = { type: 'lamp', building, key, dist: distance };
      bestDistance = distance;
    }
  });
  // Pick up a player-placed piece in front of the player (gathering:
  // the piece returns to the inventory). Only inside a real room.
  if (player.interiorMode || !building.gtaInterior) {
    const aim = placementAimLocal(building);
    const picked = findPlayerFurnitureAt(building, aim.x, aim.z, Math.max(0, relativeY - 1.65), 1.8);
    if (picked && picked.dist < bestDistance) {
      best = { type: 'pickup', building, index: picked.index, kind: picked.spec.kind, dist: picked.dist };
      bestDistance = picked.dist;
    }
  }
  if (!best) {
    prompt.style.display = 'none';
    return;
  }
  currentInteract = best;
  prompt.textContent = best.type === 'door'
    ? (getDoorRecordFor(best.key)?.open ? 'F — أغلق الباب' : 'F — افتح الباب')
    : best.type === 'lamp'
      ? (isLampOn(best.key) ? 'F — أطفئ المصباح' : 'F — شغّل المصباح')
      : best.type === 'pickup'
        ? `F — التقط (${PLAYER_FURNITURE_CATALOG[best.kind]?.label || best.kind})`
        : 'F — اجلس';
  prompt.style.display = 'block';
}

function interactWithTarget() {
  if (!player || worldMap?.isOpen || !player.inputEnabled || doorTransitionBusy) return;
  if (placementMode) {
    confirmPlacement();
    return;
  }
  if (shopMode) {
    buyShopItem();
    return;
  }
  if (player.isSitting) {
    player.standUp();
    return;
  }
  const target = currentInteract;
  if (!target) return;
  if (target.type === 'door') {
    toggleDoor(target.key);
    return;
  }
  if (target.type === 'lamp') {
    toggleLamp(target.key);
    // Re-apply the room's lit state so the GTA pair follows immediately;
    // embedded walk-in lights re-gate on the next field update.
    if (player.interiorMode && player.interiorBuildingId) {
      setBuildingInteriorLit(player.interiorBuildingId, true);
    }
    return;
  }
  if (target.type === 'pickup') {
    const removed = removePlayerFurnitureAt(target.building, target.index);
    if (removed) grantFurniture(removed.kind);
    return;
  }
  if (target.type === 'seat') {
    const { building, spec } = target;
    const base = spec.baseY ?? INTERIOR_FLOOR_HEIGHT;
    const seatWorld = localToWorld(building, spec.x, spec.z);
    player.sitAt({
      x: seatWorld.x,
      y: building.position.y + base + 0.04 + seatEyeHeight(spec),
      z: seatWorld.z,
    }, Math.PI + (building.rotation || 0));
  }
}

function saveGame() {
  if (!player) return;
  try {
    if (!saveStore) throw new Error('التخزين المحلي غير متاح');
    const document = createSaveDocument({
      worldSeed,
      player: player.getSnapshot(),
      discoveredSkyIslands: skyIslands.getDiscoveredIds(),
      dungeon: { collectedLoot: dungeon.getLootSnapshot() },
      doors: getDoorStatesSnapshot(),
      lamps: getLampStatesSnapshot(),
      dayPhase: dayCycle.phase,
      dayTotal: dayCycle.totalDays,
      furniture: {
        inventory: Object.fromEntries(furnitureInventory),
        coins: furnitureCoins,
        lootCounter: furnitureLootCounter,
        placed: getPlayerFurnitureSnapshot(),
      },
    });
    saveStore.save(document);
    setSaveStatus('تم حفظ التقدم محليًا');
  } catch (error) {
    setSaveStatus(`تعذر الحفظ: ${error.message}`, true);
  }
}

function loadGame() {
  if (!player) return;
  try {
    if (!saveStore) throw new Error('التخزين المحلي غير متاح');
    const document = saveStore.load();
    if (!document) {
      setSaveStatus('لا يوجد حفظ محلي');
      return;
    }
    if (document.world.seed !== worldSeed) {
      throw new Error('بذرة الحفظ مختلفة عن بذرة العالم الحالي');
    }
    const savedPlayer = document.player;
    if (savedPlayer.dungeonMode && !dungeon.isWalkable(savedPlayer.position.x, savedPlayer.position.z)) {
      throw new Error('موقع اللاعب المحفوظ داخل الدنجون غير صالح');
    }
    let interiorBounds = null;
    let interiorCollisionFn = null;
    if (savedPlayer.interiorMode) {
      const interiorBuilding = findBuildingById(savedPlayer.interiorBuildingId);
      if (!interiorBuilding?.gtaInterior) throw new Error('مبنى الداخلية المحفوظة غير موجود في هذا العالم');
      interiorBounds = getGtaInteriorBounds(interiorBuilding.gtaInterior);
      interiorCollisionFn = buildingCollision;
    }
    player.restoreSnapshot(savedPlayer, {
      dungeonBounds: savedPlayer.dungeonMode ? dungeon.getBounds() : null,
      collision: savedPlayer.dungeonMode ? (x, z) => dungeon.isWalkable(x, z) : null,
      interiorBounds,
      interiorCollision: interiorCollisionFn,
    });
    restoreDoorStates(document.doors);
    restoreLampStates(document.lamps);
    if (document.dayTotal !== null && document.dayTotal !== undefined) {
      dayCycle.setAbsoluteDays(document.dayTotal);
    } else if (document.dayPhase !== null && document.dayPhase !== undefined) {
      dayCycle.setPhase(document.dayPhase);
    }
    furnitureCoins = document.furniture.coins;
    furnitureLootCounter = document.furniture.lootCounter;
    furnitureInventory = new Map(Object.entries(document.furniture.inventory));
    restorePlayerFurniture(document.furniture.placed);
    if (player.interiorMode && player.interiorBuildingId) {
      setBuildingInteriorLit(player.interiorBuildingId, true);
    }
    skyIslands.setDiscoveredIds(document.discoveredSkyIslands);
    dungeon.restoreLoot(document.dungeon.collectedLoot);
    setSceneMode(savedPlayer.dungeonMode);
    if (!savedPlayer.dungeonMode && !savedPlayer.interiorMode) {
      world.update(player.position, { instant: true });
      environment.update(player.position, { instant: true });
      underwater.update(player.position, { instant: true, time: 0 });
      skyIslands.update(0, player.position, { instant: true });
      inhabitedSettlements.update(0, player.position, { instant: true });
      syncInhabitedEnvironment();
    }
    updateEnvironment();
    setSaveStatus('تم تحميل الحفظ');
  } catch (error) {
    setSaveStatus(`تعذر التحميل: ${error.message}`, true);
  }
}

window.addEventListener('keydown', (event) => {
  if (isEditableTarget(event.target)) return;
  if (event.code === 'KeyM' && !event.repeat) {
    event.preventDefault();
    setMapOpen(!worldMap?.isOpen);
    return;
  }
  if (event.code === 'Escape' && worldMap?.isOpen && !event.repeat) {
    event.preventDefault();
    setMapOpen(false);
    return;
  }
  if (event.code === 'Escape' && (placementMode || shopMode) && !event.repeat) {
    event.preventDefault();
    placementMode = false;
    shopMode = false;
    return;
  }
  if (event.code === 'KeyG' && !event.repeat) {
    event.preventDefault();
    if (placementMode) {
      placementMode = false;
    } else if (!shopMode && player && !player.isSitting && findFurnitureHost()) {
      placementMode = true;
      if (!((furnitureInventory.get(placementKind) || 0) > 0)) {
        placementKind = firstOwnedKind() || placementKind;
      }
    }
    return;
  }
  if (event.code === 'KeyT' && !event.repeat) {
    event.preventDefault();
    if (shopMode) {
      shopMode = false;
    } else if (!placementMode && isNearShop()) {
      shopMode = true;
    }
    return;
  }
  if (event.code === 'KeyN' && !event.repeat) {
    // Skip the day forward (1/16 of the cycle per press).
    event.preventDefault();
    dayCycle.advance(1 / 16);
    return;
  }
  if (placementMode && event.code === 'KeyR' && !event.repeat) {
    event.preventDefault();
    placementRot = (placementRot + 1) % 4;
    return;
  }
  if ((placementMode || shopMode)
    && (event.code === 'BracketLeft' || event.code === 'BracketRight') && !event.repeat) {
    event.preventDefault();
    const dir = event.code === 'BracketRight' ? 1 : -1;
    if (placementMode) cyclePlacementKind(dir);
    else shopKindIndex = (shopKindIndex + dir + CATALOG_KINDS.length) % CATALOG_KINDS.length;
    return;
  }
  if (event.code === 'KeyF' && !event.repeat) {
    event.preventDefault();
    interactWithTarget();
    return;
  }
  if (event.code !== 'KeyE' || event.repeat) return;
  event.preventDefault();
  toggleDungeon();
});

seedForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const seed = seedInput.value.trim() || 'SEA-2026';
  window.location.search = `?seed=${encodeURIComponent(seed)}`;
});

function applyQuality() {
  if (!renderer || !world || !environment || !settlements || !skyIslands || !inhabitedSettlements) return;
  if (sunLight) sunLight.castShadow = highQuality;
  const pixelRatioCap = softwareRenderer ? 0.75 : highQuality ? 1.5 : 1;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, pixelRatioCap));
  world.setRenderRadius(highQuality ? 3 : 2);
  world.setTerrainSegments(highQuality ? CHUNK_SEGMENTS : 24);
  skyIslands.setRenderRadius(highQuality ? 8000 : 5000);
  inhabitedSettlements.setMaxLoaded(highQuality ? 4 : 2);
  inhabitedSettlements.setRenderRadius(highQuality ? 8000 : 5000);
  inhabitedSettlements.setQuality(highQuality);
  environment.setRenderRadius(highQuality ? 2 : 1);
  settlements.setQuality(highQuality);
  qualityButton.textContent = `الجودة: ${highQuality ? 'عالية' : 'منخفضة'}`;
}

qualityButton.addEventListener('click', () => {
  if (!renderer || !world || !environment || !underwater || !player || !settlements || !skyIslands || !inhabitedSettlements) return;
  highQuality = !highQuality;
  applyQuality();
  inhabitedSettlements.setViewPosition(player.position);
  settlements.setViewPosition(player.position);
  world.update(player.position, { instant: true });
  environment.update(player.position, { instant: true });
  underwater.update(player.position, { instant: true, time: 0 });
  skyIslands.update(0, player.position, { instant: true });
  inhabitedSettlements.update(0, player.position, { instant: true });
  syncInhabitedEnvironment();
});

resetButton.addEventListener('click', () => {
  if (!player) return;
  if (player.dungeonMode) toggleDungeon();
  player.reset();
  resetDoorStates();
  resetLampStates();
  resetPlayerFurniture();
  furnitureInventory = new Map(Object.entries(STARTER_INVENTORY));
  furnitureCoins = 0;
  furnitureLootCounter = 0;
  placementMode = false;
  shopMode = false;
  setSceneMode(false);
  world.update(player.position, { instant: true });
  environment.update(player.position, { instant: true });
  underwater.update(player.position, { instant: true, time: 0 });
  skyIslands.update(0, player.position, { instant: true });
  inhabitedSettlements.update(0, player.position, { instant: true });
  syncInhabitedEnvironment();
});

saveButton.addEventListener('click', saveGame);
loadButton.addEventListener('click', loadGame);
mapButton.addEventListener('click', () => setMapOpen(true));
mapGlobeButton.addEventListener('click', () => {
  if (!worldMap) return;
  worldMap.toggleGlobe();
  refreshMap();
});
mapCloseButton.addEventListener('click', () => setMapOpen(false));
mapWorldButton.addEventListener('click', () => {
  worldMap?.showWorld();
  refreshMap();
});
mapPlayerButton.addEventListener('click', () => {
  if (!worldMap || !player) return;
  worldMap.centerOnPlayer(getMapPlayerPosition());
  refreshMap();
});
mapZoomInButton.addEventListener('click', () => {
  worldMap?.zoom(1.5);
  refreshMap();
});
mapZoomOutButton.addEventListener('click', () => {
  worldMap?.zoom(1 / 1.5);
  refreshMap();
});

window.addEventListener('resize', () => {
  if (!renderer || !camera) return;
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  if (worldMap?.isOpen) {
    worldMap.resize();
    refreshMap();
  }
});

start();
