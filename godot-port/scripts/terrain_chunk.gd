class_name TerrainChunk
extends Node3D
## One 128 m terrain tile of the endless world.
##
## Builds its mesh from the shared SeaNoise (so neighbouring tiles match
## seamlessly), a trimesh collision from the same heights,
## vertex colours by height/slope, scattered houses on gentle land,
## MultiMesh trees, and — rarely — a capital landmark tower (the same
## 1000-floor GLB as the web game, scaled into the mobile world).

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
const LANDMARK_PATH := "res://assets/buildings/shell-magic-capital-landmark.glb"

static var _house_scenes: Array[PackedScene] = []
static var _landmark_scene: PackedScene = null
static var _trunk_mesh: CylinderMesh = null
static var _canopy_mesh: CylinderMesh = null
static var _terrain_mat: StandardMaterial3D = null
static var _assets_ready := false

var chunk_coord: Vector2i


static func preload_assets() -> void:
    if _assets_ready:
        return
    _assets_ready = true
    for p in HOUSE_PATHS:
        var sc := load(p) as PackedScene
        if sc != null:
            _house_scenes.append(sc)
    _landmark_scene = load(LANDMARK_PATH) as PackedScene

    _terrain_mat = StandardMaterial3D.new()
    _terrain_mat.vertex_color_use_as_albedo = true
    _terrain_mat.roughness = 1.0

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


func build(coord: Vector2i, noise: SeaNoise, height_override: Callable = Callable(), near_player: bool = true) -> void:
    chunk_coord = coord
    position = Vector3(coord.x * SIZE, 0.0, coord.y * SIZE)
    var origin := Vector2(coord.x * SIZE, coord.y * SIZE)
    var n := RES + 1
    var cell := SIZE / float(RES)
    var heights := PackedFloat32Array()
    heights.resize(n * n)
    for zi in n:
        for xi in n:
            var wx: float = origin.x + float(xi) * cell
            var wz: float = origin.y + float(zi) * cell
            var h: float = float(height_override.call(wx, wz)) if height_override.is_valid() else noise.height_at(wx, wz)
            heights[zi * n + xi] = h
    _build_mesh(heights, n, cell)
    _build_collision(heights, n, cell)
    if not height_override.is_valid():
        _scatter(noise, origin, near_player)


func _build_mesh(heights: PackedFloat32Array, n: int, cell: float) -> void:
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
            colors[idx] = _color_for(h, Vector2(dhdx, dhdz).length(), xi, zi)
    for zi in RES:
        for xi in RES:
            var a := zi * n + xi
            var b := a + 1
            var c := a + n
            var d := c + 1
            indices.append_array(PackedInt32Array([a, c, b, b, c, d]))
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
    # NOTE: GodotPhysics expects the opposite triangle winding to the
    # render mesh (front faces are clockwise seen from above), and its
    # raycast is single-sided by default. Using the render order here
    # made every raycast from above pass through the terrain (the
    # character sweep still collided, which masked it). The flipped
    # order [a,b,c]/[b,d,c] plus backface_collision keeps both
    # raycasts and floor normals correct — verified by the CI smoke
    # test's synthetic-ramp raycasts.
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


func _color_for(h: float, slope: float, xi: int, zi: int) -> Color:
    var base: Color
    if h < 0.4:
        var t: float = clampf(-h / 14.0, 0.0, 1.0)
        base = Color(0.76, 0.70, 0.52).lerp(Color(0.45, 0.48, 0.38), t)
    elif h < 1.6:
        base = Color(0.82, 0.76, 0.56)
    else:
        base = Color(0.34, 0.56, 0.26).lerp(Color(0.55, 0.58, 0.32), clampf((h - 18.0) / 30.0, 0.0, 1.0))
        if slope > 0.75:
            base = Color(0.47, 0.44, 0.41)
        if h > 52.0:
            base = base.lerp(Color(0.92, 0.94, 0.97), clampf((h - 52.0) / 10.0, 0.0, 1.0))
    var shade: float = 0.94 + 0.06 * sin(float(xi * 73 + zi * 149))
    return Color(base.r * shade, base.g * shade, base.b * shade)


func _scatter(noise: SeaNoise, origin: Vector2, near_player: bool) -> void:
    var rng := RandomNumberGenerator.new()
    var seed_basis: int = (chunk_coord.x * 73856093) ^ (chunk_coord.y * 19349663) ^ 987643210
    rng.seed = absi(seed_basis)

    # Village cluster on gentle land (near chunks only: far chunks are
    # terrain-only, which also keeps draw calls phone-friendly).
    if near_player and not _house_scenes.is_empty():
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
                var inst := _house_scenes[rng.randi_range(0, _house_scenes.size() - 1)].instantiate() as Node3D
                if inst == null:
                    continue
                inst.position = Vector3(p.x, h - 0.3, p.y)
                inst.rotation.y = rng.randf_range(0.0, TAU)
                var hs: float = rng.randf_range(0.85, 1.15)
                inst.scale = Vector3(hs, hs, hs)
                add_child(inst)

    # Trees as two MultiMeshes (trunks + canopies) for one draw call each.
    var tree_xforms: Array[Transform3D] = []
    var tree_tries := 0
    while tree_xforms.size() < 26 and tree_tries < 120:
        tree_tries += 1
        var p := Vector2(rng.randf_range(3.0, SIZE - 3.0), rng.randf_range(3.0, SIZE - 3.0))
        var w := origin + p
        var h: float = noise.height_at(w.x, w.y)
        if h < 0.8 or h > 40.0:
            continue
        var sc: float = rng.randf_range(0.8, 1.5)
        var basis := Basis(Vector3.UP, rng.randf_range(0.0, TAU)).scaled(Vector3(sc, sc, sc))
        tree_xforms.append(Transform3D(basis, Vector3(p.x, h - 0.1, p.y)))
    if not tree_xforms.is_empty():
        _add_multimesh(_trunk_mesh, tree_xforms, Vector3(0.0, 1.15, 0.0))
        _add_multimesh(_canopy_mesh, tree_xforms, Vector3(0.0, 3.55, 0.0))

    # Rare capital island: the 1000-floor landmark at the tile centre.
    if _landmark_scene != null:
        var key: int = absi(chunk_coord.x * 31 + chunk_coord.y * 57 + 7)
        if key % 17 == 0:
            var c := Vector2(SIZE * 0.5, SIZE * 0.5)
            var w := origin + c
            var h: float = noise.height_at(w.x, w.y)
            if h > 2.5:
                var lm := _landmark_scene.instantiate() as Node3D
                if lm != null:
                    lm.position = Vector3(c.x, h - 0.5, c.y)
                    lm.scale = Vector3(0.45, 0.07, 0.45)
                    add_child(lm)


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
