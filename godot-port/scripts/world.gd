extends Node3D
## Infinite Seaworld (mobile, Godot): streams 128 m terrain chunks
## around the player over an endless shader ocean, with a day/night
## sun cycle. The starting neighbourhood is generated synchronously
## so the player never falls through the world on the first frame;
## afterwards at most ~6 ms of chunk building happens per frame.

const OceanShader := preload("res://assets/ocean.gdshader")

const RENDER_RADIUS := 4
const DAY_LENGTH := 1800.0
const WATER_Y := 0.0

var noise: SeaNoise
var player: CharacterBody3D

var _chunks: Dictionary = {}
var _sun: DirectionalLight3D
var _env: Environment
var _ocean: MeshInstance3D
var _hud_label: Label
var _underwater: ColorRect
var _tc: TouchControls
var _hud_timer := 0.0
var _day_t := 0.22


func _ready() -> void:
    noise = SeaNoise.new()
    TerrainChunk.preload_assets()
    _setup_environment()
    _setup_ocean()
    _setup_player()
    _setup_hud()
    _stream(true)


func _setup_environment() -> void:
    var we := WorldEnvironment.new()
    _env = Environment.new()
    var sky_mat := ProceduralSkyMaterial.new()
    sky_mat.sky_top_color = Color(0.25, 0.50, 0.85)
    sky_mat.sky_horizon_color = Color(0.65, 0.80, 0.95)
    sky_mat.ground_bottom_color = Color(0.05, 0.15, 0.25)
    sky_mat.ground_horizon_color = Color(0.65, 0.80, 0.95)
    var sky := Sky.new()
    sky.sky_material = sky_mat
    _env.background_mode = Environment.BG_SKY
    _env.sky = sky
    _env.ambient_light_source = Environment.AMBIENT_SOURCE_SKY
    _env.reflected_light_source = Environment.REFLECTION_SOURCE_SKY
    _env.tonemap_mode = Environment.TONE_MAPPER_ACES
    _env.ambient_light_energy = 0.45
    _env.fog_enabled = true
    _env.fog_light_color = Color(0.65, 0.80, 0.95)
    _env.fog_density = 0.0030
    _env.fog_sky_affect = 0.6
    we.environment = _env
    add_child(we)

    _sun = DirectionalLight3D.new()
    _sun.shadow_enabled = true
    _sun.directional_shadow_max_distance = 180.0
    _sun.light_energy = 1.1
    add_child(_sun)


func _setup_ocean() -> void:
    _ocean = MeshInstance3D.new()
    var plane := PlaneMesh.new()
    plane.size = Vector2(3000.0, 3000.0)
    plane.subdivide_width = 24
    plane.subdivide_depth = 24
    var mat := ShaderMaterial.new()
    mat.shader = OceanShader
    plane.material = mat
    _ocean.mesh = plane
    _ocean.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
    add_child(_ocean)


func _setup_player() -> void:
    var scene := load("res://scenes/player.tscn") as PackedScene
    player = scene.instantiate() as CharacterBody3D
    player.set("noise", noise)
    player.global_position = _find_spawn()
    add_child(player)


func _find_spawn() -> Vector3:
    for step in range(6000):
        var ang: float = float(step) * 2.39996
        var r: float = 8.0 + float(step) * 2.0
        var x: float = cos(ang) * r
        var z: float = sin(ang) * r
        var h: float = noise.height_at(x, z)
        if h > 2.0 and h < 18.0 and noise.slope_at(x, z) < 0.5:
            return Vector3(x, h + 1.0, z)
    return Vector3(0.0, 30.0, 0.0)


