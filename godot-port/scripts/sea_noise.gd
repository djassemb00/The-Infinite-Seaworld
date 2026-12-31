class_name SeaNoise
extends RefCounted
## Deterministic infinite-world height field for Infinite Seaworld.
##
## The same (x, z) always yields the same height, on every device and
## every run: chunk borders therefore match seamlessly, the ocean is
## endless, and islands are in exactly the same places for everyone.
##
## Height profile: a low-frequency "island mask" raises separated
## landmasses out of a -16 m sea floor; fractal hills shape each island;
## a small detail layer breaks up the surface.

const WORLD_SEED := 20260620

var _mask: FastNoiseLite
var _hills: FastNoiseLite
var _detail: FastNoiseLite
var _canyon: FastNoiseLite


func _init() -> void:
    _mask = FastNoiseLite.new()
    _mask.seed = WORLD_SEED
    _mask.noise_type = FastNoiseLite.TYPE_SIMPLEX_SMOOTH
    _mask.frequency = 0.00045
    _mask.fractal_octaves = 2

    _hills = FastNoiseLite.new()
    _hills.seed = WORLD_SEED + 101
    _hills.noise_type = FastNoiseLite.TYPE_SIMPLEX_SMOOTH
    _hills.frequency = 0.0055
    _hills.fractal_octaves = 4
    _hills.fractal_gain = 0.55

    _detail = FastNoiseLite.new()
    _detail.seed = WORLD_SEED + 202
    _detail.noise_type = FastNoiseLite.TYPE_SIMPLEX_SMOOTH
    _detail.frequency = 0.035
    _detail.fractal_octaves = 1

    _canyon = FastNoiseLite.new()
    _canyon.seed = WORLD_SEED + 303
    _canyon.noise_type = FastNoiseLite.TYPE_SIMPLEX_SMOOTH
    _canyon.frequency = 0.0016
    _canyon.fractal_octaves = 2


func height_at(x: float, z: float) -> float:
    var m: float = _mask.get_noise_2d(x, z)
    var mask: float = smoothstep(-0.25, 0.45, m)
    var hills: float = _hills.get_noise_2d(x, z) * 0.5 + 0.5
    var detail: float = _detail.get_noise_2d(x, z)
    var land: float = 34.0 + hills * 58.0
    var canyon: float = _canyon.get_noise_2d(x, z)
    var channel: float = pow(maxf(canyon, 0.0), 1.5) * 36.0 * (1.0 - mask)
    return -16.0 + mask * land + detail * 2.0 * mask - channel


func slope_at(x: float, z: float) -> float:
    var e := 2.0
    var dx: float = height_at(x + e, z) - height_at(x - e, z)
    var dz: float = height_at(x, z + e) - height_at(x, z - e)
    return Vector2(dx, dz).length() / (2.0 * e)
