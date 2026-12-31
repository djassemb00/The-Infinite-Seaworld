class_name Villager
extends Node3D
## A wandering villager for village clusters and capital plazas.
## Chunk-local wanderer: picks nearby targets, walks with a bob,
## height sampled from the parent chunk's built height grid (so it
## follows the flattened capital plaza too).

var _chunk: TerrainChunk
var _center := Vector3.ZERO
var _radius := 16.0
var _target := Vector3.ZERO
var _wait := 0.0
var _speed := 2.1
var _bob := 0.0
var _rng := RandomNumberGenerator.new()

static var _robe_mesh: CapsuleMesh = null
static var _head_mesh: SphereMesh = null
static var _robe_mats: Array[StandardMaterial3D] = []
static var _head_mat: StandardMaterial3D = null


static func _ensure_meshes() -> void:
    if _robe_mesh != null:
        return
    _robe_mesh = CapsuleMesh.new()
    _robe_mesh.radius = 0.32
    _robe_mesh.height = 1.45
    _robe_mesh.radial_segments = 10
    _head_mesh = SphereMesh.new()
    _head_mesh.radius = 0.24
    _head_mesh.height = 0.48
    _head_mesh.radial_segments = 10
    _head_mesh.rings = 6
    _head_mat = StandardMaterial3D.new()
    _head_mat.albedo_color = Color(0.88, 0.70, 0.55)
    _head_mat.roughness = 0.8
    for col in [Color(0.55, 0.38, 0.24), Color(0.35, 0.45, 0.32), Color(0.42, 0.30, 0.42), Color(0.30, 0.38, 0.48), Color(0.48, 0.42, 0.30)]:
        var m := StandardMaterial3D.new()
        m.albedo_color = col
        m.roughness = 0.9
        _robe_mats.append(m)


func setup(chunk: TerrainChunk, center: Vector3, radius: float, seed_value: int) -> void:
    _chunk = chunk
    _center = center
    _radius = radius
    _rng.seed = seed_value
    _ensure_meshes()
    var robe := MeshInstance3D.new()
    robe.mesh = _robe_mesh
    robe.material_override = _robe_mats[_rng.randi_range(0, _robe_mats.size() - 1)]
    robe.position.y = 0.78
    robe.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
    add_child(robe)
    var head := MeshInstance3D.new()
    head.mesh = _head_mesh
    head.material_override = _head_mat
    head.position.y = 1.68
    head.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
    add_child(head)
    position = center
    _snap_y()
    _pick_target()
    add_to_group("villagers")


func _pick_target() -> void:
    var a := _rng.randf_range(0.0, TAU)
    var r := _rng.randf_range(2.0, _radius)
    _target = Vector3(_center.x + cos(a) * r, 0.0, _center.z + sin(a) * r)


func _snap_y() -> void:
    if _chunk != null:
        position.y = _chunk.height_at_local(Vector2(position.x, position.z)) + 0.05


func _process(delta: float) -> void:
    if _wait > 0.0:
        _wait -= delta
        return
    var to := _target - position
    to.y = 0.0
    if to.length() < 0.7:
        _wait = _rng.randf_range(1.0, 3.5)
        _pick_target()
        return
    var dir := to.normalized()
    position += dir * _speed * delta
    rotation.y = lerp_angle(rotation.y, atan2(dir.x, dir.z), 1.0 - exp(-8.0 * delta))
    _bob += delta * 7.0
    _snap_y()
    position.y += absf(sin(_bob)) * 0.06
