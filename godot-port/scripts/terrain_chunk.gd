class_name TerrainChunk
extends Node3D
## One 128 m terrain tile of the endless world.
##
## Builds its mesh from the shared SeaNoise (so neighbouring tiles match
## seamlessly), a trimesh collision from the same heights, vertex
## colours by height/slope, scattered houses on gentle land, trees,
## and — on capital tiles — a flattened plaza ringed with houses
## around the civ's 2400 m / 1000-floor capital landmark (the same
## GLB as the web game, at true scale).

const SIZE := 128.0
const RES := 48  # segments per side (49x49 vertices)

const HOUSE_PATHS: Array[String] = [
    "res://assets/buildings/shell-sacred-hall.glb",
    "res://assets/buildings/shell-sacred-lighthouse.glb",
    "res://assets/buildings/shell-demon-hall.glb",
    "res://assets/buildings/shell-demon-tower.glb",
    "res://assets/buildings/shell-magic-hall.glb",
    "res://assets/buildings/shell-magic-manor.glb",
    "res://assets/buildings/shell-xianxia-hall.glb",
    "res://assets/buildings/shell-xianxia-tower.glb",
    "res://assets/buildings/shell-tech-lighthouse.glb",
]
const CIV_LANDMARK_PATHS: Array[String] = [
    "res://assets/buildings/shell-sacred-capital-landmark.glb",
    "res://assets/buildings/shell-demon-capital-landmark.glb",
    "res://assets/buildings/shell-magic-capital-landmark.glb",
    "res://assets/buildings/shell-xianxia-capital-landmark.glb",
    "res://assets/buildings/shell-tech-capital-landmark.glb",
]
# Capital cities: one per CAPITAL_CELL x CAPITAL_CELL block of tiles,
# chosen deterministically, plus a forced capital next to spawn.
const CAPITAL_CELL := 8
const PLAZA_HEIGHT := 3.0
const PLAZA_FLAT_R := 42.0
const PLAZA_BLEND_R := 60.0
const LANDMARK_HEIGHT := 2400.0
const FLOOR_H := 3.0
# Door faces per HOUSE_PATHS entry, measured by raycasting the
# GLBs at door height: bit 1 = door on local +Z (front), bit 2 =
# door on local -Z (back). All doors are centred on their wall.
const HOUSE_DOOR_MASK: Array[int] = [3, 1, 3, 3, 3, 3, 3, 3, 1]

static var _house_scenes: Array[PackedScene] = []
static var _landmark_scenes: Array[PackedScene] = []
static var _trunk_mesh: CylinderMesh = null
static var _canopy_mesh: CylinderMesh = null
static var _terrain_mat: StandardMaterial3D = null
static var _plaza_mat: StandardMaterial3D = null
static var _house_aabbs: Array[AABB] = []
static var _wood_mat: StandardMaterial3D = null
static var _furniture_meshes: Array[Mesh] = []
static var _furniture_sizes: Array[Vector3] = []
static var _grass_mat: StandardMaterial3D = null
static var _rock_mat: StandardMaterial3D = null
static var _stone_mat: StandardMaterial3D = null
static var _crystal_mat: StandardMaterial3D = null
static var _treasure_mat: StandardMaterial3D = null
static var _palette: Dictionary = {}
static var snow_line := 1.0e9
static var snow_amount := 0.0
static var _assets_ready := false

var chunk_coord: Vector2i
var _civ := -1
var _hgrid: PackedFloat32Array
var _hcell := 1.0


static func _hash2(a: int, b: int) -> int:
    var h: int = (a * 374761393 + b * 668265263) ^ 1442695041
    h = (h ^ (h >> 13)) * 1274126177
    return absi(h ^ (h >> 16))


## Civ index (0..4) when this tile hosts a capital city, else -1.
## One capital per CAPITAL_CELL-sized block at a hashed tile; the
## tile next to spawn is always the magic capital so the giant
## 1000-floor landmark is part of the first view.
static func capital_civ(coord: Vector2i) -> int:
    if coord == Vector2i(1, 0):
        return 2
    var cell := Vector2i(
        int(floor(float(coord.x) / float(CAPITAL_CELL))),
        int(floor(float(coord.y) / float(CAPITAL_CELL))))
    var ch := _hash2(cell.x * 7919 + 13, cell.y * 104729 + 7)
    var want := Vector2i(ch % CAPITAL_CELL, (ch / CAPITAL_CELL) % CAPITAL_CELL)
    var local := coord - cell * CAPITAL_CELL
    if local != want:
        return -1
    return _hash2(coord.x * 31 + 5, coord.y * 57 + 11) % 5


