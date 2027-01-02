class_name TerrainChunk
extends Node3D
## One 128 m terrain tile of the endless world.
##
## Builds its mesh from the shared SeaNoise (so neighbouring tiles match
## seamlessly), a trimesh collision from the same heights, vertex
## colours by height/slope, trees, and planned settlements: the
## preview's organic villages/cities (warped road templates, plazas,
## continuous frontage rows, fill pass, tier type cycles and size
## classes) on hash-chosen land tiles, and — on capital tiles — the
## same planner at capital tier around a flattened plaza and the
## civ's 2400 m / 1000-floor landmark (the same GLB as the web game,
## at true scale).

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
const TerrainShader := preload("res://assets/terrain.gdshader")
const CAPITAL_CELL := 8
const PLAZA_HEIGHT := 3.0
const PLAZA_FLAT_R := 42.0
const PLAZA_BLEND_R := 60.0
const LANDMARK_HEIGHT := 2400.0
const FLOOR_H := 3.0
# Planned settlements (preview settlement-layout.js): organic
# warped-road templates, plazas, continuous frontage rows and a
# fill pass. PLAN_SCALE is the preview's plan scale; the layout
# runs chunk-local around the tile centre.
const PLAN_SCALE := 1.45
const SETTLE_CELL := 4
const SETTLE_MIN_DIST := 460.0
const SETTLE_PASS := 350
const SETTLE_GAP := 0.25
const SETTLE_SETBACK := 1.8
const SETTLE_PLAN_R := 52.0
const SETTLE_PAD_FLAT_R := 30.0
const SETTLE_PAD_BLEND_R := 58.0
const SETTLE_ROAD_W := 1.45
# Door faces per HOUSE_PATHS entry, measured by raycasting the
# GLBs at door height: bit 1 = door on local +Z (front), bit 2 =
# door on local -Z (back). All doors are centred on their wall.
const HOUSE_DOOR_MASK: Array[int] = [3, 1, 3, 3, 3, 3, 3, 3, 1]
# Measured per-shell wall insets (symmetric fractions of the AABB
# size) and eaves height ratios (roof start / total height).
# Interiors are built inside the WALL box and capped below the
# eaves: building to the raw AABB let floor slabs and ramps pierce
# the walls and roof slopes (the "stairs" around the roofs).
const HOUSE_WALL_INSET: Array = [
    Vector2(0.022, 0.048), Vector2(0.029, 0.118), Vector2(0.016, 0.050),
    Vector2(0.155, 0.153), Vector2(0.016, 0.050), Vector2(0.019, 0.024),
    Vector2(0.043, 0.055), Vector2(0.081, 0.082), Vector2(0.029, 0.118),
]
const HOUSE_EAVES_RATIO: Array = [0.595, 0.703, 0.510, 0.753, 0.510, 0.622, 0.401, 0.742, 0.703]

static var _house_scenes: Array[PackedScene] = []
static var _landmark_scenes: Array[PackedScene] = []
static var _trunk_mesh: CylinderMesh = null
static var _conifer_mesh: ArrayMesh = null
static var _broadleaf_mesh: ArrayMesh = null
static var _palm_mesh: ArrayMesh = null
static var _shrub_mesh: ArrayMesh = null
static var _grass_tuft_mesh: ArrayMesh = null
static var _rock_mesh: SphereMesh = null
static var _terrain_mat: Material = null
static var _conifer_mat: StandardMaterial3D = null
static var _broadleaf_mat: StandardMaterial3D = null
static var _palm_mat: StandardMaterial3D = null
static var _shrub_mat: StandardMaterial3D = null
static var cloud_offset_u := Vector2.ZERO
static var cloud_darken_u := 0.0
static var sand_time_u := 0.0
const _CONIFER_BASE := Color(0.16, 0.38, 0.18)
const _BROADLEAF_BASE := Color(0.24, 0.52, 0.20)
const _PALM_BASE := Color(0.35, 0.55, 0.24)
const _SHRUB_BASE := Color(0.30, 0.42, 0.20)
const _GRASS_BASE := Color(0.32, 0.50, 0.22)
static var _plaza_mat: StandardMaterial3D = null
static var _house_aabbs: Array[AABB] = []
static var _wood_mat: StandardMaterial3D = null
static var _furniture_meshes: Array[Mesh] = []
static var _furniture_sizes: Array[Vector3] = []
static var _grass_mat: StandardMaterial3D = null
static var _grass_tuft_mat: StandardMaterial3D = null
static var _rock_mat: StandardMaterial3D = null
static var _stone_mat: StandardMaterial3D = null
static var _road_mat: StandardMaterial3D = null
static var _crystal_mat: StandardMaterial3D = null
static var _treasure_mat: StandardMaterial3D = null
static var _palette: Dictionary = {}
static var snow_line := 1.0e9
static var snow_amount := 0.0
static var _assets_ready := false

var chunk_coord: Vector2i
var env_on := false
var _civ := -1
var _settled := false
var _settle_tier := ""
var _settle_civ := -1
var _settle_target := 0
var _settle_pad_on := false
var _settle_pad_h := 0.0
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


