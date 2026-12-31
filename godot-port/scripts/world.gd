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
const SAVE_PATH := "user://seaworld_save.cfg"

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
var _total_days := 2.0
var _storm_t := 0.0
var _save_timer := 10.0
var _treasure_timer := 0.0
var treasures_collected := 0
var _moon: MeshInstance3D
var _moon_mat: StandardMaterial3D
var _world_map: WorldMap


func _ready() -> void:
    noise = SeaNoise.new()
    TerrainChunk.preload_assets()
    _setup_environment()
    _setup_moon()
    _setup_ocean()
    _setup_player()
    _setup_hud()
    _load_game()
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
    _world_map = WorldMap.new()
    _world_map.noise = noise
    _world_map.player = player
    layer.add_child(_world_map)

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
    _total_days += delta / DAY_LENGTH
    _update_sun()
    _storm_t += delta
    _env.fog_density = 0.0030 * (1.0 + 0.18 * sin(_storm_t * 0.11) + 0.12 * sin(_storm_t * 0.043 + 1.7))
    _save_timer -= delta
    if _save_timer <= 0.0:
        _save_timer = 10.0
        _save_game()
    _treasure_timer -= delta
    if _treasure_timer <= 0.0:
        _treasure_timer = 0.4
        _check_treasures()
    if _tc != null and _tc.consume_map_toggle():
        _world_map.visible = not _world_map.visible
        if _world_map.visible:
            _world_map.refresh()
    _stream(false)
    if player != null:
        var p := player.global_position
        _ocean.global_position = Vector3(snappedf(p.x, 8.0), WATER_Y, snappedf(p.z, 8.0))
    _hud_timer -= delta
    if _hud_timer <= 0.0:
        _hud_timer = 0.2
        _update_hud()


func _update_sun() -> void:
    var elev: float = sin(_day_t * TAU) * (1.0 + 0.3 * sin(fmod(_total_days / 16.0, 1.0) * TAU))
    _sun.rotation_degrees = Vector3(clampf(-elev * 78.0, -85.0, 10.0), 35.0, 0.0)
    var day: float = clampf(elev * 3.0 + 0.25, 0.06, 1.0)
    _sun.light_energy = 1.15 * day
    var warm: float = clampf(1.0 - absf(elev) * 2.2, 0.0, 0.85)
    _sun.light_color = Color(1.0, 0.95, 0.88).lerp(Color(1.0, 0.55, 0.30), warm)
    _env.fog_light_color = Color(0.05, 0.08, 0.14).lerp(Color(0.65, 0.80, 0.95), day)
    if _moon != null:
        var base_pos: Vector3 = player.global_position if player != null else Vector3.ZERO
        var m_elev: float = asin(clampf(-sin(_day_t * TAU), -1.0, 1.0)) * 0.75
        var maz := deg_to_rad(215.0)
        var mdir := Vector3(sin(maz) * cos(m_elev), sin(m_elev), cos(maz) * cos(m_elev))
        _moon.global_position = base_pos + mdir * 2800.0
        _moon.visible = mdir.y > -0.04
        var phase: float = fmod(_total_days, 29.53) / 29.53
        var bright: float = 0.35 + 0.65 * (0.5 - 0.5 * cos(phase * TAU))
        _moon_mat.albedo_color = Color(0.85 * bright, 0.88 * bright, 0.96 * bright)


func _setup_moon() -> void:
    _moon_mat = StandardMaterial3D.new()
    _moon_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
    _moon_mat.albedo_color = Color(0.85, 0.88, 0.95)
    _moon_mat.disable_fog = true
    var sm := SphereMesh.new()
    sm.radius = 130.0
    sm.height = 260.0
    sm.radial_segments = 24
    sm.rings = 16
    sm.material = _moon_mat
    _moon = MeshInstance3D.new()
    _moon.name = "Moon"
    _moon.mesh = sm
    _moon.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
    add_child(_moon)


func _season_name() -> String:
    var names := ["ربيع", "صيف", "خريف", "شتاء"]
    var s01 := fmod(_total_days / 16.0, 1.0)
    return names[int(s01 * 4.0) % 4]


func _save_game() -> void:
    if player == null:
        return
    var cfg := ConfigFile.new()
    cfg.set_value("player", "pos", player.global_position)
    cfg.set_value("player", "yaw", player.get("_yaw"))
    cfg.set_value("player", "pitch", player.get("_pitch"))
    cfg.set_value("player", "mode", int(player.get("mode")))
    cfg.set_value("world", "day_t", _day_t)
    cfg.set_value("world", "total_days", _total_days)
    cfg.set_value("world", "treasures", treasures_collected)
    cfg.save(SAVE_PATH)


func _load_game() -> void:
    var cfg := ConfigFile.new()
    if cfg.load(SAVE_PATH) != OK:
        return
    if not cfg.has_section_key("player", "pos"):
        return
    var pos: Vector3 = cfg.get_value("player", "pos")
    var gh: float = noise.height_at(pos.x, pos.z)
    if pos.y < gh + 0.5:
        pos.y = gh + 1.0
    player.global_position = pos
    player.set("_yaw", float(cfg.get_value("player", "yaw", 0.0)))
    player.set("_pitch", float(cfg.get_value("player", "pitch", -0.3)))
    player.set("mode", int(cfg.get_value("player", "mode", 0)))
    _day_t = float(cfg.get_value("world", "day_t", _day_t))
    _total_days = float(cfg.get_value("world", "total_days", _total_days))
    treasures_collected = int(cfg.get_value("world", "treasures", 0))


func _check_treasures() -> void:
    if player == null:
        return
    var pp := player.global_position
    for t in get_tree().get_nodes_in_group("treasures"):
        var tn := t as Node3D
        if tn.global_position.distance_to(pp) < 2.3:
            treasures_collected += 1
            tn.queue_free()


func _notification(what: int) -> void:
    if what == NOTIFICATION_APPLICATION_PAUSED:
        _save_game()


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
    mode_name += " " + _season_name()
    if treasures_collected > 0:
        mode_name += " treasures:%d" % treasures_collected
    _tc.set_mode_label(m == 2)
    _underwater.visible = p.y + 1.2 < WATER_Y