static func preload_assets() -> void:
    if _assets_ready:
        return
    _assets_ready = true
    for p in HOUSE_PATHS:
        var sc := load(p) as PackedScene
        if sc != null:
            _house_scenes.append(sc)
            _house_aabbs.append(_measure_house(sc))
    for p in CIV_LANDMARK_PATHS:
        var lsc := load(p) as PackedScene
        _landmark_scenes.append(lsc)
        if lsc != null:
            _make_landmark_fogproof(lsc)

    _terrain_mat = StandardMaterial3D.new()
    _terrain_mat.vertex_color_use_as_albedo = true
    _terrain_mat.roughness = 1.0
    # Double-sided + explicitly opaque: the ground must never
    # vanish on any GPU/driver due to winding or alpha handling.
    _terrain_mat.cull_mode = BaseMaterial3D.CULL_DISABLED
    _terrain_mat.transparency = BaseMaterial3D.TRANSPARENCY_DISABLED
    _palette = {
        "abyss": _hsl(0.58, 0.55, 0.10),
        "oceanDeep": _hsl(0.56, 0.55, 0.16),
        "oceanShallow": _hsl(0.50, 0.45, 0.34),
        "reef": _hsl(0.47, 0.52, 0.29),
        "kelp": _hsl(0.36, 0.46, 0.20),
        "underwaterRock": _hsl(0.56, 0.24, 0.20),
        "deep": _hsl(0.58, 0.52, 0.12),
        "sand": _hsl(0.12, 0.48, 0.62),
        "wetSand": _hsl(0.10, 0.45, 0.32),
        "grass": _hsl(0.27, 0.43, 0.34),
        "forest": _hsl(0.30, 0.45, 0.25),
        "dryland": _hsl(0.12, 0.45, 0.48),
        "rock": _hsl(0.09, 0.16, 0.34),
        "snow": _hsl(0.58, 0.12, 0.88),
    }

    _plaza_mat = StandardMaterial3D.new()
    _plaza_mat.albedo_color = Color(0.62, 0.58, 0.52)
    _plaza_mat.roughness = 0.95

    _wood_mat = StandardMaterial3D.new()
    _wood_mat.albedo_color = Color(0.42, 0.30, 0.18)
    _wood_mat.roughness = 0.9
    _add_furniture(Vector3(1.8, 0.75, 1.0), Color(0.45, 0.32, 0.20))
    _add_furniture(Vector3(2.1, 0.55, 1.3), Color(0.35, 0.42, 0.55))
    _add_furniture(Vector3(1.7, 1.9, 0.45), Color(0.40, 0.28, 0.17))
    _add_furniture(Vector3(1.1, 0.62, 0.65), Color(0.30, 0.20, 0.12))

    _grass_mat = StandardMaterial3D.new()
    _grass_mat.albedo_color = Color(0.35, 0.55, 0.25)
    _grass_mat.roughness = 1.0
    _rock_mat = StandardMaterial3D.new()
    _rock_mat.albedo_color = Color(0.45, 0.40, 0.35)
    _rock_mat.roughness = 1.0
    _stone_mat = StandardMaterial3D.new()
    _stone_mat.albedo_color = Color(0.55, 0.53, 0.48)
    _stone_mat.roughness = 0.95
    _crystal_mat = StandardMaterial3D.new()
    _crystal_mat.albedo_color = Color(0.3, 0.9, 0.95)
    _crystal_mat.emission_enabled = true
    _crystal_mat.emission = Color(0.25, 0.85, 0.9)
    _crystal_mat.emission_energy_multiplier = 2.0
    _treasure_mat = StandardMaterial3D.new()
    _treasure_mat.albedo_color = Color(0.55, 0.38, 0.12)
    _treasure_mat.metallic = 0.45
    _treasure_mat.roughness = 0.45
    _treasure_mat.emission_enabled = true
    _treasure_mat.emission = Color(0.30, 0.20, 0.05)
    _treasure_mat.emission_energy_multiplier = 0.7

    _trunk_mesh = CylinderMesh.new()
    _trunk_mesh.top_radius = 0.16
    _trunk_mesh.bottom_radius = 0.26
    _trunk_mesh.height = 2.4
    _trunk_mesh.radial_segments = 6
    var trunk_mat := StandardMaterial3D.new()
    trunk_mat.albedo_color = Color(0.36, 0.25, 0.16)
    _trunk_mesh.material = trunk_mat

    _canopy_mesh = CylinderMesh.new()
    _canopy_mesh.top_radius = 0.12
    _canopy_mesh.bottom_radius = 1.7
    _canopy_mesh.height = 3.4
    _canopy_mesh.radial_segments = 8
    var leaf_mat := StandardMaterial3D.new()
    leaf_mat.albedo_color = Color(0.22, 0.50, 0.20)
    _canopy_mesh.material = leaf_mat


static func _make_landmark_fogproof(scene: PackedScene) -> void:
    # The 2400 m capital towers must pierce the fog (in the web game
    # they dominate the skyline from far away); disabling fog on
    # their materials keeps them readable across the world.
    var tmp := scene.instantiate()
    for mi in tmp.find_children("*", "MeshInstance3D", true, false):
        var mesh_node := mi as MeshInstance3D
        if mesh_node.mesh == null:
            continue
        for si in mesh_node.mesh.get_surface_count():
            var m := mesh_node.mesh.surface_get_material(si) as BaseMaterial3D
            if m != null:
                m.disable_fog = true
    tmp.free()


func build(coord: Vector2i, noise: SeaNoise, height_override: Callable = Callable(), near_player: bool = true) -> void:
    chunk_coord = coord
    position = Vector3(coord.x * SIZE, 0.0, coord.y * SIZE)
    var origin := Vector2(coord.x * SIZE, coord.y * SIZE)
    var plaza_centre := origin + Vector2(SIZE * 0.5, SIZE * 0.5)
    _civ = capital_civ(coord) if not height_override.is_valid() else -1
    var n := RES + 1
    var cell := SIZE / float(RES)
    var heights := PackedFloat32Array()
    heights.resize(n * n)
    for zi in n:
        for xi in n:
            var wx: float = origin.x + float(xi) * cell
            var wz: float = origin.y + float(zi) * cell
            var h: float = float(height_override.call(wx, wz)) if height_override.is_valid() else noise.height_at(wx, wz)
            if _civ >= 0:
                # Flatten the capital plaza (and blend back to the
                # natural terrain before the tile edge, so
                # neighbouring tiles still match seamlessly).
                var d := Vector2(wx - plaza_centre.x, wz - plaza_centre.y).length()
                if d < PLAZA_BLEND_R:
                    var t := clampf((PLAZA_BLEND_R - d) / (PLAZA_BLEND_R - PLAZA_FLAT_R), 0.0, 1.0)
                    t = t * t * (3.0 - 2.0 * t)
                    h = lerpf(h, PLAZA_HEIGHT, t)
            heights[zi * n + xi] = h
    _hgrid = heights
    _hcell = cell
    _build_mesh(heights, n, cell, noise, origin)
    _build_collision(heights, n, cell)
    if not height_override.is_valid():
        _scatter(noise, origin, near_player)