## Planned-settlement assignment for a tile (villages/cities),
## mirroring capital_civ's hash style: one candidate tile per
## SETTLE_CELL block, a hash pass, and a minimum distance from
## spawn. Capitals report tier "capital". The terrain gate (land
## height) is applied at build time, where the noise exists.
static func settlement_info(coord: Vector2i) -> Dictionary:
    var cap := capital_civ(coord)
    if cap >= 0:
        return {"settled": true, "capital": true, "tier": "capital", "civ": cap, "target": 54}
    var cell := Vector2i(
        int(floor(float(coord.x) / float(SETTLE_CELL))),
        int(floor(float(coord.y) / float(SETTLE_CELL))))
    var ch := _hash2(cell.x * 31 + 17, cell.y * 57 + 29)
    var want := Vector2i(ch % SETTLE_CELL, (ch / SETTLE_CELL) % SETTLE_CELL)
    var local := coord - cell * SETTLE_CELL
    if local != want:
        return {"settled": false}
    var centre := Vector2(float(coord.x) * SIZE + SIZE * 0.5, float(coord.y) * SIZE + SIZE * 0.5)
    if centre.length() < SETTLE_MIN_DIST:
        return {"settled": false}
    if _hash2(coord.x * 101 + 3, coord.y * 103 + 7) % 1000 >= SETTLE_PASS:
        return {"settled": false}
    var civ: int = _hash2(coord.x * 31 + 5, coord.y * 57 + 11) % 5
    var roll := float(_hash2(coord.x * 211 + 13, coord.y * 223 + 29) % 1000) / 1000.0
    var tier := "small-village"
    var target := 6
    if roll < 0.40:
        var r2 := float(_hash2(coord.x * 307 + 1, coord.y * 311 + 2) % 1000) / 1000.0
        if r2 < 0.34:
            tier = "small-village"
            target = 6
        elif r2 < 0.67:
            tier = "medium-village"
            target = 11
        else:
            tier = "large-village"
            target = 16
    else:
        var r3 := float(_hash2(coord.x * 401 + 5, coord.y * 409 + 3) % 1000) / 1000.0
        if r3 < 0.34:
            tier = "small-city"
            target = 34
        elif r3 < 0.67:
            tier = "medium-city"
            target = 44
        else:
            tier = "large-city"
            target = 54
    return {"settled": true, "capital": false, "tier": tier, "civ": civ, "target": target}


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

    _terrain_mat = ShaderMaterial.new()
    _terrain_mat.shader = TerrainShader
    var terr_sm := _terrain_mat as ShaderMaterial
    var photo_detail := load_baked_texture("terrain_detail.dat")
    terr_sm.set_shader_parameter("detail_map", photo_detail if photo_detail != null else _make_base_detail(256))
    var photo_surface := load_baked_texture("terrain_surface.dat")
    terr_sm.set_shader_parameter("surface_map", photo_surface if photo_surface != null else _make_surface_detail(256))
    var photo_bump := load_baked_texture("terrain_bump.dat")
    terr_sm.set_shader_parameter("bump_map", photo_bump if photo_bump != null else _make_bump_detail(256))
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
    _grass_tuft_mat = StandardMaterial3D.new()
    _grass_tuft_mat.vertex_color_use_as_albedo = true
    _grass_tuft_mat.albedo_color = Color(1.0, 1.0, 1.0)
    _grass_tuft_mat.roughness = 0.94
    _grass_tuft_mat.cull_mode = BaseMaterial3D.CULL_DISABLED
    _rock_mat = StandardMaterial3D.new()
    _rock_mat.albedo_color = Color(0.45, 0.40, 0.35)
    _rock_mat.roughness = 1.0
    _stone_mat = StandardMaterial3D.new()
    _stone_mat.albedo_color = Color(0.55, 0.53, 0.48)
    _stone_mat.roughness = 0.95
    _road_mat = StandardMaterial3D.new()
    _road_mat.vertex_color_use_as_albedo = true
    _road_mat.albedo_color = Color(1.0, 1.0, 1.0)
    _road_mat.roughness = 0.97
    _road_mat.cull_mode = BaseMaterial3D.CULL_DISABLED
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

    _conifer_mat = StandardMaterial3D.new()
    _conifer_mat.albedo_color = _CONIFER_BASE
    _conifer_mat.roughness = 1.0
    _broadleaf_mat = StandardMaterial3D.new()
    _broadleaf_mat.albedo_color = _BROADLEAF_BASE
    _broadleaf_mat.roughness = 1.0
    _palm_mat = StandardMaterial3D.new()
    _palm_mat.albedo_color = _PALM_BASE
    _palm_mat.roughness = 1.0
    _shrub_mat = StandardMaterial3D.new()
    _shrub_mat.albedo_color = _SHRUB_BASE
    _shrub_mat.roughness = 1.0

    var cone1 := CylinderMesh.new()
    cone1.top_radius = 0.06
    cone1.bottom_radius = 1.15
    cone1.height = 2.4
    cone1.radial_segments = 8
    var cone2 := CylinderMesh.new()
    cone2.top_radius = 0.05
    cone2.bottom_radius = 0.85
    cone2.height = 1.9
    cone2.radial_segments = 8
    var cone3 := CylinderMesh.new()
    cone3.top_radius = 0.02
    cone3.bottom_radius = 0.5
    cone3.height = 1.4
    cone3.radial_segments = 8
    _conifer_mesh = _merged_mesh([
        [cone1, Transform3D(Basis.IDENTITY, Vector3(0.0, -0.9, 0.0))],
        [cone2, Transform3D(Basis.IDENTITY, Vector3(0.0, 0.45, 0.0))],
        [cone3, Transform3D(Basis.IDENTITY, Vector3(0.0, 1.6, 0.0))],
    ])
    _conifer_mesh.surface_set_material(0, _conifer_mat)

    var blob := SphereMesh.new()
    blob.radius = 1.05
    blob.height = 2.1
    blob.radial_segments = 10
    blob.rings = 6
    var blob2 := SphereMesh.new()
    blob2.radius = 0.7
    blob2.height = 1.4
    blob2.radial_segments = 9
    blob2.rings = 5
    var blob3 := SphereMesh.new()
    blob3.radius = 0.55
    blob3.height = 1.1
    blob3.radial_segments = 8
    blob3.rings = 5
    _broadleaf_mesh = _merged_mesh([
        [blob, Transform3D(Basis.IDENTITY.scaled(Vector3(1.0, 0.85, 1.0)), Vector3(0.0, 0.5, 0.0))],
        [blob2, Transform3D(Basis.IDENTITY, Vector3(0.85, -0.1, 0.25))],
        [blob2, Transform3D(Basis.IDENTITY, Vector3(-0.8, 0.0, -0.3))],
        [blob3, Transform3D(Basis.IDENTITY, Vector3(0.15, 1.25, -0.15))],
    ])
    _broadleaf_mesh.surface_set_material(0, _broadleaf_mat)

    var frond := CylinderMesh.new()
    frond.top_radius = 0.02
    frond.bottom_radius = 0.42
    frond.height = 1.9
    frond.radial_segments = 5
    var frond_parts: Array = []
    for fi in 7:
        var fang: float = float(fi) * TAU / 7.0
        var fbasis: Basis = Basis(Vector3.UP, fang) * Basis(Vector3(1.0, 0.0, 0.0), deg_to_rad(108.0))
        frond_parts.append([frond, Transform3D(fbasis, Vector3(0.0, 0.35, 0.0))])
    _palm_mesh = _merged_mesh(frond_parts)
    _palm_mesh.surface_set_material(0, _palm_mat)

    _shrub_mesh = _merged_mesh([
        [blob2, Transform3D(Basis.IDENTITY.scaled(Vector3(1.0, 0.62, 1.0)), Vector3(0.0, 0.28, 0.0))],
    ])
    _shrub_mesh.surface_set_material(0, _shrub_mat)

    _grass_tuft_mesh = _make_grass_tuft()
    _grass_tuft_mesh.surface_set_material(0, _grass_tuft_mat)

    _rock_mesh = SphereMesh.new()
    _rock_mesh.radius = 0.6
    _rock_mesh.height = 1.2
    _rock_mesh.radial_segments = 7
    _rock_mesh.rings = 5
    _rock_mesh.material = _rock_mat


## One faceted cone blade (preview grassGeometry cone): 5 side
## facets with flat normals, no cap. Appended to a SurfaceTool.
static func _cone_blade(st: SurfaceTool, radius: float, height: float, segments: int, part_xform: Transform3D, part_color: Color) -> void:
    var apex: Vector3 = part_xform * Vector3(0.0, height * 0.5, 0.0)
    for i in segments:
        var a0: float = TAU * float(i) / float(segments)
        var a1: float = TAU * float(i + 1) / float(segments)
        var p0: Vector3 = part_xform * Vector3(cos(a0) * radius, -height * 0.5, sin(a0) * radius)
        var p1: Vector3 = part_xform * Vector3(cos(a1) * radius, -height * 0.5, sin(a1) * radius)
        var outward: Vector3 = part_xform.basis * Vector3(cos((a0 + a1) * 0.5), 0.0, sin((a0 + a1) * 0.5))
        var nrm: Vector3 = (p1 - p0).cross(apex - p0)
        if nrm.length() < 0.000001:
            continue
        nrm = nrm.normalized()
        if nrm.dot(outward) < 0.0:
            nrm = -nrm
        st.set_color(part_color)
        st.set_normal(nrm)
        st.add_vertex(p0)
        st.add_vertex(p1)
        st.add_vertex(apex)


## Preview grass tuft: three slim tilted cones with the exact
## preview vertex greens (Environment.js grassGeometry).
static func _make_grass_tuft() -> ArrayMesh:
    var st := SurfaceTool.new()
    st.begin(Mesh.PRIMITIVE_TRIANGLES)
    _cone_blade(st, 0.13, 0.95, 5,
        Transform3D(Basis.from_euler(Vector3(0.0, 0.0, -0.15)), Vector3(0.0, 0.47, 0.0)),
        Color8(0x6f, 0x96, 0x52).srgb_to_linear())
    _cone_blade(st, 0.11, 0.75, 5,
        Transform3D(Basis.from_euler(Vector3(0.15, 0.0, 0.25)), Vector3(0.2, 0.37, 0.1)),
        Color8(0x8c, 0xa4, 0x5b).srgb_to_linear())
    _cone_blade(st, 0.10, 0.65, 5,
        Transform3D(Basis.from_euler(Vector3(-0.2, 0.0, -0.28)), Vector3(-0.18, 0.32, -0.08)),
        Color8(0x52, 0x7c, 0x49).srgb_to_linear())
    return st.commit()


static func _merged_mesh(parts: Array) -> ArrayMesh:
    var st := SurfaceTool.new()
    st.begin(Mesh.PRIMITIVE_TRIANGLES)
    for part in parts:
        var pm: Mesh = part[0]
        var pt: Transform3D = part[1]
        st.append_from(pm, 0, pt)
    return st.commit()


static func _periodic_grid(period: int, seed_value: int) -> PackedFloat32Array:
    var g := PackedFloat32Array()
    g.resize(period * period)
    for gy in period:
        for gx in period:
            g[gy * period + gx] = float(SeaNoise.hash2(gx, gy, seed_value)) / 4294967295.0
    return g


static func _grid_at(grid: PackedFloat32Array, period: int, ix: int, iy: int) -> float:
    var wx: int = ((ix % period) + period) % period
    var wy: int = ((iy % period) + period) % period
    return grid[wy * period + wx]


static func _fbm_periodic(u: float, v: float, base_period: int, octaves: int, seed_value: int, grids: Dictionary) -> float:
    var total := 0.0
    var norm := 0.0
    var period: int = base_period
    var amp := 0.5
    for o in octaves:
        var key: int = period * 1000003 + seed_value + o * 1013
        var grid := PackedFloat32Array()
        if grids.has(key):
            grid = grids[key]
        else:
            grid = _periodic_grid(period, seed_value + o * 1013)
            grids[key] = grid
        var fx: float = u * float(period)
        var fy: float = v * float(period)
        var ix: int = int(floor(fx))
        var iy: int = int(floor(fy))
        var tx: float = fx - floor(fx)
        var ty: float = fy - floor(fy)
        tx = tx * tx * (3.0 - 2.0 * tx)
        ty = ty * ty * (3.0 - 2.0 * ty)
        var va: float = _grid_at(grid, period, ix, iy)
        var vb: float = _grid_at(grid, period, ix + 1, iy)
        var vc: float = _grid_at(grid, period, ix, iy + 1)
        var vd: float = _grid_at(grid, period, ix + 1, iy + 1)
        total += lerpf(lerpf(va, vb, tx), lerpf(vc, vd, tx), ty) * amp
        norm += amp
        amp *= 0.5
        period *= 2
    return total / norm