func _setup_hud() -> void:
    var layer := CanvasLayer.new()
    add_child(layer)

    _underwater = ColorRect.new()
    _underwater.color = Color(0.04, 0.20, 0.40, 0.35)
    _underwater.mouse_filter = Control.MOUSE_FILTER_IGNORE
    _underwater.set_anchors_preset(Control.PRESET_FULL_RECT)
    _underwater.visible = false
    layer.add_child(_underwater)

    _tc = TouchControls.new()
    layer.add_child(_tc)

    _hud_label = Label.new()
    _hud_label.position = Vector2(16, 12)
    _hud_label.add_theme_font_size_override("font_size", 22)
    _hud_label.add_theme_color_override("font_color", Color(1.0, 1.0, 1.0, 0.92))
    _hud_label.add_theme_color_override("font_shadow_color", Color(0.0, 0.0, 0.0, 0.55))
    _hud_label.add_theme_constant_override("shadow_offset_x", 2)
    _hud_label.add_theme_constant_override("shadow_offset_y", 2)
    layer.add_child(_hud_label)


func _process(delta: float) -> void:
    _day_t = fmod(_day_t + delta / DAY_LENGTH, 1.0)
    _update_sun()
    _stream(false)
    if player != null:
        var p := player.global_position
        _ocean.global_position = Vector3(snappedf(p.x, 8.0), WATER_Y, snappedf(p.z, 8.0))
    _hud_timer -= delta
    if _hud_timer <= 0.0:
        _hud_timer = 0.2
        _update_hud()


func _update_sun() -> void:
    var elev: float = sin(_day_t * TAU)
    _sun.rotation_degrees = Vector3(clampf(-elev * 78.0, -85.0, 10.0), 35.0, 0.0)
    var day: float = clampf(elev * 3.0 + 0.25, 0.06, 1.0)
    _sun.light_energy = 1.15 * day
    var warm: float = clampf(1.0 - absf(elev) * 2.2, 0.0, 0.85)
    _sun.light_color = Color(1.0, 0.95, 0.88).lerp(Color(1.0, 0.55, 0.30), warm)
    _env.fog_light_color = Color(0.05, 0.08, 0.14).lerp(Color(0.65, 0.80, 0.95), day)


func _stream(force: bool) -> void:
    if player == null:
        return
    var center := Vector2i(
        int(floor(player.global_position.x / TerrainChunk.SIZE)),
        int(floor(player.global_position.z / TerrainChunk.SIZE)))
    var deadline: int = Time.get_ticks_msec() + (150 if force else 8)
    for ring in range(RENDER_RADIUS + 1):
        for dz in range(-ring, ring + 1):
            for dx in range(-ring, ring + 1):
                if maxi(absi(dx), absi(dz)) != ring:
                    continue
                var c := center + Vector2i(dx, dz)
                if _chunks.has(c):
                    continue
                var must := force and ring <= 2
                if not must and Time.get_ticks_msec() >= deadline:
                    _unload_far(center)
                    return
                var chunk := TerrainChunk.new()
                chunk.build(c, noise, Callable(), maxi(absi(dx), absi(dz)) <= 1)
                add_child(chunk)
                _chunks[c] = chunk
    _unload_far(center)


func _unload_far(center: Vector2i) -> void:
    var far: Array = []
    for key in _chunks.keys():
        var cc: Vector2i = key
        if absi(cc.x - center.x) > RENDER_RADIUS + 1 or absi(cc.y - center.y) > RENDER_RADIUS + 1:
            far.append(key)
    for key in far:
        (_chunks[key] as Node).queue_free()
        _chunks.erase(key)


func _update_hud() -> void:
    if player == null:
        return
    var p := player.global_position
    var h: float = noise.height_at(p.x, p.z)
    var m: int = int(player.get("mode"))
    var mode_name := "walk"
    if m == 1:
        mode_name = "swim"
    elif m == 2:
        mode_name = "fly"
    _hud_label.text = "Infinite Seaworld\npos %.0f, %.0f   ground %.0f m   %s   %d fps" % [
        p.x, p.z, h, mode_name, Engine.get_frames_per_second()]
    if bool(player.get("sprinting")):
        mode_name += " run"
    _tc.set_mode_label(m == 2)
    _underwater.visible = p.y + 1.2 < WATER_Y