func _build_mesh(heights: PackedFloat32Array, n: int, cell: float, noise: SeaNoise = null, origin: Vector2 = Vector2.ZERO) -> void:
    var verts := PackedVector3Array()
    var normals := PackedVector3Array()
    var colors := PackedColorArray()
    var indices := PackedInt32Array()
    verts.resize(n * n)
    normals.resize(n * n)
    colors.resize(n * n)
    for zi in n:
        for xi in n:
            var idx := zi * n + xi
            var h: float = heights[idx]
            var hl: float = heights[zi * n + maxi(xi - 1, 0)]
            var hr: float = heights[zi * n + mini(xi + 1, n - 1)]
            var hd: float = heights[maxi(zi - 1, 0) * n + xi]
            var hu: float = heights[mini(zi + 1, n - 1) * n + xi]
            var dhdx: float = (hr - hl) / (2.0 * cell)
            var dhdz: float = (hu - hd) / (2.0 * cell)
            verts[idx] = Vector3(float(xi) * cell, h, float(zi) * cell)
            normals[idx] = Vector3(-dhdx, 1.0, -dhdz).normalized()
            var curv: float = (hl + hr + hd + hu - 4.0 * h) / (cell * cell)
            var moist := 0.5
            var cvar := 0.5
            if noise != null:
                var wx2: float = origin.x + float(xi) * cell
                var wz2: float = origin.y + float(zi) * cell
                moist = noise.moisture_at(wx2, wz2)
                cvar = noise.variation_at(wx2, wz2)
            var cm := clampf(moist + (cvar - 0.5) * 0.24, 0.0, 1.0)
            colors[idx] = _color_for_height(h, cm, maxf(absf(dhdx), absf(dhdz)), curv)
    for zi in RES:
        for xi in RES:
            var a := zi * n + xi
            var b := a + 1
            var c := a + n
            var d := c + 1
            indices.append_array(PackedInt32Array([a, b, c, b, d, c]))
    var arr := []
    arr.resize(Mesh.ARRAY_MAX)
    arr[Mesh.ARRAY_VERTEX] = verts
    arr[Mesh.ARRAY_NORMAL] = normals
    arr[Mesh.ARRAY_COLOR] = colors
    arr[Mesh.ARRAY_INDEX] = indices
    var mesh := ArrayMesh.new()
    mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arr)
    mesh.surface_set_material(0, _terrain_mat)
    var mi := MeshInstance3D.new()
    mi.mesh = mesh
    mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
    add_child(mi)


func _build_collision(heights: PackedFloat32Array, n: int, cell: float) -> void:
    # Triangle-mesh collision built from the same grid as the visual
    # mesh. (A scaled HeightMapShape3D silently lost coverage beyond
    # ~2/3 of the tile in GodotPhysics raycasts — verified by the CI
    # smoke test — so the exact trimesh is used instead.)
    #
    # Godot front faces wind clockwise seen from above; the order
    # [a,b,c]/[b,d,c] is used for BOTH the render mesh and this
    # collision mesh. (The render mesh previously used the reverse
    # [a,c,b] order, which made the terrain invisible from above on
    # device: faces were back-facing and culled. The terrain
    # material now also disables culling as a safeguard.)
    # backface_collision keeps raycasts robust from any side --
    # verified by the CI smoke test's synthetic-ramp raycasts.
    var verts := PackedVector3Array()
    verts.resize(RES * RES * 6)
    var vi := 0
    for zi in RES:
        for xi in RES:
            var x0: float = float(xi) * cell
            var x1: float = x0 + cell
            var z0: float = float(zi) * cell
            var z1: float = z0 + cell
            var a := Vector3(x0, heights[zi * n + xi], z0)
            var b := Vector3(x1, heights[zi * n + xi + 1], z0)
            var c := Vector3(x0, heights[(zi + 1) * n + xi], z1)
            var d := Vector3(x1, heights[(zi + 1) * n + xi + 1], z1)
            verts[vi] = a
            vi += 1
            verts[vi] = b
            vi += 1
            verts[vi] = c
            vi += 1
            verts[vi] = b
            vi += 1
            verts[vi] = d
            vi += 1
            verts[vi] = c
            vi += 1
    var shape := ConcavePolygonShape3D.new()
    shape.set_faces(verts)
    if "backface_collision" in shape:
        shape.set("backface_collision", true)
    var cs := CollisionShape3D.new()
    cs.shape = shape
    var body := StaticBody3D.new()
    body.add_child(cs)
    add_child(body)


static func _measure_house(scene: PackedScene) -> AABB:
    # Local AABB of the shell (for collision boxes); also makes the
    # shell materials double-sided so interiors are visible inside.
    var tmp := scene.instantiate() as Node3D
    var box := AABB()
    var have := false
    var stack: Array = [[tmp, Transform3D.IDENTITY]]
    while not stack.is_empty():
        var item: Array = stack.pop_back()
        var node := item[0] as Node
        var parent_xf: Transform3D = item[1]
        var xf: Transform3D = parent_xf * ((node as Node3D).transform if node is Node3D else Transform3D.IDENTITY)
        if node is MeshInstance3D:
            var m3 := node as MeshInstance3D
            if m3.mesh != null:
                var la: AABB = xf * m3.get_aabb()
                box = la if not have else box.merge(la)
                have = true
                for si in m3.mesh.get_surface_count():
                    var mat := m3.mesh.surface_get_material(si) as BaseMaterial3D
                    if mat != null:
                        mat.cull_mode = BaseMaterial3D.CULL_DISABLED
        for c in node.get_children():
            stack.append([c, xf])
    tmp.free()
    return box


static func _add_furniture(size: Vector3, col: Color) -> void:
    var bm := BoxMesh.new()
    bm.size = size
    var m := StandardMaterial3D.new()
    m.albedo_color = col
    m.roughness = 0.9
    bm.material = m
    _furniture_meshes.append(bm)
    _furniture_sizes.append(size)


func _add_box(body: StaticBody3D, size: Vector3, pos: Vector3) -> void:
    var cs := CollisionShape3D.new()
    var bs := BoxShape3D.new()
    bs.size = size
    cs.shape = bs
    cs.position = pos
    body.add_child(cs)


func _door_wall(body: StaticBody3D, w0: float, w1: float, gap_c: float, wall_z: float, y0: float, hh: float, gap_h: float, th: float) -> void:
    # A wall run along X at fixed z, with a centred door gap.
    var g0 := gap_c - 0.8
    var g1 := gap_c + 0.8
    if g0 - w0 > 0.15:
        _add_box(body, Vector3(g0 - w0, hh, th), Vector3((w0 + g0) * 0.5, y0 + hh * 0.5, wall_z))
    if w1 - g1 > 0.15:
        _add_box(body, Vector3(w1 - g1, hh, th), Vector3((g1 + w1) * 0.5, y0 + hh * 0.5, wall_z))
    if hh - gap_h > 0.15:
        _add_box(body, Vector3(g1 - g0, hh - gap_h, th), Vector3(gap_c, y0 + gap_h + (hh - gap_h) * 0.5, wall_z))