## Loads a baked photo texture shipped as a raw payload
## (JPEG/PNG bytes in a .dat file, linear-space values) packed
## via the export include filter. Returns null on any failure
## so callers fall back to the procedural generators below.
## Baked by tools/bake_terrain_textures.py (CC0 ambientCG).
static func load_baked_texture(file_name: String) -> ImageTexture:
    var path := "res://assets/textures/" + file_name
    if not FileAccess.file_exists(path):
        return null
    var f := FileAccess.open(path, FileAccess.READ)
    if f == null:
        return null
    var bytes := f.get_buffer(f.get_length())
    f.close()
    if bytes.is_empty():
        return null
    var img := Image.new()
    var err: int
    if bytes.size() >= 2 and bytes[0] == 0xFF and bytes[1] == 0xD8:
        err = img.load_jpg_from_buffer(bytes)
    elif bytes.size() >= 4 and bytes[0] == 0x89 and bytes[1] == 0x50:
        err = img.load_png_from_buffer(bytes)
    else:
        err = img.load_png_from_buffer(bytes)
        if err != OK:
            err = img.load_jpg_from_buffer(bytes)
    if err != OK:
        return null
    if img.get_format() != Image.FORMAT_RGB8:
        img.convert(Image.FORMAT_RGB8)
    img.generate_mipmaps()
    return ImageTexture.create_from_image(img)


static func _make_base_detail(size: int) -> ImageTexture:
    # Periodic fbm shade field matching the preview's terrain
    # detail recipe (broad/middle/fine/grain weights + warm tint).
    var img := Image.create(size, size, false, Image.FORMAT_RGB8)
    var grids: Dictionary = {}
    for py in size:
        var vv: float = float(py) / float(size)
        for px in size:
            var uu: float = float(px) / float(size)
            var broad: float = _fbm_periodic(uu, vv, 4, 4, 777001, grids)
            var middle: float = _fbm_periodic(uu, vv, 16, 3, 784920, grids)
            var fine: float = _fbm_periodic(uu, vv, 96, 2, 792414, grids)
            var grain: float = float(SeaNoise.hash2(px, py, 800118)) / 4294967295.0
            var shade: float = clampf(0.82 + (broad - 0.5) * 0.06 + (middle - 0.5) * 0.28 + (fine - 0.5) * 0.22 + (grain - 0.5) * 0.16, 0.0, 1.0)
            var warmv: float = (broad - 0.5) * 0.025 + (middle - 0.5) * 0.012
            img.set_pixel(px, py, Color(clampf(shade * (1.0 + warmv), 0.0, 1.0), shade, clampf(shade * (1.0 - warmv), 0.0, 1.0)).srgb_to_linear())
    img.generate_mipmaps()
    return ImageTexture.create_from_image(img)


static func _make_bump_detail(size: int) -> ImageTexture:
    # Quiet height field for screen-space bump (preview weights,
    # fine/middle boosted slightly for small screens).
    var img := Image.create(size, size, false, Image.FORMAT_RGB8)
    var grids: Dictionary = {}
    for py3 in size:
        var vv3: float = float(py3) / float(size)
        for px3 in size:
            var uu3: float = float(px3) / float(size)
            var broad3: float = _fbm_periodic(uu3, vv3, 4, 4, 777001, grids)
            var middle3: float = _fbm_periodic(uu3, vv3, 16, 3, 784920, grids)
            var fine3: float = _fbm_periodic(uu3, vv3, 96, 2, 792414, grids)
            var grain3: float = float(SeaNoise.hash2(px3, py3, 800118)) / 4294967295.0
            var hb: float = clampf(0.5 + (broad3 - 0.5) * 0.10 + (middle3 - 0.5) * 0.20 + (fine3 - 0.5) * 0.16 + (grain3 - 0.5) * 0.06, 0.0, 1.0)
            img.set_pixel(px3, py3, Color(hb, hb, hb))
    img.generate_mipmaps()
    return ImageTexture.create_from_image(img)


static func _make_surface_detail(size: int) -> ImageTexture:
    # Packed surface detail: R = sand grain + ripples, G = grass
    # blotches + speckle (B unused by the shader blend).
    var img := Image.create(size, size, false, Image.FORMAT_RGB8)
    var grids: Dictionary = {}
    for py in size:
        var vv2: float = float(py) / float(size)
        for px2 in size:
            var uu2: float = float(px2) / float(size)
            var sand_f: float = _fbm_periodic(uu2, vv2, 48, 2, 424243, grids)
            var ripple: float = sin((float(px2) * 0.85 + float(py) * 0.30) * 0.45) * 0.5 + 0.5
            var sand_shade: float = clampf(0.84 + (sand_f - 0.5) * 0.30 + (ripple - 0.5) * 0.10, 0.0, 1.0)
            var grass_f: float = _fbm_periodic(uu2, vv2, 10, 3, 515151, grids)
            var speck: float = float(SeaNoise.hash2(px2, py, 999331)) / 4294967295.0
            var grass_shade: float = clampf(0.80 + (grass_f - 0.5) * 0.36 - (0.22 if speck < 0.07 else 0.0), 0.0, 1.0)
            img.set_pixel(px2, py, Color(sand_shade, grass_shade, 0.82).srgb_to_linear())
    img.generate_mipmaps()
    return ImageTexture.create_from_image(img)


static func push_terrain_uniforms() -> void:
    var sm := _terrain_mat as ShaderMaterial
    if sm == null:
        return
    sm.set_shader_parameter("cloud_offset_m", cloud_offset_u)
    sm.set_shader_parameter("cloud_darken", cloud_darken_u)
    sm.set_shader_parameter("snow_line", snow_line)
    sm.set_shader_parameter("snow_amount", snow_amount)
    sm.set_shader_parameter("sand_time", sand_time_u)


static func set_vegetation_tint(tint: Color) -> void:
    if _conifer_mat != null:
        _conifer_mat.albedo_color = _CONIFER_BASE * tint
    if _broadleaf_mat != null:
        _broadleaf_mat.albedo_color = _BROADLEAF_BASE * tint
    if _palm_mat != null:
        _palm_mat.albedo_color = _PALM_BASE * tint
    if _shrub_mat != null:
        _shrub_mat.albedo_color = _SHRUB_BASE * tint
    if _grass_mat != null:
        _grass_mat.albedo_color = _GRASS_BASE * tint
    if _grass_tuft_mat != null:
        _grass_tuft_mat.albedo_color = tint


static func vegetation_albedo() -> Color:
    if _broadleaf_mat != null:
        return _broadleaf_mat.albedo_color
    return Color.BLACK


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


func build(coord: Vector2i, noise: SeaNoise, height_override: Callable = Callable(), near_player: bool = true, with_env: bool = true) -> void:
    env_on = with_env
    chunk_coord = coord
    position = Vector3(coord.x * SIZE, 0.0, coord.y * SIZE)
    var origin := Vector2(coord.x * SIZE, coord.y * SIZE)
    var plaza_centre := origin + Vector2(SIZE * 0.5, SIZE * 0.5)
    _civ = capital_civ(coord) if not height_override.is_valid() else -1
    var sinfo: Dictionary = {}
    if not height_override.is_valid():
        sinfo = settlement_info(coord)
    _settled = bool(sinfo.get("settled", false))
    _settle_tier = str(sinfo.get("tier", ""))
    _settle_civ = int(sinfo.get("civ", -1))
    _settle_target = int(sinfo.get("target", 0))
    # Terrain gate + building pad: a settled village/city tile gets
    # a gently flattened pad (the preview's islands are locally
    # level), blended back to natural terrain before the tile edge
    # so neighbours still match seamlessly.
    _settle_pad_on = false
    if _settled and _civ < 0 and not height_override.is_valid():
        if _settle_terrain_ok(noise, origin):
            _settle_pad_on = true
            var pad_samples: Array = []
            var pad_centre := origin + Vector2(SIZE * 0.5, SIZE * 0.5)
            for off_v in [Vector2.ZERO, Vector2(28, 0), Vector2(-28, 0), Vector2(0, 28), Vector2(0, -28)]:
                var off2: Vector2 = off_v
                pad_samples.append(noise.height_at(pad_centre.x + off2.x, pad_centre.y + off2.y))
            pad_samples.sort()
            _settle_pad_h = maxf(float(pad_samples[2]), 1.6)
        else:
            _settled = false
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
            if _settle_pad_on:
                var dp := Vector2(wx - plaza_centre.x, wz - plaza_centre.y).length()
                if dp < SETTLE_PAD_BLEND_R:
                    var tp := clampf((SETTLE_PAD_BLEND_R - dp) / (SETTLE_PAD_BLEND_R - SETTLE_PAD_FLAT_R), 0.0, 1.0)
                    tp = tp * tp * (3.0 - 2.0 * tp)
                    h = lerpf(h, _settle_pad_h, tp)
            heights[zi * n + xi] = h
    _hgrid = heights
    _hcell = cell
    _build_mesh(heights, n, cell, noise, origin)
    _build_collision(heights, n, cell)
    if not height_override.is_valid():
        _scatter(noise, origin, near_player, with_env)


