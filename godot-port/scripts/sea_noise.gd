class_name SeaNoise
extends RefCounted
## Deterministic infinite-world height field for Infinite Seaworld.
##
## Faithful GDScript port of the web preview's terrain simulation
## (src/world/terrain.js + noise.js + random.js, seed "SEA-2026"):
## the same 32-bit integer hash, value noise and fbm drive the
## authored spawn island, the broad signed relief field, the
## underwater trench/canyon system and the soft vertical expansion
## toward the ±100 km world limits. Both versions therefore generate
## the identical planet — same coastlines, depths and peaks.

const WORLD_SEED := "SEA-2026"

const RAW_NOISE_FLOOR := -29.0
const RAW_DEEP_OCEAN := -17.0
const RAW_MOUNTAIN_BASE := 15.0
const RAW_DEEP_REFERENCE := -32.0
const RAW_PEAK_REFERENCE := 29.0
const VERTICAL_SOFTENING := 0.97
const VERTICAL_CURVE := 0.55
const MAX_DEPTH_METERS := 100000.0
const MAX_ELEVATION_METERS := 200000.0
const BROAD_NOISE_SCALE := 7000.0
const BROAD_HEIGHT_AMPLITUDE := 45.0
const BROAD_DETAIL_SCALE := 240.0
const BROAD_RIDGE_SCALE := 528.0
const BROAD_DETAIL_AMPLITUDE := 14.0
const BROAD_RIDGE_AMPLITUDE := 8.4
const BROAD_DETAIL_INNER := 10.0
const BROAD_DETAIL_OUTER := 15.0
const SPAWN_RAW_INNER_RADIUS := 500.0
const SPAWN_RAW_OUTER_RADIUS := 2000.0
const SPAWN_VERTICAL_INNER_RADIUS := 2000.0
const SPAWN_VERTICAL_OUTER_RADIUS := 20000.0

var _seed: int = 1


static func _imul32(a: int, b: int) -> int:
    return (a * b) & 0xFFFFFFFF


static func hash2(x: int, y: int, seed: int) -> int:
    var v: int = (seed & 0xFFFFFFFF) ^ _imul32(x, 374761393) ^ _imul32(y, 668265263)
    v = _imul32(v ^ (v >> 13), 1274126177)
    return (v ^ (v >> 16)) & 0xFFFFFFFF


static func hash32_strings(parts: Array) -> int:
    var hash: int = 2166136261
    for part in parts:
        var text := str(part)
        for i in text.length():
            var code: int = text.unicode_at(i)
            hash ^= code & 0xFF
            hash = _imul32(hash, 16777619)
            hash ^= (code >> 8) & 0xFF
            hash = _imul32(hash, 16777619)
        hash ^= 0x9E
        hash = _imul32(hash, 16777619)
    hash ^= hash >> 16
    hash = _imul32(hash, 2246822507)
    hash ^= hash >> 13
    hash = _imul32(hash, 3266489909)
    return (hash ^ (hash >> 16)) & 0xFFFFFFFF


static func noise_seed_for(world_seed: String) -> int:
    var s: int = hash32_strings([world_seed, "seaworld-noise-v1"])
    return s if s != 0 else 1