func _build_house_collision(body: StaticBody3D, a: AABB, door_mask: int) -> void:
    var x0 := a.position.x + 0.12
    var x1 := a.position.x + a.size.x - 0.12
    var z0 := a.position.z + 0.12
    var z1 := a.position.z + a.size.z - 0.12
    var y0 := a.position.y
    var hh := a.size.y
    var cx := (x0 + x1) * 0.5
    var cz := (z0 + z1) * 0.5
    var midy := y0 + hh * 0.5
    var th := 0.45
    var door_h := minf(2.6, hh * 0.5)
    _add_box(body, Vector3(th, hh, z1 - z0), Vector3(x0 + th * 0.5, midy, cz))
    _add_box(body, Vector3(th, hh, z1 - z0), Vector3(x1 - th * 0.5, midy, cz))
    if (door_mask & 1) != 0:
        _door_wall(body, x0, x1, cx, z1 - th * 0.5, y0, hh, door_h, th)
    else:
        _add_box(body, Vector3(x1 - x0, hh, th), Vector3(cx, midy, z1 - th * 0.5))
    if (door_mask & 2) != 0:
        _door_wall(body, x0, x1, cx, z0 + th * 0.5, y0, hh, door_h, th)
    else:
        _add_box(body, Vector3(x1 - x0, hh, th), Vector3(cx, midy, z0 + th * 0.5))


func _add_floor_slab(inst: Node3D, body: StaticBody3D, centre: Vector3, size: Vector3) -> void:
    var mi := MeshInstance3D.new()
    var bm := BoxMesh.new()
    bm.size = size
    bm.material = _wood_mat
    mi.mesh = bm
    mi.position = centre
    mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
    inst.add_child(mi)
    _add_box(body, size, centre)


func _place_treasure(parent: Node3D, pos: Vector3, yaw: float) -> void:
    var root := Node3D.new()
    root.name = "Treasure"
    root.position = pos
    root.rotation.y = yaw
    root.add_to_group("treasures")
    parent.add_child(root)
    var base := MeshInstance3D.new()
    var bm := BoxMesh.new()
    bm.size = Vector3(1.15, 0.55, 0.7)
    bm.material = _treasure_mat
    base.mesh = bm
    base.position.y = 0.28
    base.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
    root.add_child(base)
    var lid := MeshInstance3D.new()
    var lm3 := BoxMesh.new()
    lm3.size = Vector3(1.2, 0.22, 0.74)
    lm3.material = _treasure_mat
    lid.mesh = lm3
    lid.position.y = 0.66
    lid.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
    root.add_child(lid)
    var body := StaticBody3D.new()
    var cs := CollisionShape3D.new()
    var bs := BoxShape3D.new()
    bs.size = Vector3(1.15, 0.75, 0.7)
    cs.shape = bs
    cs.position.y = 0.38
    body.add_child(cs)
    root.add_child(body)


func _build_house_interior(inst: Node3D, body: StaticBody3D, a: AABB, rng: RandomNumberGenerator) -> void:
    var x0 := a.position.x + 0.12
    var x1 := a.position.x + a.size.x - 0.12
    var z0 := a.position.z + 0.12
    var z1 := a.position.z + a.size.z - 0.12
    var y0 := a.position.y
    var cx := a.position.x + a.size.x * 0.5
    var cz := (z0 + z1) * 0.5
    # Stair strip along the left wall; switchback flights between
    # floors (web interiors go up to 12 stories; phone houses get
    # up to 4 floors with real walkable ramps).
    var stair_x1 := x0 + 2.0
    var floors_total := clampi(int(round(a.size.y / FLOOR_H)), 1, 4)
    if a.size.x < 5.5:
        floors_total = 1
    # Ground floor slab (visual; terrain collision is the floor).
    var floor_mi := MeshInstance3D.new()
    var fm := BoxMesh.new()
    fm.size = Vector3(a.size.x * 0.92, 0.12, a.size.z * 0.92)
    fm.material = _wood_mat
    floor_mi.mesh = fm
    floor_mi.position = Vector3(cx, y0 + 0.32, cz)
    floor_mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
    inst.add_child(floor_mi)
    # Ground-floor furniture, clear of door paths and the stair strip.
    var placed: Array[Vector3] = []
    var tries := 0
    while placed.size() < 4 and tries < 24:
        tries += 1
        var fi := rng.randi_range(0, _furniture_meshes.size() - 1)
        var fs: Vector3 = _furniture_sizes[fi]
        var px := rng.randf_range(x0 + fs.x * 0.5, x1 - fs.x * 0.5)
        var pz := rng.randf_range(z0 + fs.z * 0.5, z1 - fs.z * 0.5)
        if px < stair_x1 + fs.x * 0.5 + 0.15:
            continue
        if absf(px - cx) < 1.5 and (pz > z1 - 3.2 or pz < z0 + 3.2):
            continue
        var ok := true
        for q in placed:
            if Vector2(q.x - px, q.z - pz).length() < 1.7:
                ok = false
                break
        if not ok:
            continue
        placed.append(Vector3(px, 0.0, pz))
        var yaw := rng.randf_range(0.0, TAU)
        var py := y0 + 0.38 + fs.y * 0.5
        var mi := MeshInstance3D.new()
        mi.mesh = _furniture_meshes[fi]
        mi.rotation.y = yaw
        mi.position = Vector3(px, py, pz)
        mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
        inst.add_child(mi)
        var cs := CollisionShape3D.new()
        var bs := BoxShape3D.new()
        bs.size = fs
        cs.shape = bs
        cs.rotation.y = yaw
        cs.position = Vector3(px, py, pz)
        body.add_child(cs)
    # Upper floors: slab + landing + switchback stair flight.
    for level in range(1, floors_total):
        var fy: float = y0 + float(level) * FLOOR_H
        var arrive_back := (level % 2 == 1)
        _add_floor_slab(inst, body, Vector3((stair_x1 + x1) * 0.5, fy - 0.125, cz), Vector3(x1 - stair_x1, 0.25, z1 - z0))
        var roll := 1.8
        var land_cz := (z0 + roll * 0.5) if arrive_back else (z1 - roll * 0.5)
        _add_floor_slab(inst, body, Vector3((x0 + stair_x1) * 0.5, fy - 0.125, land_cz), Vector3(stair_x1 - x0, 0.25, roll))
        var run: float = (z1 - 0.5) - (z0 + 0.5)
        var ramp_len := sqrt(run * run + FLOOR_H * FLOOR_H)
        var ramp_rot := atan2(FLOOR_H, run) if arrive_back else -atan2(FLOOR_H, run)
        var ramp_c := Vector3((x0 + stair_x1) * 0.5, fy - FLOOR_H * 0.5 - 0.1, cz)
        var ramp_mi := MeshInstance3D.new()
        var rbm := BoxMesh.new()
        rbm.size = Vector3(stair_x1 - x0 - 0.1, 0.25, ramp_len)
        rbm.material = _wood_mat
        ramp_mi.mesh = rbm
        ramp_mi.rotation.x = ramp_rot
        ramp_mi.position = ramp_c
        ramp_mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
        inst.add_child(ramp_mi)
        var rcs := CollisionShape3D.new()
        var rbs := BoxShape3D.new()
        rbs.size = Vector3(stair_x1 - x0 - 0.1, 0.25, ramp_len)
        rcs.shape = rbs
        rcs.rotation.x = ramp_rot
        rcs.position = ramp_c
        body.add_child(rcs)
        var placed_up: Array[Vector3] = []
        var tries_up := 0
        while placed_up.size() < 2 and tries_up < 16:
            tries_up += 1
            var fi2 := rng.randi_range(0, _furniture_meshes.size() - 1)
            var fs2: Vector3 = _furniture_sizes[fi2]
            if stair_x1 + 0.4 + fs2.x > x1 - 0.2:
                continue
            var px2 := rng.randf_range(stair_x1 + 0.4 + fs2.x * 0.5, x1 - fs2.x * 0.5 - 0.2)
            var pz2 := rng.randf_range(z0 + 0.4 + fs2.z * 0.5, z1 - fs2.z * 0.5 - 0.2)
            var ok2 := true
            for q2 in placed_up:
                if Vector2(q2.x - px2, q2.z - pz2).length() < 1.7:
                    ok2 = false
                    break
            if not ok2:
                continue
            placed_up.append(Vector3(px2, 0.0, pz2))
            var yaw2 := rng.randf_range(0.0, TAU)
            var py2 := fy + fs2.y * 0.5
            var mi2 := MeshInstance3D.new()
            mi2.mesh = _furniture_meshes[fi2]
            mi2.rotation.y = yaw2
            mi2.position = Vector3(px2, py2, pz2)
            mi2.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
            inst.add_child(mi2)
            var cs2 := CollisionShape3D.new()
            var bs2 := BoxShape3D.new()
            bs2.size = fs2
            cs2.shape = bs2
            cs2.rotation.y = yaw2
            cs2.position = Vector3(px2, py2, pz2)
            body.add_child(cs2)