func _build_mesh(heights: PackedFloat32Array, n: int, cell: float, noise: SeaNoise = null, origin: Vector2 = Vector2.ZERO) -> void:
    var verts := PackedVector3Array()
    var normals := PackedVector3Array()
    var colors := PackedColorArray()
    var weights := PackedVector2Array()
    var indices := PackedInt32Array()
    verts.resize(n * n)
    normals.resize(n * n)
    colors.resize(n * n)
    weights.resize(n * n)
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
            var base_col: Color = _color_for_height(h, cm, maxf(absf(dhdx), absf(dhdz)), curv)
            var shade2: float = 0.72 + cvar * 0.56
            var warm2: float = (cvar - 0.5) * 0.12
            var scol := Color(
                minf(1.0, base_col.r * shade2 * (1.0 + warm2)),
                minf(1.0, base_col.g * shade2),
                minf(1.0, base_col.b * shade2 * (1.0 - warm2)))
            colors[idx] = scol.srgb_to_linear()
            var slope_h: float = Vector2(dhdx, dhdz).length()
            var sand_w: float = (1.0 - _sr2(0.0, 4.0, -h)) if h < 0.0 else (1.0 - _sr2(0.2, 2.2, h))
            var grass_w := 0.0
            if h >= 0.0:
                grass_w = _sr2(0.25, 0.55, cm) * (1.0 - _sr2(15.0, 32.0, h)) * (1.0 - sand_w) * (1.0 - _sr2(0.55, 0.9, slope_h))
            weights[idx] = Vector2(clampf(sand_w, 0.0, 1.0), clampf(grass_w, 0.0, 1.0))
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
    arr[Mesh.ARRAY_TEX_UV] = weights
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


func _build_house_interior(inst: Node3D, body: StaticBody3D, a: AABB, rng: RandomNumberGenerator, shell_idx: int = -1) -> void:
    var ins := Vector2(0.02, 0.03)
    var eaves_ratio := 0.62
    if shell_idx >= 0 and shell_idx < HOUSE_WALL_INSET.size():
        ins = HOUSE_WALL_INSET[shell_idx]
        eaves_ratio = float(HOUSE_EAVES_RATIO[shell_idx])
    var x0 := a.position.x + a.size.x * ins.x + 0.06
    var x1 := a.position.x + a.size.x * (1.0 - ins.x) - 0.06
    var z0 := a.position.z + a.size.z * ins.y + 0.06
    var z1 := a.position.z + a.size.z * (1.0 - ins.y) - 0.06
    var y0 := a.position.y
    var cx := (x0 + x1) * 0.5
    var cz := (z0 + z1) * 0.5
    # Stair strip along the left wall; switchback flights between
    # floors (web interiors go up to 12 stories; phone houses get
    # up to 4 floors with real walkable ramps).
    var stair_x1 := x0 + 2.0
    var eaves_y: float = y0 + a.size.y * eaves_ratio
    var floors_total := clampi(int(floor((eaves_y - y0) / FLOOR_H)) + 1, 1, 4)
    if (x1 - x0) < 5.5:
        floors_total = 1
    # Ground floor slab (visual; terrain collision is the floor).
    var floor_mi := MeshInstance3D.new()
    var fm := BoxMesh.new()
    fm.size = Vector3(x1 - x0, 0.12, z1 - z0)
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
        _build_house_interior(inst, body, _house_aabbs[scene_idx], rng, scene_idx)
    return inst


# ------------------------------------------------------------------
# Planned settlements (preview parity: settlement-layout.js,
# settlement-tiers.js, building-sizes.js). One settlement per
# SETTLE_CELL block on a hashed tile, laid out organically:
# warped road templates, two plazas, houses in continuous
# frontage rows along the roads, then a fill pass. All layout
# math is chunk-local around the tile centre; capitals reuse the
# same planner at tier "capital" around the flattened plaza.
# ------------------------------------------------------------------

static func _tier_cycles() -> Dictionary:
    return {
        "small-village": ["flat", "flat", "courtyard", "flat", "flat"],
        "medium-village": ["flat", "courtyard", "flat", "hall", "flat", "courtyard", "dome", "flat"],
        "large-village": ["flat", "courtyard", "hall", "flat", "tower", "manor", "flat", "dome", "courtyard", "hall"],
        "small-city": ["flat", "terrace", "courtyard", "hall", "terrace", "dome", "tower", "manor", "flat", "terrace", "hall"],
        "medium-city": ["terrace", "flat", "hall", "spire", "terrace", "courtyard", "terrace", "tower", "manor", "dome", "hall", "terrace"],
        "large-city": ["terrace", "spire", "terrace", "hall", "manor", "terrace", "tower", "dome", "terrace", "spire", "courtyard", "hall", "terrace", "manor"],
        "capital": ["spire", "manor", "terrace", "hall", "dome", "terrace", "spire", "manor", "tower", "terrace", "courtyard", "hall", "spire", "manor", "terrace", "dome"],
    }


static func _civ_tower_bias(civ: int) -> float:
    var biases := [0.30, 0.08, 0.18, 0.34, 0.12]
    return float(biases[clampi(civ, 0, 4)])


static func _type_base_dims(type: String) -> Array:
    # [wmin, wmax, dmin, dmax] raw ranges from the preview BASE_DIMS.
    match type:
        "tower":
            return [3.4, 4.4, 3.6, 4.8]
        "courtyard":
            return [4.6, 6.0, 4.0, 5.2]
        "dome":
            return [4.2, 5.4, 3.8, 5.0]
        "hall":
            return [5.8, 8.0, 4.2, 5.6]
        "terrace":
            return [5.4, 7.2, 3.6, 4.8]
        "spire":
            return [2.6, 3.4, 2.8, 3.7]
        "manor":
            return [6.4, 8.2, 5.4, 6.8]
        _:
            return [4.0, 5.6, 3.6, 5.0]


static func _shell_pool(type: String, civ: int) -> Array:
    # HOUSE_PATHS order: 0 sacred-hall, 1 sacred-lighthouse,
    # 2 demon-hall, 3 demon-tower, 4 magic-hall, 5 magic-manor,
    # 6 xianxia-hall, 7 xianxia-tower, 8 tech-lighthouse.
    var hall: int = int([0, 2, 4, 6, 0][clampi(civ, 0, 4)])
    match type:
        "tower":
            return [int([1, 3, 4, 7, 8][clampi(civ, 0, 4)])]
        "spire":
            return [int([1, 3, 1, 7, 8][clampi(civ, 0, 4)])]
        "manor":
            return [5] if civ == 2 else [hall]
        _:
            return [hall]


static func _road_templates() -> Array:
    # Raw preview templates (pre-warp, pre-scale): [width, points].
    return [
        [2.0, [Vector2(0, 0), Vector2(0, 28)]],
        [2.0, [Vector2(0, 0), Vector2(0, -28)]],
        [1.2, [Vector2(0, 0), Vector2(-20, 0)]],
        [1.2, [Vector2(0, 0), Vector2(20, 0)]],
        [0.85, [Vector2(0, 0), Vector2(-17, -17)]],
        [0.85, [Vector2(0, 0), Vector2(17, -17)]],
        [0.85, [Vector2(0, 0), Vector2(-17, 17)]],
        [0.85, [Vector2(0, 0), Vector2(17, 17)]],
        [0.75, [Vector2(-20, 0), Vector2(-17, -17), Vector2(-17, 17), Vector2(-20, 0)]],
        [0.75, [Vector2(20, 0), Vector2(17, -17), Vector2(17, 17), Vector2(20, 0)]],
    ]


static func _catmull_rom(p0: Vector2, p1: Vector2, p2: Vector2, p3: Vector2, t: float) -> Vector2:
    var t2 := t * t
    var t3 := t2 * t
    return 0.5 * ((2.0 * p1) + (-p0 + p2) * t + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2 + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3)


static func _smooth_path(points: Array, subdiv: int = 8) -> Array:
    var out: Array = []
    if points.size() < 2:
        return points.duplicate()
    for i in points.size() - 1:
        var p0: Vector2 = points[maxi(i - 1, 0)]
        var p1: Vector2 = points[i]
        var p2: Vector2 = points[i + 1]
        var p3: Vector2 = points[mini(i + 2, points.size() - 1)]
        for s in subdiv:
            out.append(_catmull_rom(p0, p1, p2, p3, float(s) / float(subdiv)))
    out.append(points[points.size() - 1])
    return out


