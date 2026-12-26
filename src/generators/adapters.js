/**
 * Generator-neutral import adapters.
 * These functions normalize documented/tested shapes; they do not claim to
 * understand every private schema of a third-party generator.
 */

function numberOr(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function boundsOf(points) {
  if (points.length === 0) return null;
  const bounds = {
    minX: Infinity, minY: Infinity, minZ: Infinity,
    maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity,
  };
  for (const point of points) {
    bounds.minX = Math.min(bounds.minX, point.x);
    bounds.minY = Math.min(bounds.minY, point.y);
    bounds.minZ = Math.min(bounds.minZ, point.z);
    bounds.maxX = Math.max(bounds.maxX, point.x);
    bounds.maxY = Math.max(bounds.maxY, point.y);
    bounds.maxZ = Math.max(bounds.maxZ, point.z);
  }
  return bounds;
}

function positionFromCoordinates(coordinates) {
  return {
    x: numberOr(coordinates[0]),
    y: numberOr(coordinates[2], 0),
    z: numberOr(coordinates[1]),
  };
}

function flattenCoordinates(coordinates, depth = 0) {
  if (!Array.isArray(coordinates)) return [];
  if (typeof coordinates[0] === 'number') return [positionFromCoordinates(coordinates)];
  return coordinates.flatMap((child) => flattenCoordinates(child, depth + 1));
}

function normalizeRing(ring) {
  if (!Array.isArray(ring)) return [];
  return ring
    .filter((position) => Array.isArray(position) && typeof position[0] === 'number')
    .map(positionFromCoordinates);
}

function geometryRings(geometry) {
  if (geometry.type === 'Polygon') {
    return { rings: (geometry.coordinates || []).map(normalizeRing) };
  }
  if (geometry.type === 'MultiPolygon') {
    return {
      polygons: (geometry.coordinates || []).map((polygon) => (polygon || []).map(normalizeRing)),
    };
  }
  return {};
}

function geoJSONFeatures(input) {
  if (input.type === 'FeatureCollection') return input.features || [];
  if (input.type === 'Feature') return [input];
  return Array.isArray(input) ? input : [];
}

export function normalizeGeoJSON(input) {
  if (!input || typeof input !== 'object') throw new TypeError('GeoJSON input must be an object');
  const features = geoJSONFeatures(input);
  const warnings = [];
  const normalized = features.map((feature, index) => {
    if (!feature || !feature.geometry) {
      warnings.push(`feature-${index}: missing geometry`);
      return null;
    }
    const points = flattenCoordinates(feature.geometry.coordinates);
    return {
      id: feature.id ?? feature.properties?.id ?? `feature-${index}`,
      type: feature.geometry.type,
      properties: feature.properties || {},
      points,
      ...geometryRings(feature.geometry),
      bounds: boundsOf(points),
    };
  }).filter(Boolean);
  return {
    kind: 'geojson',
    features: normalized,
    bounds: boundsOf(normalized.flatMap((feature) => feature.points)),
    warnings,
  };
}

function isAzgaarCellFeature(feature) {
  const properties = feature?.properties;
  const geometryType = feature?.geometry?.type || (feature?.type === 'Feature' ? null : feature?.type);
  if (geometryType !== 'Polygon' || !properties) return false;
  const hasHeight = properties.height !== null && properties.height !== ''
    && Number.isFinite(Number(properties.height));
  return hasHeight && (
    Object.prototype.hasOwnProperty.call(properties, 'biome')
    || Object.prototype.hasOwnProperty.call(properties, 'type')
  );
}

export function isAzgaarCellsGeoJSON(input) {
  if (!input || typeof input !== 'object') return false;
  return geoJSONFeatures(input).some(isAzgaarCellFeature);
}

/**
 * Normalize the cells/markers/routes GeoJSON exports documented by Azgaar.
 * FMG heights are friendly 0–100-style values, not metres; coordinates remain
 * geographic longitude/latitude until a explicit projection is chosen.
 */
export function normalizeAzgaarGeoJSON(input) {
  const generic = normalizeGeoJSON(input);
  const cells = generic.features.filter(isAzgaarCellFeature).map((feature) => {
    const properties = feature.properties;
    return {
      id: feature.id,
      height: Number(properties.height),
      heightUnit: 'fmg-friendly',
      biome: properties.biome ?? null,
      featureType: properties.type ?? null,
      population: numberOr(properties.population, 0),
      state: properties.state ?? null,
      province: properties.province ?? null,
      culture: properties.culture ?? null,
      religion: properties.religion ?? null,
      neighbors: Array.isArray(properties.neighbors) ? [...properties.neighbors] : [],
      rings: feature.rings || [],
      bounds: feature.bounds,
    };
  });
  const markers = generic.features.filter((feature) => feature.type === 'Point').map((feature) => ({
    id: feature.id,
    type: feature.properties.type ?? null,
    icon: feature.properties.icon ?? null,
    name: feature.properties.name ?? null,
    note: feature.properties.note ?? null,
    position: feature.points[0] || null,
  }));
  const lines = generic.features.filter((feature) => feature.type === 'LineString').map((feature) => ({
    id: feature.id,
    group: feature.properties.group ?? null,
    name: feature.properties.name ?? null,
    featureType: feature.properties.type ?? null,
    points: feature.points,
  }));
  return {
    kind: 'azgaar-geojson',
    source: 'Azgaar Fantasy Map Generator',
    coordinateSystem: 'geographic-lon-lat',
    heightUnit: 'fmg-friendly',
    cells,
    markers,
    lines,
    bounds: generic.bounds,
    warnings: generic.warnings.concat(cells.length === 0 ? ['no Azgaar cell polygons found'] : []),
  };
}

function azgaarJsonObjectPrefix(text, start) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const character = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') inString = true;
    else if (character === '{') depth += 1;
    else if (character === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }
  throw new Error('Invalid Azgaar map: settings JSON is incomplete');
}