func _place_house(scene_idx: int, pos: Vector3, face_dir: Vector2, s: float, rng: RandomNumberGenerator) -> Node3D:
    if scene_idx < 0 or scene_idx >= _house_scenes.size():
        return null
    var inst := _house_scenes[scene_idx].instantiate() as Node3D
    if inst == null:
        return null
    inst.position = pos
    # Every shell's front door is centred on its local +Z face
    # (measured by raycasting the GLBs); face the street with it.
    inst.rotation.y = atan2(face_dir.x, face_dir.y)
    inst.scale = Vector3(s, s, s)
    inst.add_to_group("houses")
    add_child(inst)
    if scene_idx < _house_aabbs.size():
        var dmask := 3
        if scene_idx < HOUSE_DOOR_MASK.size():
            dmask = HOUSE_DOOR_MASK[scene_idx]
        var body := StaticBody3D.new()
        inst.add_child(body)
        _build_house_collision(body, _house_aabbs[scene_idx], dmask)
        _build_house_interior(inst, body, _house_aabbs[scene_idx], rng)
    return inst


func _build_capital(rng: RandomNumberGenerator, near_player: bool) -> void:
    var centre := Vector3(SIZE * 0.5, PLAZA_HEIGHT, SIZE * 0.5)
    # Plaza disc (visual only; the flattened terrain carries the
    # collision and tells the player where the square is).
    var plaza := MeshInstance3D.new()
    plaza.name = "CapitalPlaza"
    var cm := CylinderMesh.new()
    cm.top_radius = 17.0
    cm.bottom_radius = 17.0
    cm.height = 0.3
    cm.radial_segments = 36
    cm.material = _plaza_mat
    plaza.mesh = cm
    plaza.position = centre + Vector3(0.0, 0.15, 0.0)
    plaza.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
    add_child(plaza)

    # Roads radiating across the flattened plaza (stone strips,
    # flush with the terrain so they never block walking).
    for ri in 4:
        var rang := float(ri) * PI * 0.5 + 0.4
        var rdir := Vector3(cos(rang), 0.0, sin(rang))
        var road := MeshInstance3D.new()
        road.name = "CapitalRoad"
        var rm2 := BoxMesh.new()
        rm2.size = Vector3(6.0, 0.08, 25.0)
        rm2.material = _stone_mat
        road.mesh = rm2
        road.position = centre + rdir * 29.5 + Vector3(0.0, 0.02, 0.0)
        road.rotation.y = atan2(rdir.x, rdir.z)
        road.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
        road.add_to_group("capital_roads")
        add_child(road)

    # The giant landmark at the plaza centre, at true web scale
    # (32.7 m footprint, 2400 m tall = 1000 floors). A simple box
    # keeps the player from walking through the tower base.
    if _civ < _landmark_scenes.size() and _landmark_scenes[_civ] != null:
        var lm := _landmark_scenes[_civ].instantiate() as Node3D
        if lm != null:
            lm.name = "CapitalLandmark"
            lm.position = centre + Vector3(0.0, -0.5, 0.0)
            add_child(lm)
            var body := StaticBody3D.new()
            body.position = centre + Vector3(0.0, LANDMARK_HEIGHT * 0.5 - 0.5, 0.0)
            var cs := CollisionShape3D.new()
            var bs := BoxShape3D.new()
            bs.size = Vector3(28.0, LANDMARK_HEIGHT, 28.0)
            cs.shape = bs
            body.add_child(cs)
            add_child(body)

    if not near_player or _house_scenes.is_empty():
        return
    # Ring of houses around the plaza, fronts to the centre.
    var count := 16
    for i in count:
        var ang: float = TAU * float(i) / float(count) + rng.randf_range(-0.07, 0.07)
        var rad: float = rng.randf_range(25.0, 52.0)
        var p := Vector2(SIZE * 0.5, SIZE * 0.5) + Vector2(cos(ang), sin(ang)) * rad
        if p.x < 7.0 or p.x > SIZE - 7.0 or p.y < 7.0 or p.y > SIZE - 7.0:
            continue
        var hs: float = rng.randf_range(0.9, 1.25)
        var face_dir := Vector2(-cos(ang), -sin(ang)).rotated(rng.randf_range(-0.15, 0.15))
        _place_house(rng.randi_range(0, _house_scenes.size() - 1), Vector3(p.x, PLAZA_HEIGHT - 0.3, p.y), face_dir, hs, rng)
    for vi in 10:
        var va: float = rng.randf_range(0.0, TAU)
        var vr: float = rng.randf_range(24.0, 44.0)
        var vp := Vector2(SIZE * 0.5, SIZE * 0.5) + Vector2(cos(va), sin(va)) * vr
        var villager := Villager.new()
        villager.setup(self, Vector3(vp.x, 0.0, vp.y), 7.0, rng.randi_range(0, 1000000000))
        add_child(villager)
    _place_treasure(self, Vector3(SIZE * 0.5 + 17.0, PLAZA_HEIGHT, SIZE * 0.5 + 11.0), 0.4)