static func _warp_point(p: Vector2, phase: float) -> Vector2:
    var infl: float = clampf((p.length() - 7.0) / 12.0, 0.0, 1.0)
    infl = infl * infl * (3.0 - 2.0 * infl)
    var x: float = p.x + sin(p.y * 0.13 + phase) * 0.65 * infl
    var z: float = p.y + cos(x * 0.12 - phase) * 0.55 * infl
    return Vector2(x, z)


static func _dist_to_segment(p: Vector2, a: Vector2, b: Vector2) -> float:
    var ab := b - a
    var denom := ab.length_squared()
    var t := 0.0
    if denom > 0.000001:
        t = clampf((p - a).dot(ab) / denom, 0.0, 1.0)
    return p.distance_to(a + ab * t)


static func _rects_overlap(c1: Vector2, hw1: float, hd1: float, ax1: Vector2, az1: Vector2, c2: Vector2, hw2: float, hd2: float, ax2: Vector2, az2: Vector2, gap: float) -> bool:
    var delta := c2 - c1
    var axes := [ax1, az1, ax2, az2]
    for axis_v in axes:
        var axis: Vector2 = axis_v
        var dist: float = absf(delta.dot(axis))
        var r1: float = hw1 * absf(axis.dot(ax1)) + hd1 * absf(axis.dot(az1))
        var r2: float = hw2 * absf(axis.dot(ax2)) + hd2 * absf(axis.dot(az2))
        if dist > r1 + r2 + gap:
            return false
    return true


static func _make_rect(centre: Vector2, w: float, d: float, yaw: float) -> Dictionary:
    var ax := Vector2(cos(yaw), -sin(yaw))
    var az := Vector2(sin(yaw), cos(yaw))
    var hw := w * 0.5
    var hd := d * 0.5
    return {"c": centre, "hw": hw, "hd": hd, "ax": ax, "az": az, "circ": sqrt(hw * hw + hd * hd)}


static func _path_sample(points: Array, cum: Array, dist: float) -> Dictionary:
    var total: float = float(cum[cum.size() - 1])
    var d: float = clampf(dist, 0.0, total)
    var i := 1
    while i < cum.size() - 1 and float(cum[i]) < d:
        i += 1
    var seg_len: float = float(cum[i]) - float(cum[i - 1])
    var t := 0.0
    if seg_len > 0.0001:
        t = (d - float(cum[i - 1])) / seg_len
    var a: Vector2 = points[i - 1]
    var b: Vector2 = points[i]
    var tangent := b - a
    if tangent.length_squared() < 0.000001:
        tangent = Vector2.RIGHT
    tangent = tangent.normalized()
    return {"p": a.lerp(b, t), "t": tangent}


static func _nearest_road_face(p: Vector2, ctx: Dictionary, centre: Vector2) -> Vector2:
    # Face the nearest street at right angles (segment-exact), so
    # fill houses line up with the road they front; deep blocks
    # turn toward the centre instead.
    var seg_a: Array = ctx["seg_a"]
    var seg_b: Array = ctx["seg_b"]
    var seg_mid: Array = ctx["seg_mid"]
    var best_d := 1.0e18
    var best_pt: Vector2 = centre
    var best_dir := Vector2.RIGHT
    for i in seg_a.size():
        var mid: Vector2 = seg_mid[i]
        if p.distance_squared_to(mid) > best_d + 400.0:
            continue
        var a: Vector2 = seg_a[i]
        var b: Vector2 = seg_b[i]
        var ab := b - a
        var denom := ab.length_squared()
        var t := 0.0
        if denom > 0.000001:
            t = clampf((p - a).dot(ab) / denom, 0.0, 1.0)
        var qp := a + ab * t
        var dd := p.distance_squared_to(qp)
        if dd < best_d:
            best_d = dd
            best_pt = qp
            best_dir = ab
    if best_d > 400.0 or best_dir.length_squared() < 0.000001:
        return (centre - p).normalized()
    var nrm := Vector2(-best_dir.y, best_dir.x).normalized()
    if (p - best_pt).dot(nrm) < 0.0:
        nrm = -nrm
    return -nrm

func _pick_building(rng: RandomNumberGenerator, tier: String, civ: int, counter: int, seed_tag: int) -> Dictionary:
    var cycles := _tier_cycles()
    var cycle: Array = cycles.get(tier, cycles["small-village"])
    var type: String = str(cycle[counter % cycle.size()])
    # Civilization tower bias: some flats become towers (preview
    # uses a hash of the building key, not an RNG draw).
    if type == "flat":
        var hb := float(_hash2(counter * 131 + 7, seed_tag + civ * 104729) % 1000) / 1000.0
        if hb < _civ_tower_bias(civ):
            type = "tower"
    var dims := _type_base_dims(type)
    # Size class roll (preview building-sizes.js).
    var roll := rng.randf()
    var mult := 1.0
    if roll < 0.06:
        mult = 1.75
    elif roll < 0.28:
        mult = 1.42
    elif roll < 0.45:
        mult = 0.96
    var w: float = rng.randf_range(float(dims[0]), float(dims[1])) * PLAN_SCALE * mult
    var d: float = rng.randf_range(float(dims[2]), float(dims[3])) * PLAN_SCALE * mult
    var pool := _shell_pool(type, civ)
    var shell: int = int(pool[rng.randi_range(0, pool.size() - 1)])
    var scale := 1.0
    var fw := w
    var fd := d
    if shell >= 0 and shell < _house_aabbs.size():
        var ab: AABB = _house_aabbs[shell]
        if ab.size.x > 0.1 and ab.size.z > 0.1:
            scale = sqrt((w / ab.size.x) * (d / ab.size.z))
            scale = clampf(scale, 0.65, 2.0)
            # Placement validates against the shell's ACTUAL scaled
            # footprint, so rows neither overlap nor gap oddly when
            # the shell's aspect differs from the type dims.
            fw = ab.size.x * scale
            fd = ab.size.z * scale
    return {"type": type, "w": w, "d": d, "fw": fw, "fd": fd, "shell": shell, "scale": scale}


func _settle_terrain_ok(noise: SeaNoise, origin: Vector2) -> bool:
    var c := origin + Vector2(SIZE * 0.5, SIZE * 0.5)
    var ok := 0
    var offs := [Vector2.ZERO, Vector2(28, 0), Vector2(-28, 0), Vector2(0, 28), Vector2(0, -28)]
    for off_v in offs:
        var off: Vector2 = off_v
        if noise.height_at(c.x + off.x, c.y + off.y) >= 1.4:
            ok += 1
    return ok >= 4


func _settle_ground(noise: SeaNoise, origin: Vector2, local: Vector2) -> float:
    var w := origin + local
    return _ground_h(w.x, w.y, noise.height_at(w.x, w.y))


func _settle_fits(noise: SeaNoise, origin: Vector2, centre: Vector2, w: float, d: float, yaw: float, ctx: Dictionary) -> bool:
    var ax := Vector2(cos(yaw), -sin(yaw))
    var az := Vector2(sin(yaw), cos(yaw))
    var hw := w * 0.5
    var hd := d * 0.5
    var corners := [
        centre + ax * hw + az * hd,
        centre - ax * hw + az * hd,
        centre + ax * hw - az * hd,
        centre - ax * hw - az * hd,
    ]
    var margin := 3.0
    for c_v in corners:
        var c: Vector2 = c_v
        if c.x < margin or c.x > SIZE - margin or c.y < margin or c.y > SIZE - margin:
            return false
    var circ: float = sqrt(hw * hw + hd * hd)
    # Plazas stay clear.
    var plazas: Array = ctx["plazas"]
    for pl_v in plazas:
        var pl: Dictionary = pl_v
        var pc: Vector2 = pl["c"]
        if centre.distance_to(pc) < float(pl["r"]) + circ + 0.17:
            return false
    # Roads: exact segment clearance for corners and centre.
    var seg_a: Array = ctx["seg_a"]
    var seg_b: Array = ctx["seg_b"]
    var seg_mid: Array = ctx["seg_mid"]
    var seg_hl: Array = ctx["seg_hl"]
    var seg_rh: Array = ctx["seg_rh"]
    for i in seg_a.size():
        var need: float = float(seg_rh[i]) + 0.26
        var mid: Vector2 = seg_mid[i]
        if centre.distance_to(mid) > circ + float(seg_hl[i]) + need:
            continue
        var a: Vector2 = seg_a[i]
        var b: Vector2 = seg_b[i]
        if _dist_to_segment(centre, a, b) < need:
            return false
        for c_v in corners:
            var c3: Vector2 = c_v
            if _dist_to_segment(c3, a, b) < need:
                return false
    # Footprint overlap (SAT) against placed buildings/obstacles.
    var rects: Array = ctx["rects"]
    for r_v in rects:
        var r: Dictionary = r_v
        var rc: Vector2 = r["c"]
        if centre.distance_to(rc) > circ + float(r["circ"]) + SETTLE_GAP:
            continue
        if _rects_overlap(centre, hw, hd, ax, az, rc, float(r["hw"]), float(r["hd"]), r["ax"], r["az"], SETTLE_GAP):
            return false
    # Land: centre and corners above water, limited height spread.
    var h_c := _settle_ground(noise, origin, centre)
    if h_c < 1.4:
        return false
    var hmin := h_c
    var hmax := h_c
    for c_v in corners:
        var c2: Vector2 = c_v
        var hh := _settle_ground(noise, origin, c2)
        if hh < 1.4:
            return false
        hmin = minf(hmin, hh)
        hmax = maxf(hmax, hh)
    if hmax - hmin >= 8.0:
        return false
    return true