static func _sr_range(e0: float, e1: float, x: float) -> float:
    var t := clampf((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


static func value_noise_2d(x: float, y: float, seed: int) -> float:
    var fx: float = floor(x)
    var fy: float = floor(y)
    var ix := int(fx)
    var iy := int(fy)
    var tx: float = fx - float(ix)
    var ty: float = fy - float(iy)
    tx = tx * tx * (3.0 - 2.0 * tx)
    ty = ty * ty * (3.0 - 2.0 * ty)
    var a := float(hash2(ix, iy, seed)) / 4294967295.0
    var b := float(hash2(ix + 1, iy, seed)) / 4294967295.0
    var c := float(hash2(ix, iy + 1, seed)) / 4294967295.0
    var d := float(hash2(ix + 1, iy + 1, seed)) / 4294967295.0
    return lerpf(lerpf(a, b, tx), lerpf(c, d, tx), ty)


static func fbm_2d(x: float, y: float, seed: int, octaves: int) -> float:
    var amplitude := 0.5
    var frequency := 1.0
    var sum := 0.0
    var normalization := 0.0
    for o in octaves:
        sum += value_noise_2d(x * frequency, y * frequency, seed + o * 1013) * amplitude
        normalization += amplitude
        amplitude *= 0.5
        frequency *= 2.03
    return sum / normalization


func _init() -> void:
    _seed = noise_seed_for(WORLD_SEED)


static func _soft_vertical_fraction(value: float) -> float:
    var t := maxf(value, 0.0)
    if t <= 1.0:
        var squared := t * t
        return VERTICAL_SOFTENING * squared / (VERTICAL_CURVE + (1.0 - VERTICAL_CURVE) * squared)
    var continuation_slope: float = 2.0 * VERTICAL_SOFTENING * VERTICAL_CURVE / (1.0 - VERTICAL_SOFTENING)
    return 1.0 - (1.0 - VERTICAL_SOFTENING) / (1.0 + continuation_slope * (t - 1.0))


static func _map_height_to_world(base_height: float) -> float:
    if base_height < RAW_DEEP_OCEAN:
        var t: float = (RAW_DEEP_OCEAN - base_height) / (RAW_DEEP_OCEAN - RAW_DEEP_REFERENCE)
        var depth: float = MAX_DEPTH_METERS - absf(RAW_DEEP_OCEAN)
        return RAW_DEEP_OCEAN - depth * _soft_vertical_fraction(t)
    if base_height > RAW_MOUNTAIN_BASE:
        var t: float = (base_height - RAW_MOUNTAIN_BASE) / (RAW_PEAK_REFERENCE - RAW_MOUNTAIN_BASE)
        return RAW_MOUNTAIN_BASE + (MAX_ELEVATION_METERS - RAW_MOUNTAIN_BASE) * _soft_vertical_fraction(t)
    return base_height


func _sample_raw(x: float, z: float) -> float:
    var continental: float = fbm_2d(x / 620.0, z / 620.0, _seed, 4)
    var island_mask: float = _sr_range(0.49, 0.68, continental)
    var detail: float = fbm_2d(x / 82.0, z / 82.0, _seed + 771, 3)
    var ridge: float = fbm_2d(x / 185.0, z / 185.0, _seed + 1919, 2)
    var spawn_distance := sqrt(x * x + z * z)
    var spawn_island: float = maxf(0.0, 1.0 - spawn_distance / 225.0)
    var spawn_lift: float = spawn_island * spawn_island * (3.0 - 2.0 * spawn_island) * 42.0 * (1.0 - island_mask)
    var base_height: float = -29.0 + island_mask * 55.0 + (detail - 0.5) * 13.0 * island_mask + (ridge - 0.5) * 8.0 * island_mask + spawn_lift
    var deep_detail: float = ((detail - 0.5) * 8.0 + (ridge - 0.5) * 5.0) * (1.0 - _sr_range(RAW_NOISE_FLOOR, RAW_DEEP_OCEAN, base_height))
    return base_height + deep_detail


func _sample_broad(x: float, z: float) -> float:
    var field := 0.0
    var weights := [0.7, 0.2, 0.1]
    for octave in 3:
        var frequency: float = pow(2.03, float(octave))
        var scale: float = BROAD_NOISE_SCALE / frequency
        field += value_noise_2d(x / scale, z / scale, _seed + octave * 1013) * weights[octave]
    var base: float = (field * 2.0 - 1.0) * BROAD_HEIGHT_AMPLITUDE
    var detail: float = fbm_2d(x / BROAD_DETAIL_SCALE, z / BROAD_DETAIL_SCALE, _seed + 771, 3)
    var ridge: float = fbm_2d(x / BROAD_RIDGE_SCALE, z / BROAD_RIDGE_SCALE, _seed + 1919, 2)
    var ordinary_mask: float = 1.0 - _sr_range(BROAD_DETAIL_INNER, BROAD_DETAIL_OUTER, absf(base))
    return base + ((detail - 0.5) * BROAD_DETAIL_AMPLITUDE + (ridge - 0.5) * BROAD_RIDGE_AMPLITUDE) * ordinary_mask


func _trench_mask(x: float, z: float) -> float:
    var warp: float = value_noise_2d(x / 3900.0, z / 3900.0, _seed + 6101) - 0.5
    var ridge: float = value_noise_2d((x + warp * 1300.0) / 1700.0, (z - warp * 900.0) / 1700.0, _seed + 6203)
    var region: float = value_noise_2d(x / 5200.0, z / 5200.0, _seed + 6301)
    var line: float = 1.0 - _sr_range(0.012, 0.055, absf(ridge - 0.5))
    return line * _sr_range(0.36, 0.64, region)


func _underwater_relief(x: float, z: float, raw_height: float, vertical_weight: float) -> float:
    if raw_height >= -3.0:
        return 0.0
    var distance := sqrt(x * x + z * z)
    var sea_mask: float = _sr_range(3.0, 12.0, -raw_height)
    var spawn_mask: float = _sr_range(180.0, 620.0, distance)
    if sea_mask <= 0.0 or spawn_mask <= 0.0:
        return 0.0
    var trench: float = _trench_mask(x, z)
    var detail: float = value_noise_2d(x / 105.0, z / 105.0, _seed + 6407) - 0.5
    var canyon_depth: float = 65.0 + vertical_weight * 25.0
    var rocky_detail: float = detail * (5.0 + vertical_weight * 5.0)
    return sea_mask * spawn_mask * (rocky_detail - trench * canyon_depth)


func height_at(x: float, z: float) -> float:
    var distance := sqrt(x * x + z * z)
    var raw_height: float
    if distance <= SPAWN_RAW_INNER_RADIUS:
        raw_height = _sample_raw(x, z)
    elif distance < SPAWN_RAW_OUTER_RADIUS:
        var ordinary_weight: float = 1.0 - _sr_range(SPAWN_RAW_INNER_RADIUS, SPAWN_RAW_OUTER_RADIUS, distance)
        raw_height = lerpf(_sample_broad(x, z), _sample_raw(x, z), ordinary_weight)
    else:
        raw_height = _sample_broad(x, z)
    var vertical_weight: float = _sr_range(SPAWN_VERTICAL_INNER_RADIUS, SPAWN_VERTICAL_OUTER_RADIUS, distance)
    raw_height += _underwater_relief(x, z, raw_height, vertical_weight)
    if vertical_weight <= 0.0:
        return raw_height
    return lerpf(raw_height, _map_height_to_world(raw_height), vertical_weight)


func moisture_at(x: float, z: float) -> float:
    return fbm_2d(x / 240.0, z / 240.0, _seed + 4201, 2)


func variation_at(x: float, z: float) -> float:
    return fbm_2d(x / 28.0, z / 28.0, _seed + 9001, 3)


func slope_at(x: float, z: float) -> float:
    var e := 2.0
    var dx: float = height_at(x + e, z) - height_at(x - e, z)
    var dz: float = height_at(x, z + e) - height_at(x, z - e)
    return Vector2(dx, dz).length() / (2.0 * e)