function azgaarJsonRecord(records, index, label, fallback = null) {
  const text = records[index];
  if (text === undefined || text === '') return fallback;
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Invalid Azgaar map: ${label} is not valid JSON`);
  }
}

function azgaarNumberArray(text, label) {
  if (!text) return [];
  const values = text.split(',').map((value) => Number(value));
  if (values.some((value) => !Number.isFinite(value))) {
    throw new Error(`Invalid Azgaar map: ${label} contains a non-numeric value`);
  }
  return values;
}

function azgaarGridNumberArray(records, index, label, pointCount, warnings) {
  const text = records[index];
  if (!text) {
    warnings.push(`${label} is missing; skipped`);
    return [];
  }
  const values = azgaarNumberArray(text, label);
  if (values.length !== pointCount) {
    throw new Error(`Invalid Azgaar map: ${label} does not match grid point count`);
  }
  return values;
}

function azgaarPoint(point) {
  if (!Array.isArray(point) || point.length < 2) return null;
  const x = Number(point[0]);
  const y = Number(point[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const result = { x, y };
  if (point.length > 2 && Number.isFinite(Number(point[2]))) result.cell = Number(point[2]);
  return result;
}

function azgaarPoints(points, label) {
  if (!Array.isArray(points)) throw new Error(`Invalid Azgaar map: ${label} must be an array`);
  const normalized = points.map(azgaarPoint);
  if (normalized.some((point) => point === null)) {
    throw new Error(`Invalid Azgaar map: ${label} contains an invalid point`);
  }
  return normalized;
}

function azgaarArrayRecord(records, index, label, warnings) {
  const value = azgaarJsonRecord(records, index, label, []);
  if (!Array.isArray(value)) {
    warnings.push(`${label} is not an array; skipped`);
    return [];
  }
  return value;
}

function azgaarNullableNumber(value) {
  const number = Number(value);
  return value !== null && value !== '' && Number.isFinite(number) ? number : null;
}

function azgaarMapRecords(text) {
  // FMG stores the SVG as record 5. Its own line endings must not become
  // record separators, even when the rest of the file uses CRLF.
  const svg = text.match(/<svg\b[^>]*\bid\s*=\s*(["'])map\1[\s\S]*?<\/svg>/i);
  const content = svg?.[0].includes('\r\n')
    ? text.replace(svg[0], () => svg[0].replace(/\r\n/g, '\n'))
    : text;
  return content.includes('\r\n') ? content.split('\r\n') : content.split('\n');
}

/**
 * Read the plain-text FMG .map records needed for a heightfield/POI blueprint.
 * This intentionally does not reconstruct cell polygons from the Voronoi graph.
 */
export function normalizeAzgaarMap(text) {
  if (typeof text !== 'string') throw new TypeError('Azgaar map input must be text');
  const records = azgaarMapRecords(text);
  if (records.length < 10) throw new Error('Invalid Azgaar map: too few records');
  const params = records[0].split('|');
  if (params.length < 6 || !params[0]) throw new Error('Invalid Azgaar map: missing map header');

  const warnings = [];
  let settings = null;
  const settingsText = records[1] || '';
  const settingsStart = settingsText.indexOf('{');
  if (settingsStart >= 0) {
    try {
      settings = JSON.parse(azgaarJsonObjectPrefix(settingsText, settingsStart));
    } catch {
      throw new Error('Invalid Azgaar map: settings are not valid JSON');
    }
  } else {
    warnings.push('legacy settings record was not parsed');
  }

  const grid = azgaarJsonRecord(records, 6, 'grid');
  if (!grid || !Array.isArray(grid.points) || !Array.isArray(grid.boundary)) {
    throw new Error('Invalid Azgaar map: grid points/boundary are missing');
  }
  const heights = azgaarNumberArray(records[7], 'heights');
  const featureIds = azgaarNumberArray(records[9], 'feature IDs');
  if (heights.length !== grid.points.length || featureIds.length !== grid.points.length) {
    throw new Error('Invalid Azgaar map: heights/feature IDs do not match grid point count');
  }
  const prec = azgaarGridNumberArray(records, 8, 'precipitation', grid.points.length, warnings);
  const terrain = azgaarGridNumberArray(records, 10, 'terrain', grid.points.length, warnings);
  const temperature = azgaarGridNumberArray(records, 11, 'temperature', grid.points.length, warnings);

  const width = Number(settings?.graph?.width ?? params[4]);
  const height = Number(settings?.graph?.height ?? params[5]);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error('Invalid Azgaar map: invalid map dimensions');
  }
  const seed = String(settings?.seed ?? params[3] ?? '');
  if (!seed) throw new Error('Invalid Azgaar map: missing seed');

  const features = azgaarArrayRecord(records, 12, 'features', warnings)
    .filter((feature) => feature && typeof feature === 'object')
    .map((feature) => ({
      id: feature.i ?? null,
      type: feature.type ?? null,
      land: Boolean(feature.land),
      border: Boolean(feature.border),
      cells: azgaarNullableNumber(feature.cells),
      firstCell: azgaarNullableNumber(feature.firstCell),
    }));
  const burgs = azgaarArrayRecord(records, 15, 'burgs', warnings)
    .filter((burg) => burg && typeof burg === 'object' && !burg.removed)
    .map((burg) => ({ burg, position: azgaarPoint([burg.x, burg.y]) }))
    .filter(({ position }) => position !== null)
    .map(({ burg, position }) => ({
      id: burg.i ?? null,
      cell: azgaarNullableNumber(burg.cell),
      position,
      name: burg.name ?? null,
      featureType: burg.type ?? null,
      population: numberOr(burg.population, 0),
      capital: Boolean(burg.capital),
      port: Boolean(burg.port),
      feature: azgaarNullableNumber(burg.feature),
    }));
  const rivers = azgaarArrayRecord(records, 32, 'rivers', warnings)
    .filter((river) => river && typeof river === 'object')
    .map((river) => ({
      id: river.i ?? null,
      name: river.name ?? null,
      featureType: river.type ?? null,
      source: azgaarNullableNumber(river.source),
      mouth: azgaarNullableNumber(river.mouth),
      cells: Array.isArray(river.cells) ? [...river.cells] : [],
      points: Array.isArray(river.points) ? azgaarPoints(river.points, 'river points') : [],
    }));
  const markers = azgaarArrayRecord(records, 35, 'markers', warnings)
    .filter((marker) => marker && typeof marker === 'object')
    .map((marker) => ({ marker, position: azgaarPoint([marker.x, marker.y]) }))
    .filter(({ position }) => position !== null)
    .map(({ marker, position }) => ({
      id: marker.i ?? null,
      type: marker.type ?? null,
      icon: marker.icon ?? null,
      name: marker.name ?? null,
      cell: azgaarNullableNumber(marker.cell),
      position,
    }));
  const routes = azgaarArrayRecord(records, 37, 'routes', warnings)
    .filter((route) => route && typeof route === 'object' && Array.isArray(route.points))
    .map((route) => ({
      id: route.i ?? null,
      group: route.group ?? null,
      name: route.name ?? null,
      feature: azgaarNullableNumber(route.feature),
      points: azgaarPoints(route.points, 'route points'),
    }));
  const rawCellRoutes = azgaarJsonRecord(records, 36, 'cell routes', {});
  const cellRoutes = rawCellRoutes && typeof rawCellRoutes === 'object' && !Array.isArray(rawCellRoutes)
    ? rawCellRoutes
    : {};
  if (rawCellRoutes !== cellRoutes) warnings.push('cell routes is not an object; skipped');
  const zones = azgaarArrayRecord(records, 38, 'zones', warnings)
    .filter((zone) => zone && typeof zone === 'object')
    .map((zone) => ({
      ...zone,
      cells: Array.isArray(zone.cells) ? [...zone.cells] : [],
    }));

  return {
    kind: 'azgaar-map',
    source: 'Azgaar Fantasy Map Generator',
    sourceVersion: params[0],
    mapId: params[6] ?? null,
    seed,
    width,
    height,
    coordinateSystem: 'azgaar-map-plane',
    heightUnit: 'fmg-grid',
    settings,
    grid: {
      spacing: numberOr(grid.spacing, 0),
      cellsX: numberOr(grid.cellsX, 0),
      cellsY: numberOr(grid.cellsY, 0),
      boundary: azgaarPoints(grid.boundary, 'grid boundary'),
      points: azgaarPoints(grid.points, 'grid points'),
      features: Array.isArray(grid.features) ? grid.features : [],
      heights,
      featureIds,
      prec,
      t: terrain,
      temp: temperature,
    },
    features,
    burgs,
    rivers,
    markers,
    routes,
    cellRoutes,
    zones,
    warnings,
  };
}

export function normalizeCityJson(input) {
  if (!input || typeof input !== 'object') throw new TypeError('City JSON input must be an object');
  const source = input.city && typeof input.city === 'object' ? input.city : input;
  const rawBuildings = source.buildings || source.footprints || [];
  const rawRoads = source.roads || source.streets || [];
  const warnings = [];

  const buildings = rawBuildings.map((building, index) => {
    if (!building || typeof building !== 'object') {
      warnings.push(`building-${index}: invalid entry`);
      return null;
    }
    const position = building.position || building;
    const isArray = Array.isArray(position);
    const x = numberOr(isArray ? position[0] : position.x);
    const y = numberOr(isArray ? position[1] : position.y);
    const z = numberOr(isArray ? position[2] : position.z ?? position.y);
    const width = numberOr(building.width ?? building.w, 4);
    const depth = numberOr(building.depth ?? building.d, 4);
    const height = numberOr(building.height ?? building.h, 3.2);
    if (width <= 0 || depth <= 0 || height <= 0) {
      warnings.push(`building-${index}: non-positive dimensions`);
      return null;
    }
    const type = building.type || 'flat';
    const sizeClass = ['small', 'medium', 'large', 'landmark'].includes(building.sizeClass)
      ? building.sizeClass
      : 'medium';
    const floors = Math.max(1, Math.round(numberOr(building.floors, Math.max(1, height / 2.8))));
    return {
      id: building.id ?? `building-${index}`,
      position: { x, y, z },
      width,
      depth,
      height,
      rotation: numberOr(building.rotation ?? building.rot, 0),
      style: building.style || 'medieval',
      type,
      variant: typeof building.variant === 'string' ? building.variant : null,
      sizeClass,
      floors,
      roofStyle: building.roofStyle || (type === 'dome' ? 'dome' : 'flat'),
      roofHeight: numberOr(building.roofHeight, type === 'dome' ? Math.min(width, depth) * 0.3 + 0.35 : 0.45),
      domeRadius: numberOr(building.domeRadius, Math.min(width, depth) * 0.3),
      doorOffset: numberOr(building.doorOffset, 0),
      roofAccess: Boolean(building.roofAccess),
      frontageRoadId: building.frontageRoadId ?? null,
      frontagePlazaId: building.frontagePlazaId ?? null,
    };
  }).filter(Boolean);

  const roads = rawRoads.map((road, index) => ({
    id: road.id ?? `road-${index}`,
    from: road.from || { x: numberOr(road.x1), z: numberOr(road.z1) },
    to: road.to || { x: numberOr(road.x2), z: numberOr(road.z2) },
  }));

  return {
    kind: 'city',
    buildings,
    roads,
    districts: source.districts || [],
    walls: source.walls || [],
    warnings: warnings.concat(rawBuildings.length === 0 ? ['no building array found'] : []),
  };
}

export function normalizeDungeonJson(input) {
  if (!input || typeof input !== 'object') throw new TypeError('Dungeon JSON input must be an object');
  const rawCells = input.cells || input.grid || input.layout;
  const warnings = [];
  let cells = [];

  if (Array.isArray(rawCells)) {
    cells = rawCells.map((row) => {
      if (typeof row === 'string') {
        return Array.from(row, (cell) => (cell === '#' || cell === ' ' || cell === '0' ? 0 : 1));
      }
      if (Array.isArray(row)) return row.map((cell) => (Number(cell) ? 1 : 0));
      warnings.push('invalid row in dungeon grid');
      return [];
    });
  } else if (rawCells) {
    warnings.push('dungeon grid must be an array of rows');
  }

  const rooms = (input.rooms || []).map((room, index) => ({
    id: room.id ?? `room-${index}`,
    x: numberOr(room.x), z: numberOr(room.z ?? room.y),
    w: Math.max(1, Math.round(numberOr(room.w ?? room.width, 1))),
    h: Math.max(1, Math.round(numberOr(room.h ?? room.height, 1))),
    type: room.type || 'chamber',
  }));

  return {
    kind: 'dungeon',
    size: Math.max(cells.length, ...cells.map((row) => row.length), 0),
    cells,
    rooms,
    doors: input.doors || [],
    stairs: input.stairs || null,
    spawnPoints: input.spawnPoints || input.spawns || [],
    lootPoints: input.lootPoints || input.loot || [],
    warnings: warnings.concat(!rawCells ? ['no cells/grid/layout array found'] : []),
  };
}

/** Parser for the ASCII STL variant emitted by some city/Blender pipelines. */
export function parseAsciiStl(text) {
  if (typeof text !== 'string') throw new TypeError('STL input must be text');
  const vertices = [];
  const pattern = /vertex\s+([-+\d.eE]+)\s+([-+\d.eE]+)\s+([-+\d.eE]+)/g;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    vertices.push({
      x: numberOr(match[1], NaN),
      y: numberOr(match[2], NaN),
      z: numberOr(match[3], NaN),
    });
  }
  if (vertices.length === 0 || vertices.length % 3 !== 0 || vertices.some((point) => !Number.isFinite(point.x + point.y + point.z))) {
    throw new Error('Invalid or unsupported ASCII STL: expected complete triangles');
  }
  const triangles = [];
  for (let index = 0; index < vertices.length; index += 3) {
    triangles.push(vertices.slice(index, index + 3));
  }
  return { kind: 'ascii-stl', triangles, bounds: boundsOf(vertices) };
}

function stlBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  throw new TypeError('STL input must be text, an ArrayBuffer, or a byte array');
}

function hasBinaryStlLength(bytes) {
  if (bytes.byteLength < 84) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const triangleCount = view.getUint32(80, true);
  return 84 + triangleCount * 50 === bytes.byteLength;
}

/** Parse the little-endian binary STL variant used by many city exporters. */
export function parseBinaryStl(input) {
  const bytes = stlBytes(input);
  if (bytes.byteLength < 84) throw new Error('Invalid binary STL: header is incomplete');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const triangleCount = view.getUint32(80, true);
  const expectedLength = 84 + triangleCount * 50;
  if (triangleCount === 0 || expectedLength !== bytes.byteLength) {
    throw new Error(`Invalid binary STL: expected ${expectedLength} bytes for ${triangleCount} triangles`);
  }

  const vertices = [];
  for (let triangle = 0; triangle < triangleCount; triangle += 1) {
    const triangleOffset = 84 + triangle * 50;
    // Each record contains a 12-byte normal followed by three 12-byte vertices
    // and a two-byte attribute field. Only vertex coordinates are needed here.
    for (let vertex = 0; vertex < 3; vertex += 1) {
      const offset = triangleOffset + 12 + vertex * 12;
      const point = {
        x: view.getFloat32(offset, true),
        y: view.getFloat32(offset + 4, true),
        z: view.getFloat32(offset + 8, true),
      };
      if (!Number.isFinite(point.x + point.y + point.z)) {
        throw new Error(`Invalid binary STL: non-finite vertex in triangle ${triangle}`);
      }
      vertices.push(point);
    }
  }

  const triangles = [];
  for (let index = 0; index < vertices.length; index += 3) {
    triangles.push(vertices.slice(index, index + 3));
  }
  return { kind: 'binary-stl', triangles, bounds: boundsOf(vertices) };
}

/** Accept either ASCII or binary STL without relying on the file extension. */
export function parseStl(input) {
  if (typeof input === 'string') return parseAsciiStl(input);
  const bytes = stlBytes(input);
  if (hasBinaryStlLength(bytes)) return parseBinaryStl(bytes);
  return parseAsciiStl(new TextDecoder('utf-8').decode(bytes));
}

const PROBABLE_TRAIN_STL_ROLES = new Set([
  'domain', 'sea', 'coastline', 'river', 'roads', 'blocks', 'buildings',
]);

function probableTrainStlRole(name) {
  if (typeof name !== 'string') return null;
  const match = name.replace(/\\/g, '/').toLowerCase().match(/^model\/([a-z]+)\.stl$/);
  return match && PROBABLE_TRAIN_STL_ROLES.has(match[1]) ? match[1] : null;
}

export function isProbableTrainStlArchive(archive) {
  return archive?.kind === 'stl-archive'
    && Array.isArray(archive.files)
    && archive.files.some((file) => probableTrainStlRole(file.name) !== null);
}

/**
 * Label the inspected Probable Train model members without changing geometry.
 * This is metadata only: Boolean assembly, placement, and axis conversion are
 * deliberately left to a separate Blender production step.
 */
export function normalizeProbableTrainStlArchive(archive) {
  if (!isProbableTrainStlArchive(archive)) {
    throw new Error('Input is not a recognized Probable Train STL archive');
  }
  const warnings = [...(archive.warnings || [])];
  const roles = {};
  const files = archive.files.map((file) => {
    const role = probableTrainStlRole(file.name);
    if (!role) {
      warnings.push(`Unrecognized STL member: ${file.name}`);
      return { ...file, role: null };
    }
    if (roles[role]) warnings.push(`Duplicate Probable Train role: ${role}`);
    else roles[role] = file.name;
    return { ...file, role };
  });
  return {
    kind: 'probabletrain-stl-archive',
    source: 'ProbableTrain/MapGenerator',
    coordinateSystem: 'source-stl-coordinates',
    heightUnit: 'source-stl-units',
    files,
    roles,
    warnings,
    note: 'Role labels only; Boolean assembly, placement, and axis/scale conversion are not performed.',
  };
}