func _accept_building(noise: SeaNoise, origin: Vector2, ctx: Dictionary, buildings: Array, centre: Vector2, pick: Dictionary, yaw: float) -> bool:
    var w: float = float(pick["fw"])
    var d: float = float(pick["fd"])
    if not _settle_fits(noise, origin, centre, w, d, yaw, ctx):
        return false
    var rects: Array = ctx["rects"]
    rects.append(_make_rect(centre, w, d, yaw))
    buildings.append({
        "p": centre, "yaw": yaw, "w": w, "d": d,
        "type": str(pick["type"]), "shell": int(pick["shell"]), "scale": float(pick["scale"]),
    })
    return true


func _plan_settlement(rng: RandomNumberGenerator, tier: String, civ: int, target: int, is_capital: bool, noise: SeaNoise, origin: Vector2) -> Dictionary:
    var centre := Vector2(SIZE * 0.5, SIZE * 0.5)
    var phase := rng.randf_range(0.0, TAU)
    var seed_tag := rng.randi_range(0, 1000000000)
    # Roads: warp the templates, scale, smooth, clip to the tile.
    var roads: Array = []
    var seg_a: Array = []
    var seg_b: Array = []
    var seg_mid: Array = []
    var seg_hl: Array = []
    var seg_rh: Array = []
    var path_pts_flat: Array = []
    for tpl_v in _road_templates():
        var tpl: Array = tpl_v
        var half_w: float = maxf(float(tpl[0]) * PLAN_SCALE * SETTLE_ROAD_W, 2.2) * 0.5
        var raw_pts: Array = tpl[1]
        var warped: Array = []
        for p_v in raw_pts:
            var p: Vector2 = p_v
            warped.append(_warp_point(p, phase) * PLAN_SCALE + centre)
        var smooth := _smooth_path(warped, 8)
        var clipped: Array = []
        for p_v in smooth:
            var p2: Vector2 = p_v
            if (p2 - centre).length() > 58.0 and not clipped.is_empty():
                break
            clipped.append(p2)
        if clipped.size() < 2:
            continue
        roads.append({"pts": clipped, "half": half_w})
        for pp in clipped:
            path_pts_flat.append(pp)
        for i in clipped.size() - 1:
            var a: Vector2 = clipped[i]
            var b: Vector2 = clipped[i + 1]
            seg_a.append(a)
            seg_b.append(b)
            seg_mid.append((a + b) * 0.5)
            seg_hl.append(a.distance_to(b) * 0.5)
            seg_rh.append(half_w)
    var plazas: Array = [
        {"c": centre, "r": 15.0 if is_capital else 4.2 * PLAN_SCALE},
        {"c": centre + Vector2(-10.0, 17.0) * PLAN_SCALE, "r": 2.2 * PLAN_SCALE},
    ]
    var rects: Array = []
    var ctx: Dictionary = {
        "plazas": plazas,
        "seg_a": seg_a, "seg_b": seg_b, "seg_mid": seg_mid, "seg_hl": seg_hl, "seg_rh": seg_rh,
        "rects": rects,
    }
    var buildings: Array = []
    # Pre-seeded obstacles: the capital landmark footprint, the
    # plaza treasure spot, and the four flat-probe pads on the
    # plaza axes (kept clear so the square reads open).
    if is_capital:
        rects.append(_make_rect(centre, 29.0, 29.0, 0.0))
        rects.append(_make_rect(Vector2(SIZE * 0.5 + 17.0, SIZE * 0.5 + 11.0), 3.0, 3.0, 0.0))
        rects.append(_make_rect(Vector2(SIZE * 0.5 + 20.0, SIZE * 0.5), 3.0, 3.0, 0.0))
        rects.append(_make_rect(Vector2(SIZE * 0.5 - 20.0, SIZE * 0.5), 3.0, 3.0, 0.0))
        rects.append(_make_rect(Vector2(SIZE * 0.5, SIZE * 0.5 + 20.0), 3.0, 3.0, 0.0))
        rects.append(_make_rect(Vector2(SIZE * 0.5, SIZE * 0.5 - 20.0), 3.0, 3.0, 0.0))
    # Plaza rings: golden-angle scan, fronts to the plaza centre.
    var ring_specs := [[0, 12], [1, 4]] if is_capital else [[0, 8], [1, 4]]
    for spec_v in ring_specs:
        var spec: Array = spec_v
        var plaza: Dictionary = plazas[int(spec[0])]
        var ring_count: int = int(spec[1])
        var pc: Vector2 = plaza["c"]
        var pr: float = float(plaza["r"])
        for i in ring_count * 24:
            if buildings.size() >= target:
                break
            var pick := _pick_building(rng, tier, civ, buildings.size(), seed_tag)
            var w: float = float(pick["fw"])
            var d: float = float(pick["fd"])
            var circ: float = sqrt(w * w + d * d) * 0.5
            var ang := float(i) * 2.399963
            var rr := pr + circ + 0.97
            var cpos := pc + Vector2(cos(ang), sin(ang)) * rr
            var face := (pc - cpos).normalized()
            var yaw := atan2(face.x, face.y)
            _accept_building(noise, origin, ctx, buildings, cpos, pick, yaw)
    # Frontage rows: continuous buildings along both sides of
    # every road; the cursor advances by each accepted width.
    for road_v in roads:
        if buildings.size() >= target:
            break
        var road: Dictionary = road_v
        var pts: Array = road["pts"]
        var half_w2: float = float(road["half"])
        var cum: Array = [0.0]
        for i in pts.size() - 1:
            var a2: Vector2 = pts[i]
            var b2: Vector2 = pts[i + 1]
            cum.append(float(cum[cum.size() - 1]) + a2.distance_to(b2))
        var total: float = float(cum[cum.size() - 1])
        for side_v in [-1.0, 1.0]:
            if buildings.size() >= target:
                break
            var side: float = float(side_v)
            var along := 4.0
            var guard := 0
            while along < total - 2.5 and guard < 90 and buildings.size() < target:
                guard += 1
                var sample := _path_sample(pts, cum, along)
                var sp: Vector2 = sample["p"]
                var st: Vector2 = sample["t"]
                var normal := Vector2(-st.y, st.x) * side
                var accepted := false
                for attempt in 8:
                    var pick2 := _pick_building(rng, tier, civ, buildings.size(), seed_tag)
                    var w2: float = float(pick2["fw"])
                    var d2: float = float(pick2["fd"])
                    var setback: float = (SETTLE_SETBACK + rng.randf_range(-0.2, 1.2)) * PLAN_SCALE
                    var cpos2 := sp + normal * (half_w2 + setback + d2 * 0.5)
                    var face2 := -normal
                    var yaw2 := atan2(face2.x, face2.y)
                    if _accept_building(noise, origin, ctx, buildings, cpos2, pick2, yaw2):
                        along += w2 + SETTLE_GAP
                        accepted = true
                        break
                if not accepted:
                    along += 1.2
    # Fill pass: scatter the remainder through the blocks between
    # roads, fronts turned to the nearest street.
    var fill_tries := 0
    var fill_max := target * 30
    while buildings.size() < target and fill_tries < fill_max:
        fill_tries += 1
        var ang2 := rng.randf_range(0.0, TAU)
        var fill_r := 56.0 if is_capital else SETTLE_PLAN_R
        var rad2 := fill_r * sqrt(rng.randf_range(0.0, 1.0))
        var cpos3 := centre + Vector2(cos(ang2), sin(ang2)) * rad2
        var pick3 := _pick_building(rng, tier, civ, buildings.size(), seed_tag)
        var face3 := _nearest_road_face(cpos3, ctx, centre)
        var yaw3 := atan2(face3.x, face3.y)
        _accept_building(noise, origin, ctx, buildings, cpos3, pick3, yaw3)
    return {"roads": roads, "buildings": buildings, "plazas": plazas}


func _add_plaza_disc(local_c: Vector2, r: float, noise: SeaNoise, origin: Vector2) -> void:
    var gy := _settle_ground(noise, origin, local_c)
    var disc := MeshInstance3D.new()
    disc.name = "PlazaDisc"
    var cm := CylinderMesh.new()
    cm.top_radius = r
    cm.bottom_radius = r
    cm.height = 0.22
    cm.radial_segments = 24
    cm.material = _plaza_mat
    disc.mesh = cm
    disc.position = Vector3(local_c.x, gy + 0.02, local_c.y)
    disc.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
    add_child(disc)