static func _hsl(h: float, s: float, l: float) -> Color:
    var c: float = (1.0 - absf(2.0 * l - 1.0)) * s
    var x: float = c * (1.0 - absf(fposmod(h * 6.0, 2.0) - 1.0))
    var m: float = l - c * 0.5
    var r := 0.0
    var g := 0.0
    var b := 0.0
    if h < 1.0 / 6.0:
        r = c
        g = x
    elif h < 2.0 / 6.0:
        r = x
        g = c
    elif h < 3.0 / 6.0:
        g = c
        b = x
    elif h < 4.0 / 6.0:
        g = x
        b = c
    elif h < 5.0 / 6.0:
        r = x
        b = c
    else:
        r = c
        b = x
    return Color(r + m, g + m, b + m)


static func _pal(key: String) -> Color:
    var c: Color = _palette[key]
    return c


static func _sr2(e0: float, e1: float, x: float) -> float:
    var t := clampf((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


static func _uw_biome(height: float, slope: float, moisture: float) -> String:
    # underwaterBiomeFor without the trench term (the colour path).
    if height >= 0.0:
        return ""
    var depth: float = -height
    if depth < 4.0:
        return "sandy"
    if depth < 20.0:
        if slope > 0.32:
            return "rocky"
        return "kelp" if moisture > 0.5 else "reef"
    if depth < 80.0:
        return "rocky" if slope > 0.24 else "deep"
    return "abyss"


static func _color_for_height(height: float, moisture: float, slope: float, curvature: float) -> Color:
    # Port of the preview's colorForHeight (terrain.js): moisture-
    # blended biomes, wet-sand contact band, slope/altitude rock,
    # baked snow band plus the seasonal snow line, curvature shade.
    var target: Color
    if height < 0.0:
        var depth: float = -height
        var biome := _uw_biome(height, slope, moisture)
        if biome == "sandy":
            target = _pal("oceanShallow").lerp(_pal("oceanDeep"), _sr2(0.0, 18.0, depth))
            var sandy_bottom: float = 1.0 - _sr2(0.0, 4.0, depth)
            target = target.lerp(_pal("sand"), sandy_bottom * 0.62)
            target = target.lerp(_pal("wetSand"), sandy_bottom * 0.18)
        else:
            target = _pal("oceanShallow")
            if biome == "reef":
                target = target.lerp(_pal("reef"), 0.72)
            elif biome == "kelp":
                target = target.lerp(_pal("kelp"), 0.68)
            elif biome == "rocky":
                target = target.lerp(_pal("underwaterRock"), 0.78)
            elif biome == "deep":
                target = target.lerp(_pal("deep"), 0.82)
            else:
                target = target.lerp(_pal("abyss"), 0.88)
            target = target.lerp(_pal("underwaterRock"), _sr2(0.18, 0.68, slope) * 0.62)
    else:
        target = _pal("dryland").lerp(_pal("grass"), _sr2(0.25, 0.48, moisture))
        target = target.lerp(_pal("forest"), _sr2(0.55, 0.75, moisture))
        target = target.lerp(_pal("sand"), 1.0 - _sr2(0.2, 2.2, height))
        var wet: float = (1.0 - _sr2(0.0, 2.0, height)) * (1.0 - _sr2(0.35, 0.85, slope))
        target = target.lerp(_pal("wetSand"), wet * 0.72)
        var rock_amount: float = maxf(_sr2(0.25, 0.65, slope), _sr2(15.0, 32.0, height) * 0.75)
        target = target.lerp(_pal("rock"), rock_amount)
        var snow_amt: float = _sr2(20.0, 32.0, height) * (1.0 - _sr2(0.7, 1.1, slope) * 0.35)
        if snow_amount > 0.001 and snow_line < 3000.0:
            var seasonal: float = _sr2(snow_line, snow_line + 8.0, height) * snow_amount * (1.0 - _sr2(0.7, 1.1, slope) * 0.35)
            snow_amt = maxf(snow_amt, seasonal)
        target = target.lerp(_pal("snow"), snow_amt)
    var shade: float = 1.0 - clampf(curvature * 0.5, -0.22, 0.22)
    return Color(clampf(target.r * shade, 0.0, 1.0), clampf(target.g * shade, 0.0, 1.0), clampf(target.b * shade, 0.0, 1.0))


func _ground_h(wx: float, wz: float, natural_h: float) -> float:
    if _civ < 0:
        return natural_h
    var origin := Vector2(chunk_coord.x * SIZE, chunk_coord.y * SIZE)
    var d := Vector2(wx - origin.x - SIZE * 0.5, wz - origin.y - SIZE * 0.5).length()
    if d >= PLAZA_BLEND_R:
        return natural_h
    var t := clampf((PLAZA_BLEND_R - d) / (PLAZA_BLEND_R - PLAZA_FLAT_R), 0.0, 1.0)
    t = t * t * (3.0 - 2.0 * t)
    return lerpf(natural_h, PLAZA_HEIGHT, t)


## Bilinear height of the built terrain at a chunk-local (x, z).
## Includes capital-plaza flattening, unlike SeaNoise.height_at.
func height_at_local(p: Vector2) -> float:
    if _hgrid.is_empty():
        return 0.0
    var n := RES + 1
    var gx := clampf(p.x / _hcell, 0.0, float(RES - 1) - 0.001)
    var gz := clampf(p.y / _hcell, 0.0, float(RES - 1) - 0.001)
    var x0 := int(gx)
    var z0 := int(gz)
    var fx := gx - float(x0)
    var fz := gz - float(z0)
    var h00: float = _hgrid[z0 * n + x0]
    var h10: float = _hgrid[z0 * n + x0 + 1]
    var h01: float = _hgrid[(z0 + 1) * n + x0]
    var h11: float = _hgrid[(z0 + 1) * n + x0 + 1]
    return lerpf(lerpf(h00, h10, fx), lerpf(h01, h11, fx), fz)


func _build_sky_island(rng: RandomNumberGenerator) -> void:
    # Floating island (hash-distributed, ~1 per 9 tiles): grassy top
    # with a walkable cylinder collider, rocky cone beneath, trees,
    # and sometimes a hut. Reachable by flying up.
    var root := Node3D.new()
    root.name = "SkyIsland"
    var cx := rng.randf_range(30.0, SIZE - 30.0)
    var cz := rng.randf_range(30.0, SIZE - 30.0)
    var alt := rng.randf_range(90.0, 240.0)
    var top_r := rng.randf_range(13.0, 22.0)
    root.position = Vector3(cx, alt, cz)
    add_child(root)
    var top := MeshInstance3D.new()
    var tm := CylinderMesh.new()
    tm.top_radius = top_r
    tm.bottom_radius = top_r * 0.92
    tm.height = 3.0
    tm.radial_segments = 20
    tm.material = _grass_mat
    top.mesh = tm
    top.position.y = -1.5
    top.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
    root.add_child(top)
    var cone_h := top_r * 1.7
    var cone := MeshInstance3D.new()
    var cm2 := CylinderMesh.new()
    cm2.top_radius = top_r * 0.92
    cm2.bottom_radius = 0.4
    cm2.height = cone_h
    cm2.radial_segments = 14
    cm2.material = _rock_mat
    cone.mesh = cm2
    cone.position.y = -3.0 - cone_h * 0.5 + 0.6
    cone.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
    root.add_child(cone)
    var body := StaticBody3D.new()
    var cs := CollisionShape3D.new()
    var cyl := CylinderShape3D.new()
    cyl.radius = top_r * 0.98
    cyl.height = 3.0
    cs.shape = cyl
    cs.position.y = -1.5
    body.add_child(cs)
    root.add_child(body)
    var ntrees := rng.randi_range(1, 3)
    for i in ntrees:
        var ta := rng.randf_range(0.0, TAU)
        var tr := rng.randf_range(0.0, top_r * 0.62)
        var tp := Vector3(cos(ta) * tr, 0.0, sin(ta) * tr)
        var sc: float = rng.randf_range(0.9, 1.4)
        var trunk := MeshInstance3D.new()
        trunk.mesh = _trunk_mesh
        trunk.scale = Vector3(sc, sc, sc)
        trunk.position = tp + Vector3(0.0, 1.15 * sc, 0.0)
        trunk.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
        root.add_child(trunk)
        var canopy := MeshInstance3D.new()
        canopy.mesh = _canopy_mesh
        canopy.scale = Vector3(sc, sc, sc)
        canopy.position = tp + Vector3(0.0, 3.55 * sc, 0.0)
        canopy.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
        root.add_child(canopy)
    if rng.randf() < 0.35 and not _house_scenes.is_empty():
        var hut_dir := Vector2(cos(rng.randf_range(0.0, TAU)), sin(rng.randf_range(0.0, TAU)))
        _place_house(rng.randi_range(0, _house_scenes.size() - 1), root.position + Vector3(rng.randf_range(-4.0, 4.0), 0.0, rng.randf_range(-4.0, 4.0)), hut_dir, 0.8, rng)
    elif rng.randf() < 0.4:
        _place_treasure(root, Vector3(rng.randf_range(-5.0, 5.0), 0.0, rng.randf_range(-5.0, 5.0)), rng.randf_range(0.0, TAU))


func _build_ruins(noise: SeaNoise, origin: Vector2, rng: RandomNumberGenerator) -> void:
    # Sunken ruins on the seabed: broken columns, fallen slabs and
    # glowing crystals to discover while diving.
    var root := Node3D.new()
    root.name = "UnderwaterRuin"
    var cx := rng.randf_range(34.0, SIZE - 34.0)
    var cz := rng.randf_range(34.0, SIZE - 34.0)
    var wp := origin + Vector2(cx, cz)
    var base_y: float = noise.height_at(wp.x, wp.y)
    root.position = Vector3(cx, base_y, cz)
    add_child(root)
    var body := StaticBody3D.new()
    root.add_child(body)
    var ncols := rng.randi_range(4, 6)
    for i in ncols:
        var a := TAU * float(i) / float(ncols) + rng.randf_range(-0.2, 0.2)
        var rr := rng.randf_range(4.0, 11.0)
        var px := cos(a) * rr
        var pz := sin(a) * rr
        var ch: float = rng.randf_range(2.5, 8.0)
        var cr := rng.randf_range(0.7, 1.1)
        var col := MeshInstance3D.new()
        var cm3 := CylinderMesh.new()
        cm3.top_radius = cr
        cm3.bottom_radius = cr * 1.12
        cm3.height = ch
        cm3.radial_segments = 10
        cm3.material = _stone_mat
        col.mesh = cm3
        var fallen := rng.randf() < 0.3
        if fallen:
            col.rotation = Vector3(PI * 0.5, rng.randf_range(0.0, TAU), 0.0)
            col.position = Vector3(px, cr * 0.9, pz)
        else:
            col.rotation = Vector3(rng.randf_range(-0.05, 0.05), 0.0, rng.randf_range(-0.05, 0.05))
            col.position = Vector3(px, ch * 0.5 - 0.3, pz)
            var cs2 := CollisionShape3D.new()
            var cyl2 := CylinderShape3D.new()
            cyl2.radius = cr
            cyl2.height = ch
            cs2.shape = cyl2
            cs2.position = col.position
            body.add_child(cs2)
        col.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
        root.add_child(col)
    for i in 3:
        var slab := MeshInstance3D.new()
        var sm := BoxMesh.new()
        sm.size = Vector3(rng.randf_range(2.5, 4.5), 0.7, rng.randf_range(1.2, 1.8))
        sm.material = _stone_mat
        slab.mesh = sm
        slab.rotation.y = rng.randf_range(0.0, TAU)
        slab.position = Vector3(rng.randf_range(-8.0, 8.0), 0.35, rng.randf_range(-8.0, 8.0))
        slab.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
        root.add_child(slab)
    for i in rng.randi_range(2, 4):
        var cry := MeshInstance3D.new()
        var sm2 := SphereMesh.new()
        var crad: float = rng.randf_range(0.25, 0.5)
        sm2.radius = crad
        sm2.height = crad * 2.0
        sm2.radial_segments = 8
        sm2.rings = 6
        sm2.material = _crystal_mat
        cry.mesh = sm2
        cry.position = Vector3(rng.randf_range(-9.0, 9.0), crad * 0.7, rng.randf_range(-9.0, 9.0))
        cry.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
        root.add_child(cry)
    _place_treasure(root, Vector3(0.0, 0.05, 0.0), rng.randf_range(0.0, TAU))


func _scatter(noise: SeaNoise, origin: Vector2, near_player: bool) -> void:
    var rng := RandomNumberGenerator.new()
    var seed_basis: int = (chunk_coord.x * 73856093) ^ (chunk_coord.y * 19349663) ^ 987643210
    rng.seed = absi(seed_basis)

    # Village cluster on gentle land (near chunks only: far chunks are
    # terrain-only, which also keeps draw calls phone-friendly).
    if near_player and _civ < 0 and not _house_scenes.is_empty():
        var center_p := Vector2.ZERO
        var found := false
        var tries := 0
        while not found and tries < 40:
            tries += 1
            var cand := Vector2(rng.randf_range(18.0, SIZE - 18.0), rng.randf_range(18.0, SIZE - 18.0))
            var cw := origin + cand
            var ch: float = noise.height_at(cw.x, cw.y)
            if ch > 1.2 and ch < 30.0 and noise.slope_at(cw.x, cw.y) < 0.45:
                center_p = cand
                found = true
        if found:
            var placed: Array[Vector2] = []
            var htries := 0
            while placed.size() < 5 and htries < 50:
                htries += 1
                var ang := rng.randf_range(0.0, TAU)
                var rad := rng.randf_range(5.0, 17.0)
                var p := center_p + Vector2(cos(ang), sin(ang)) * rad
                if p.x < 4.0 or p.x > SIZE - 4.0 or p.y < 4.0 or p.y > SIZE - 4.0:
                    continue
                var w := origin + p
                var h: float = noise.height_at(w.x, w.y)
                if h < 1.0 or h > 32.0 or noise.slope_at(w.x, w.y) > 0.6:
                    continue
                var ok := true
                for q in placed:
                    if q.distance_to(p) < 7.0:
                        ok = false
                        break
                if not ok:
                    continue
                placed.append(p)
                var hs: float = rng.randf_range(0.85, 1.15)
                var to_centre := (center_p - p).normalized().rotated(rng.randf_range(-0.35, 0.35))
                _place_house(rng.randi_range(0, _house_scenes.size() - 1), Vector3(p.x, h - 0.3, p.y), to_centre, hs, rng)
            for vi in 3:
                var va: float = rng.randf_range(0.0, TAU)
                var vr: float = rng.randf_range(3.0, 12.0)
                var vp := center_p + Vector2(cos(va), sin(va)) * vr
                var villager := Villager.new()
                villager.setup(self, Vector3(vp.x, 0.0, vp.y), 10.0, rng.randi_range(0, 1000000000))
                add_child(villager)

    # Trees as two MultiMeshes (trunks + canopies) for one draw call each.
    var tree_xforms: Array[Transform3D] = []
    var tree_tries := 0
    while tree_xforms.size() < 26 and tree_tries < 120:
        tree_tries += 1
        var p := Vector2(rng.randf_range(3.0, SIZE - 3.0), rng.randf_range(3.0, SIZE - 3.0))
        var w := origin + p
        var h: float = _ground_h(w.x, w.y, noise.height_at(w.x, w.y))
        if h < 0.8 or h > 40.0:
            continue
        if _civ >= 0 and Vector2(w.x - origin.x - SIZE * 0.5, w.y - origin.y - SIZE * 0.5).length() < 22.0:
            continue
        var sc: float = rng.randf_range(0.8, 1.5)
        var basis := Basis(Vector3.UP, rng.randf_range(0.0, TAU)).scaled(Vector3(sc, sc, sc))
        tree_xforms.append(Transform3D(basis, Vector3(p.x, h - 0.1, p.y)))
    if not tree_xforms.is_empty():
        _add_multimesh(_trunk_mesh, tree_xforms, Vector3(0.0, 1.15, 0.0))
        _add_multimesh(_canopy_mesh, tree_xforms, Vector3(0.0, 3.55, 0.0))

    # Floating sky island (~1 per 9 tiles, hash-distributed).
    if _hash2(chunk_coord.x * 17 + 3, chunk_coord.y * 23 + 9) % 9 == 0:
        _build_sky_island(rng)

    # Sunken ruins in deep ocean tiles (hash-distributed).
    var centre_h: float = noise.height_at(origin.x + SIZE * 0.5, origin.y + SIZE * 0.5)
    if _civ < 0 and centre_h < -4.0 and _hash2(chunk_coord.x * 41 + 8, chunk_coord.y * 53 + 2) % 5 == 0:
        _build_ruins(noise, origin, rng)

    # Capital city (landmark + plaza always, house ring near player).
    if _civ >= 0:
        _build_capital(rng, near_player)


func _add_multimesh(mesh: Mesh, xforms: Array[Transform3D], local_offset: Vector3) -> void:
    var mm := MultiMesh.new()
    mm.transform_format = MultiMesh.TRANSFORM_3D
    mm.mesh = mesh
    mm.instance_count = xforms.size()
    for i in xforms.size():
        mm.set_instance_transform(i, xforms[i].translated_local(local_offset))
    var mmi := MultiMeshInstance3D.new()
    mmi.multimesh = mm
    mmi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
    add_child(mmi)