func _build_road_ribbon(noise: SeaNoise, origin: Vector2, pts: Array, half_w: float) -> ArrayMesh:
    var verts := PackedVector3Array()
    var normals := PackedVector3Array()
    var colors := PackedColorArray()
    var indices := PackedInt32Array()
    if pts.size() < 2:
        return null
    # Resample to <= 2 m so the ribbon hugs curves and slopes
    # instead of cutting chords through them.
    var cum: Array = [0.0]
    for i in pts.size() - 1:
        var pa: Vector2 = pts[i]
        var pb: Vector2 = pts[i + 1]
        cum.append(float(cum[cum.size() - 1]) + pa.distance_to(pb))
    var total: float = float(cum[cum.size() - 1])
    var steps: int = maxi(int(total / 2.0), 1)
    var edge_col := Color(0.47, 0.43, 0.36)
    var mid_col := Color(0.61, 0.55, 0.45)
    for s in steps + 1:
        var sample := _path_sample(pts, cum, total * float(s) / float(steps))
        var p: Vector2 = sample["p"]
        var tangent: Vector2 = sample["t"]
        var nrm := Vector2(-tangent.y, tangent.x)
        var left := p + nrm * half_w
        var right := p - nrm * half_w
        var hl := _settle_ground(noise, origin, left)
        var hr := _settle_ground(noise, origin, right)
        var hc := _settle_ground(noise, origin, p)
        verts.append(Vector3(left.x, hl + 0.08, left.y))
        verts.append(Vector3(p.x, hc + 0.13, p.y))
        verts.append(Vector3(right.x, hr + 0.08, right.y))
        var dhdx: float = (_settle_ground(noise, origin, p + Vector2(1.5, 0.0)) - _settle_ground(noise, origin, p - Vector2(1.5, 0.0))) / 3.0
        var dhdz: float = (_settle_ground(noise, origin, p + Vector2(0.0, 1.5)) - _settle_ground(noise, origin, p - Vector2(0.0, 1.5))) / 3.0
        var gn := Vector3(-dhdx, 1.0, -dhdz).normalized()
        normals.append(gn)
        normals.append(gn)
        normals.append(gn)
        colors.append(edge_col)
        colors.append(mid_col)
        colors.append(edge_col)
        if s > 0:
            var b0 := (s - 1) * 3
            indices.append(b0)
            indices.append(b0 + 1)
            indices.append(b0 + 3)
            indices.append(b0 + 1)
            indices.append(b0 + 4)
            indices.append(b0 + 3)
            indices.append(b0 + 1)
            indices.append(b0 + 2)
            indices.append(b0 + 4)
            indices.append(b0 + 2)
            indices.append(b0 + 5)
            indices.append(b0 + 4)
    var arrays := []
    arrays.resize(Mesh.ARRAY_MAX)
    arrays[Mesh.ARRAY_VERTEX] = verts
    arrays[Mesh.ARRAY_NORMAL] = normals
    arrays[Mesh.ARRAY_COLOR] = colors
    arrays[Mesh.ARRAY_INDEX] = indices
    var mesh := ArrayMesh.new()
    mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
    mesh.surface_set_material(0, _road_mat)
    return mesh

func _build_settlement(noise: SeaNoise, origin: Vector2, rng: RandomNumberGenerator, near_player: bool) -> void:
    var is_capital := _civ >= 0
    var tier := "capital" if is_capital else _settle_tier
    var civ: int = _civ if is_capital else _settle_civ
    var target: int = 54 if is_capital else _settle_target
    var prng := RandomNumberGenerator.new()
    prng.seed = absi((chunk_coord.x * 73856093) ^ (chunk_coord.y * 19349663) ^ 555111777)
    var plan := _plan_settlement(prng, tier, civ, target, is_capital, noise, origin)
    var centre := Vector2(SIZE * 0.5, SIZE * 0.5)
    # Road ribbons following the terrain (always for capitals, so
    # the distant city still reads; villages build near only).
    var roads: Array = plan["roads"]
    for road_v in roads:
        var road: Dictionary = road_v
        var pts: Array = road["pts"]
        var half_w: float = float(road["half"])
        var mesh := _build_road_ribbon(noise, origin, pts, half_w)
        if mesh == null:
            continue
        var mi := MeshInstance3D.new()
        mi.name = "CapitalRoad" if is_capital else "SettlementRoad"
        mi.mesh = mesh
        mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
        mi.add_to_group("capital_roads" if is_capital else "settlement_roads")
        add_child(mi)
    # Plaza discs: the pocket square always; the central rahba
    # only for villages (capitals have their great plaza disc).
    var pocket_c: Vector2 = centre + Vector2(-10.0, 17.0) * PLAN_SCALE
    _add_plaza_disc(pocket_c, 2.2 * PLAN_SCALE, noise, origin)
    if not is_capital:
        _add_plaza_disc(centre, 4.2 * PLAN_SCALE, noise, origin)
    if not near_player:
        return
    # Houses from the plan (shells carry collision + interiors).
    var buildings: Array = plan["buildings"]
    for b_v in buildings:
        var b: Dictionary = b_v
        var bp: Vector2 = b["p"]
        var byaw: float = float(b["yaw"])
        var gy := _settle_ground(noise, origin, bp)
        var face := Vector2(sin(byaw), cos(byaw))
        _place_house(int(b["shell"]), Vector3(bp.x, gy - 0.4, bp.y), face, float(b["scale"]), rng)
    # Villagers: capitals crowd the plaza; villages keep a few.
    var vcount := 10 if is_capital else (8 if target >= 30 else (6 if target >= 14 else 3))
    var vrad := 44.0 if is_capital else 34.0
    for vi in vcount:
        var va := rng.randf_range(0.0, TAU)
        var vr := rng.randf_range(10.0, vrad)
        var vp := centre + Vector2(cos(va), sin(va)) * vr
        var villager := Villager.new()
        villager.setup(self, Vector3(vp.x, 0.0, vp.y), 9.0, rng.randi_range(0, 1000000000))
        add_child(villager)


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

    # Roads, frontage houses and villagers come from the planned
    # settlement layout (_build_settlement). The treasure chest
    # stays by the plaza edge.
    if near_player:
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
        # Snow is shader-side now (terrain.gdshader), as in the preview.
    var shade: float = 1.0 - clampf(curvature * 0.5, -0.22, 0.22)
    return Color(clampf(target.r * shade, 0.0, 1.0), clampf(target.g * shade, 0.0, 1.0), clampf(target.b * shade, 0.0, 1.0))


func _ground_h(wx: float, wz: float, natural_h: float) -> float:
    var origin := Vector2(chunk_coord.x * SIZE, chunk_coord.y * SIZE)
    var d := Vector2(wx - origin.x - SIZE * 0.5, wz - origin.y - SIZE * 0.5).length()
    if _civ >= 0 and d < PLAZA_BLEND_R:
        var t := clampf((PLAZA_BLEND_R - d) / (PLAZA_BLEND_R - PLAZA_FLAT_R), 0.0, 1.0)
        t = t * t * (3.0 - 2.0 * t)
        return lerpf(natural_h, PLAZA_HEIGHT, t)
    if _settle_pad_on and d < SETTLE_PAD_BLEND_R:
        var t2 := clampf((SETTLE_PAD_BLEND_R - d) / (SETTLE_PAD_BLEND_R - SETTLE_PAD_FLAT_R), 0.0, 1.0)
        t2 = t2 * t2 * (3.0 - 2.0 * t2)
        return lerpf(natural_h, _settle_pad_h, t2)
    return natural_h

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
        canopy.mesh = _broadleaf_mesh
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


func _scatter(noise: SeaNoise, origin: Vector2, near_player: bool, with_env: bool) -> void:
    var rng := RandomNumberGenerator.new()
    var seed_basis: int = (chunk_coord.x * 73856093) ^ (chunk_coord.y * 19349663) ^ 987643210
    rng.seed = absi(seed_basis)

    # Planned settlement (preview parity): hash-decided villages
    # and cities get the organic road/plaza/frontage layout on a
    # flattened pad (terrain gate applied in build()). Capitals
    # always build (roads even when far).
    if _settled and not _house_scenes.is_empty() and (near_player or _civ >= 0):
        _build_settlement(noise, origin, rng, near_player)

    # Vegetation & props (preview Environment.js): species trees,
    # shrubs, grass, rocks and outcrops inside the env band.
    if with_env:
        _scatter_nature(noise, origin, rng)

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


func _scatter_nature(noise: SeaNoise, origin: Vector2, rng: RandomNumberGenerator) -> void:
    # Trees in three species, placed by the preview's gates
    # (height, slope, moisture, spacing, species roll), instanced.
    var placed_trees: Array[Vector2] = []
    var trunks: Array[Transform3D] = []
    var conifers: Array[Transform3D] = []
    var broadleafs: Array[Transform3D] = []
    var palms: Array[Transform3D] = []
    var ttries := 0
    while ttries < 36:
        ttries += 1
        var pt := Vector2(rng.randf_range(2.0, SIZE - 2.0), rng.randf_range(2.0, SIZE - 2.0))
        var wt := origin + pt
        var ht: float = _ground_h(wt.x, wt.y, noise.height_at(wt.x, wt.y))
        if ht < 2.2 or ht > 1000.0:
            continue
        var slope_t: float = noise.slope_at(wt.x, wt.y)
        if slope_t > 0.72:
            continue
        var moist_t: float = noise.moisture_at(wt.x, wt.y)
        if moist_t < 0.16:
            continue
        if _settled and (pt - Vector2(SIZE * 0.5, SIZE * 0.5)).length() < 54.0:
            continue
        var spaced_t := true
        for qt in placed_trees:
            if qt.distance_to(pt) < 2.1:
                spaced_t = false
                break
        if not spaced_t:
            continue
        var roll_t: float = rng.randf()
        var species_t := 0
        if ht < 11.0 and moist_t < 0.46 and roll_t < 0.42:
            species_t = 2
        elif (ht > 10.0 or moist_t > 0.56) and roll_t < 0.72:
            species_t = 1
        if species_t == 2 and (ht > 14.0 or slope_t > 0.42):
            continue
        placed_trees.append(pt)
        var sc_t: float = 0.72 + rng.randf() * 0.72
        var sy_t: float = sc_t * (0.88 + rng.randf() * 0.28)
        if species_t == 2:
            sy_t *= 1.3
        var basis_t := Basis(Vector3.UP, rng.randf_range(0.0, TAU)).scaled(Vector3(sc_t, sy_t, sc_t))
        var xf_t := Transform3D(basis_t, Vector3(pt.x, ht - 0.1, pt.y))
        trunks.append(xf_t)
        if species_t == 1:
            conifers.append(xf_t)
        elif species_t == 2:
            palms.append(xf_t)
        else:
            broadleafs.append(xf_t)
    if not trunks.is_empty():
        _add_multimesh(_trunk_mesh, trunks, Vector3(0.0, 1.15, 0.0), true)
    if not conifers.is_empty():
        _add_multimesh(_conifer_mesh, conifers, Vector3(0.0, 3.55, 0.0), true)
    if not broadleafs.is_empty():
        _add_multimesh(_broadleaf_mesh, broadleafs, Vector3(0.0, 3.55, 0.0), true)
    if not palms.is_empty():
        _add_multimesh(_palm_mesh, palms, Vector3(0.0, 3.55, 0.0), true)

    # Shrubs.
    var placed_shrubs: Array[Vector2] = []
    var shrubs: Array[Transform3D] = []
    var stries := 0
    while stries < 28:
        stries += 1
        var ps := Vector2(rng.randf_range(2.0, SIZE - 2.0), rng.randf_range(2.0, SIZE - 2.0))
        var ws := origin + ps
        var hs: float = _ground_h(ws.x, ws.y, noise.height_at(ws.x, ws.y))
        if hs < 1.0 or hs > 1000.0 or noise.slope_at(ws.x, ws.y) > 0.9:
            continue
        if _settled and (ps - Vector2(SIZE * 0.5, SIZE * 0.5)).length() < 52.0:
            continue
        var spaced_s := true
        for qs in placed_shrubs:
            if qs.distance_to(ps) < 1.3:
                spaced_s = false
                break
        if not spaced_s:
            continue
        placed_shrubs.append(ps)
        var sc_s: float = 0.6 + rng.randf() * 0.7
        var basis_s := Basis(Vector3.UP, rng.randf_range(0.0, TAU)).scaled(Vector3(sc_s, sc_s * (0.8 + rng.randf() * 0.3), sc_s))
        shrubs.append(Transform3D(basis_s, Vector3(ps.x, hs - 0.05, ps.y)))
    if not shrubs.is_empty():
        _add_multimesh(_shrub_mesh, shrubs, Vector3.ZERO)

    # Grass tufts (preview parity: Environment.js 'grass' --
    # 52 candidates, land & height >= 0.8, slope <= 0.72, 18%
    # random rejection, no spacing, scale 0.5-1.35 with Y
    # stretch 0.75-1.25, per-instance tint factor 0.72-1.28).
    var grasses: Array[Transform3D] = []
    var grass_colors: Array[Color] = []
    var gtries := 0
    while gtries < 52:
        gtries += 1
        var pg := Vector2(rng.randf_range(1.0, SIZE - 1.0), rng.randf_range(1.0, SIZE - 1.0))
        var wg := origin + pg
        var hg: float = _ground_h(wg.x, wg.y, noise.height_at(wg.x, wg.y))
        if hg < 0.8 or hg > 1000.0 or noise.slope_at(wg.x, wg.y) > 0.72 or rng.randf() < 0.18:
            continue
        var sc_g: float = 0.5 + rng.randf() * 0.85
        var basis_g := Basis(Vector3.UP, rng.randf_range(0.0, TAU)).scaled(Vector3(sc_g, sc_g * (0.75 + rng.randf() * 0.5), sc_g))
        grasses.append(Transform3D(basis_g, Vector3(pg.x, hg, pg.y)))
        var gf: float = 0.72 + rng.randf() * 0.56
        grass_colors.append(Color(gf, gf, gf))
    if not grasses.is_empty():
        _add_multimesh(_grass_tuft_mesh, grasses, Vector3.ZERO, false, grass_colors)

    # Rocks.
    var rocks: Array[Transform3D] = []
    var rtries := 0
    while rtries < 24:
        rtries += 1
        var pr := Vector2(rng.randf_range(2.0, SIZE - 2.0), rng.randf_range(2.0, SIZE - 2.0))
        var wr := origin + pr
        var hr: float = _ground_h(wr.x, wr.y, noise.height_at(wr.x, wr.y))
        if hr < -0.5 or hr > 1000.0 or noise.slope_at(wr.x, wr.y) > 1.3:
            continue
        if _settled and (pr - Vector2(SIZE * 0.5, SIZE * 0.5)).length() < 52.0:
            continue
        var sc_r: float = 0.5 + rng.randf() * 1.5
        var basis_r := Basis(Vector3.UP, rng.randf_range(0.0, TAU)).scaled(Vector3(sc_r * (0.8 + rng.randf() * 0.5), sc_r * 0.62, sc_r * (0.8 + rng.randf() * 0.5)))
        rocks.append(Transform3D(basis_r, Vector3(pr.x, hr - 0.15 * sc_r, pr.y)))
    if not rocks.is_empty():
        _add_multimesh(_rock_mesh, rocks, Vector3.ZERO, true)

    # Outcrops on high or steep ground.
    var outcrops: Array[Transform3D] = []
    var otries := 0
    while otries < 60:
        otries += 1
        var po := Vector2(rng.randf_range(2.0, SIZE - 2.0), rng.randf_range(2.0, SIZE - 2.0))
        var wo := origin + po
        var ho: float = _ground_h(wo.x, wo.y, noise.height_at(wo.x, wo.y))
        var slope_o: float = noise.slope_at(wo.x, wo.y)
        if ho < 18.0 and slope_o <= 0.45:
            continue
        if ho > 1000.0:
            continue
        if _settled and (po - Vector2(SIZE * 0.5, SIZE * 0.5)).length() < 52.0:
            continue
        var sc_o: float = 1.2 + rng.randf() * 2.0
        var basis_o := Basis(Vector3.UP, rng.randf_range(0.0, TAU)).scaled(Vector3(sc_o * (0.8 + rng.randf() * 0.5), sc_o * 0.7, sc_o * (0.8 + rng.randf() * 0.5)))
        outcrops.append(Transform3D(basis_o, Vector3(po.x, ho - 0.3, po.y)))
    if not outcrops.is_empty():
        _add_multimesh(_rock_mesh, outcrops, Vector3.ZERO, true)


func _add_multimesh(mesh: Mesh, xforms: Array[Transform3D], local_offset: Vector3, cast_shadow: bool = false, colors: Array = []) -> void:
    var mm := MultiMesh.new()
    mm.transform_format = MultiMesh.TRANSFORM_3D
    if not colors.is_empty():
        mm.use_colors = true
    mm.mesh = mesh
    mm.instance_count = xforms.size()
    for i in xforms.size():
        mm.set_instance_transform(i, xforms[i].translated_local(local_offset))
        if not colors.is_empty():
            mm.set_instance_color(i, colors[i])
    var mmi := MultiMeshInstance3D.new()
    mmi.multimesh = mm
    mmi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON if cast_shadow else GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
    add_child(mmi)
