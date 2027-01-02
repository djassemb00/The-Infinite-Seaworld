extends Node3D
## Infinite Seaworld (mobile, Godot): streams 128 m terrain chunks
## around the player over an endless shader ocean, with a day/night
## sun cycle. The starting neighbourhood is generated synchronously
## so the player never falls through the world on the first frame;
## afterwards at most ~6 ms of chunk building happens per frame.

const OceanShader := preload("res://assets/ocean.gdshader")
const SkyShader := preload("res://assets/sky.gdshader")

const RENDER_RADIUS := 4
const DAY_LENGTH := 1800.0
const WATER_Y := 0.0
const SAVE_PATH := "user://seaworld_save.cfg"
const DEPTH_SIZE := 128
const DEPTH_RANGE := 768.0
const DEPTH_UPDATE_DIST := 40.0
const YEAR_DAYS := 16.0
const SYNODIC_DAYS := 29.530589
const DRACONIC_DAYS := 27.21222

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
var _moon_mat: ShaderMaterial
var _world_map: WorldMap
var _ocean_mat: ShaderMaterial
var _depth_image: Image
var _depth_texture: ImageTexture
var _depth_center := Vector2(1.0e18, 1.0e18)
var _depth_enabled_cached := false
var _underwater_amt := 0.0
var _sun_dir := Vector3(0.45, 0.78, 0.35).normalized()
var _sun_color := Color(1.0, 0.88, 0.64)
var _day_factor := 1.0
var _sim_time := 0.0
var _season01 := 0.0
var _wind_dir2 := Vector2(0.865, -0.501)
var _wind_speed_ms := 5.0
var _wind_speed01 := 0.5
var _wave_amp_now := 1.0
var _wind_seed_base := 0
var _wind_seed_gust := 0
var _cloud_cover := 0.35
var _cloud_offset := Vector2.ZERO
var _temp_sea := 17.0
var _dn_day := 1.0
var _dn_night := 0.0
var _dn_dusk := 0.0
var _dn_eclipse := 0.0
var _sun_vec := Vector3(0.45, 0.78, 0.35)
var _moon_vec := Vector3(-0.45, -0.78, -0.35)
var _moon_illum := 0.0
var _sky_col := Color(0.66, 0.79, 0.83)
var _sun_col_s := Color(1.0, 0.95, 0.88)
var _cloud_lit_col := Color(0.96, 0.97, 0.98)
var _sky_mat: ShaderMaterial
var _bounce: DirectionalLight3D
var _stars: MultiMeshInstance3D
var _stars_mat: StandardMaterial3D
var _puffs: Array = []
var _depth_data := PackedByteArray()
var _depth_fill_active := false
var _depth_fill_row := 0
var _depth_fill_center := Vector2.ZERO


func _ready() -> void:
    noise = SeaNoise.new()
    _wind_seed_base = SeaNoise.noise_seed_for("wind")
    _wind_seed_gust = SeaNoise.noise_seed_for("wind:gust")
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
    _sky_mat = ShaderMaterial.new()
    _sky_mat.shader = SkyShader
    var sky := Sky.new()
    sky.sky_material = _sky_mat
    _env.background_mode = Environment.BG_SKY
    _env.sky = sky
    _env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
    _env.reflected_light_source = Environment.REFLECTION_SOURCE_DISABLED
    _env.tonemap_mode = Environment.TONE_MAPPER_ACES
    _env.ambient_light_color = Color(0.62, 0.72, 0.82)
    _env.ambient_light_energy = 1.1
    _env.fog_enabled = true
    _env.fog_light_color = Color(0.65, 0.80, 0.95)
    _env.fog_density = 0.0016
    _env.fog_sky_affect = 0.6
    we.environment = _env
    add_child(we)

    _sun = DirectionalLight3D.new()
    _sun.shadow_enabled = true
    _sun.directional_shadow_max_distance = 240.0  # perf: casters past ~240 m sit in fog
    _sun.light_energy = 1.1
    add_child(_sun)

    _bounce = DirectionalLight3D.new()
    _bounce.shadow_enabled = false
    _bounce.light_energy = 0.0
    add_child(_bounce)
    _bounce.global_transform = Transform3D(Basis.looking_at(Vector3(-70.0, -45.0, 55.0).normalized()), Vector3.ZERO)
    _setup_stars()
    _setup_puffs()


func _setup_ocean() -> void:
    _ocean = MeshInstance3D.new()
    var plane := PlaneMesh.new()
    plane.size = Vector2(3200.0, 3200.0)
    plane.subdivide_width = 192
    plane.subdivide_depth = 192
    var mat := ShaderMaterial.new()
    mat.shader = OceanShader
    plane.material = mat
    _ocean_mat = mat
    _depth_image = Image.create(DEPTH_SIZE, DEPTH_SIZE, false, Image.FORMAT_RGBA8)
    _depth_texture = ImageTexture.create_from_image(_depth_image)
    _ocean_mat.set_shader_parameter("terrain_height", _depth_texture)
    _ocean_mat.set_shader_parameter("depth_enabled", 0.0)
    var water_n := TerrainChunk.load_baked_texture("water_normal.dat")
    if water_n != null:
        _ocean_mat.set_shader_parameter("water_normal", water_n)
        _ocean_mat.set_shader_parameter("water_normal_enabled", 1.0)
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
    _sim_time += delta
    _storm_t += delta
    _season01 = fmod(_total_days / YEAR_DAYS, 1.0)
    _sample_wind()
    _cloud_cover = _sample_sky_weather(_sim_time, _wind_speed_ms)
    _cloud_offset += _wind_dir2 * _wind_speed_ms * delta * 0.9
    _temp_sea = _sample_temperature(_season01, _day_t, player.global_position.y if player != null else 0.0, _cloud_cover, _sun_elevation())
    _update_sun()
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
        var uw_target := 1.0 if p.y + 1.2 < WATER_Y else 0.0
        _underwater_amt = move_toward(_underwater_amt, uw_target, delta * 2.5)
        if absf(p.y) <= 100.0:
            if not _depth_fill_active and (not _depth_enabled_cached or Vector2(p.x, p.z).distance_to(_depth_center) > DEPTH_UPDATE_DIST):
                _begin_depth_fill()
            _fill_depth_rows(3000)
        elif _depth_enabled_cached:
            _depth_enabled_cached = false
            if _ocean_mat != null:
                _ocean_mat.set_shader_parameter("depth_enabled", 0.0)
        _sync_ocean_uniforms()
        _sync_sky_follow(p)
        player.set("wave_dir", _wind_dir2)
        player.set("wind_speed01", _wind_speed01)
        player.set("wave_amp", _wave_amp_now)
        player.set("wind_speed_ms", _wind_speed_ms)
        player.set("sim_time", _sim_time)
    _hud_timer -= delta
    if _hud_timer <= 0.0:
        _hud_timer = 0.2
        _update_hud()


func _season_tint() -> Color:
    # Cyclic vegetation colour multipliers (seasons.js): spring
    # fresh, summer deep, autumn amber, winter pale.
    var tints: Array[Color] = [
        Color(0.95, 1.08, 0.70),
        Color(0.72, 1.00, 0.58),
        Color(1.18, 0.72, 0.38),
        Color(0.84, 0.92, 0.88),
    ]
    var s: float = fposmod(_season01, 1.0) * 4.0
    var idx: int = int(floor(s)) % 4
    var f: float = s - floor(s)
    var ta: Color = tints[idx]
    var tb: Color = tints[(idx + 1) % 4]
    return ta.lerp(tb, f)


func _sun_elevation() -> float:
    var amp: float = 1.0 + 0.28 * sin(_season01 * TAU)
    return sin(_day_t * TAU) * amp


func _update_sun() -> void:
    # Day/night sampling ported from the preview (day-night.js):
    # sun/moon vectors on the seasonal arc, dusk band, eclipse,
    # hemisphere bounce, fog model, snow layer, sky-dome uniforms.
    var theta: float = fmod(_day_t, 1.0) * TAU
    var elev: float = _sun_elevation()
    var day: float = SeaNoise._sr_range(-0.06, 0.28, elev)
    var night: float = 1.0 - SeaNoise._sr_range(-0.22, -0.02, elev)
    var dusk: float = clampf(1.0 - absf(elev - 0.04) / 0.16, 0.0, 1.0)
    _dn_day = day
    _dn_night = night
    _dn_dusk = dusk
    _day_factor = day
    _sun_vec = Vector3(cos(theta) * 0.82, elev, 0.42).normalized()
    var moon_phase: float = fposmod(_total_days / SYNODIC_DAYS + 0.35, 1.0)
    var draconic: float = fposmod(_total_days / DRACONIC_DAYS + 0.12, 1.0)
    var moon_theta: float = theta + PI + (moon_phase - 0.5) * TAU
    var moon_path_normal := Vector3(-0.42, 0.0, 0.82).normalized()
    _moon_vec = Vector3(cos(moon_theta) * 0.82, sin(moon_theta), 0.42)
    _moon_vec = (_moon_vec + moon_path_normal * (sin(draconic * TAU) * 0.1)).normalized()
    _moon_illum = (1.0 - cos(moon_phase * TAU)) * 0.5
    var separation: float = _sun_vec.dot(_moon_vec)
    var eclipse: float = SeaNoise._sr_range(0.9969, 0.99978, separation) if elev > -0.04 else 0.0
    _dn_eclipse = eclipse
    # Directional light: true sun by day, real moon by night.
    var light_dir: Vector3
    if elev >= 0.0:
        light_dir = _sun_vec
    elif _moon_vec.y > -0.05:
        light_dir = _moon_vec
    else:
        light_dir = Vector3(-cos(theta) * 0.7, -elev * 0.9 + 0.25, -0.4).normalized()
    _sun.global_transform = Transform3D(Basis.looking_at(-light_dir), _sun.global_position)
    var sky_day := Color(0.663, 0.788, 0.831)
    var sky_dusk := Color(0.867, 0.604, 0.408)
    var sky_night := Color(0.16, 0.24, 0.38)
    var sun_day_c := Color(1.0, 0.953, 0.878)
    var sun_dusk_c := Color(1.0, 0.561, 0.247)
    var moon_c := Color(0.616, 0.722, 0.867)
    var sun_col: Color = sun_day_c.lerp(sun_dusk_c, dusk * 0.8)
    if elev < 0.0:
        sun_col = sun_col.lerp(moon_c, clampf(-elev * 2.0, 0.0, 1.0))
    _sun_col_s = sun_col
    _sky_col = sky_night.lerp(sky_day, day)
    _sky_col = _sky_col.lerp(sky_dusk, dusk * 0.5 * day + dusk * 0.25 * (1.0 - day) * clampf(elev + 0.1, 0.0, 1.0))
    if eclipse > 0.001:
        _sky_col = _sky_col.lerp(sky_night, eclipse * 0.82)
    var day_intensity: float = 1.05 * SeaNoise._sr_range(-0.04, 0.35, elev) * (1.0 - 0.94 * eclipse)
    var moon_intensity: float = 0.50 * (0.25 + 0.75 * _moon_illum) * night * SeaNoise._sr_range(-0.08, 0.3, _moon_vec.y)
    _sun.light_energy = maxf(day_intensity, moon_intensity)
    _sun.light_color = sun_col.srgb_to_linear()
    _sun.shadow_enabled = _sun.light_energy > 0.02
    if _bounce != null:
        var hemi_ground: Color = Color(0.22, 0.21, 0.17).lerp(Color(0.541, 0.498, 0.439), day)
        _bounce.light_color = hemi_ground.lerp(sun_dusk_c, dusk * 0.45).srgb_to_linear()
        _bounce.light_energy = lerpf(0.14, 0.18, day) * (1.0 - eclipse * 0.4)
    # Explicit ambient colour driven by the cycle: guaranteeing a
    # healthy floor everywhere (custom sky-shader radiance cannot
    # be relied on for ambient in the Compatibility renderer).
    var amb_day := Color(0.62, 0.72, 0.82)
    var amb_night := Color(0.40, 0.48, 0.64)
    var amb_col: Color = amb_night.lerp(amb_day, day)
    amb_col = amb_col.lerp(Color(0.85, 0.62, 0.45), dusk * 0.35)
    var amb_energy: float = lerpf(0.80, 0.85, day) * (1.0 - eclipse * 0.35)
    if _underwater_amt > 0.001:
        amb_col = amb_col.lerp(Color(0.10, 0.34, 0.44), _underwater_amt)
        amb_energy = lerpf(amb_energy, 0.5, _underwater_amt)
    _env.ambient_light_color = amb_col.srgb_to_linear()
    _env.ambient_light_energy = amb_energy
    _env.tonemap_exposure = lerpf(1.08, 1.12, day)
    # Fog: sky colour, web density model (storm haze + cold fog).
    var alt_scale: float = maxf(1.0, absf(player.global_position.y) / 1000.0) if player != null else 1.0
    var hs: float = clampf(0.021 * _wind_speed_ms * _wind_speed_ms, 0.06, 4.2)
    var storm_haze: float = 1.0 + clampf(hs / 4.2, 0.0, 1.0) * 0.45
    var cold_fog: float = 1.0 + clampf((2.0 - _temp_sea) / 10.0, 0.0, 1.0) * 0.55 * (1.0 - day * 0.4)
    var fog_scale: float = lerpf(1.35, 0.9, day)
    var surf_density: float = 0.0011 / alt_scale * fog_scale * storm_haze * cold_fog
    _env.fog_density = lerpf(surf_density, 0.010 / alt_scale, _underwater_amt)
    _env.fog_sky_affect = lerpf(0.6, 0.0, _underwater_amt)
    var fog_col: Color = _sky_col
    if _underwater_amt > 0.001:
        fog_col = _sky_col.lerp(Color(0.024, 0.184, 0.278), _underwater_amt)
    _env.fog_light_color = fog_col.srgb_to_linear()
    # Seasonal snow layer (baked into terrain vertex colours).
    TerrainChunk.snow_amount = (SeaNoise._sr_range(3.0, -1.0, _temp_sea) if _underwater_amt < 0.5 else 0.0)
    TerrainChunk.snow_line = clampf(_temp_sea / 0.0065, -80.0, 3000.0)
    TerrainChunk.cloud_offset_u = _cloud_offset
    TerrainChunk.cloud_darken_u = clampf(_cloud_cover * 0.5 * clampf((_sun_elevation() + 0.06) / 0.34, 0.0, 1.0), 0.0, 1.0) * (1.0 - _underwater_amt)
    TerrainChunk.sand_time_u = _sim_time
    TerrainChunk.push_terrain_uniforms()
    TerrainChunk.set_vegetation_tint(_season_tint())
    # Sky dome uniforms.
    if _sky_mat != null:
        _sky_mat.set_shader_parameter("horizon_color", _sky_col.srgb_to_linear())
        _sky_mat.set_shader_parameter("zenith_color", _sky_col.srgb_to_linear() * 0.55)
        _sky_mat.set_shader_parameter("sun_dir", _sun_vec)
        var dome_sun: Color = sun_col * ((1.0 - eclipse * 0.92) * (1.0 - _cloud_cover * 0.4))
        _sky_mat.set_shader_parameter("sun_color", dome_sun.srgb_to_linear())
        _sky_mat.set_shader_parameter("cloud_cover", _cloud_cover)
        _sky_mat.set_shader_parameter("cloud_offset", _cloud_offset * 0.0011)
        var white_cloud := Color(0.957, 0.969, 0.980)
        var lit: Color = sun_col.lerp(white_cloud, 0.25 + day * 0.6).srgb_to_linear() * (0.3 + 0.7 * day)
        _cloud_lit_col = lit
        _sky_mat.set_shader_parameter("cloud_lit", lit)
        _sky_mat.set_shader_parameter("cloud_shade", lit * 0.55)
    _sun_dir = _sun_vec
    _sun_color = sun_col
    if _moon != null:
        var base_pos: Vector3 = player.global_position if player != null else Vector3.ZERO
        var mpos: Vector3 = base_pos + _moon_vec * 2800.0
        # Keep the same face toward the player all night (tidal
        # locking); the moon shader shades the phase terminator
        # from the sun direction.
        _moon.global_transform = Transform3D(Basis.looking_at(-_moon_vec.normalized()), mpos)
        _moon.visible = _moon_vec.y > -0.04
        _moon_mat.set_shader_parameter("sun_dir", _sun_vec)


func _load_moon_texture() -> ImageTexture:
    # Baked real surface map (linear values in a JPEG payload),
    # shipped like the terrain textures. Plain-grey fallback if
    # the payload cannot be read.
    var path := "res://assets/textures/moon.dat"
    if FileAccess.file_exists(path):
        var f := FileAccess.open(path, FileAccess.READ)
        if f != null:
            var bytes := f.get_buffer(f.get_length())
            f.close()
            var img := Image.new()
            if img.load_jpg_from_buffer(bytes) == OK:
                img.generate_mipmaps()
                return ImageTexture.create_from_image(img)
    var img2 := Image.create(4, 4, false, Image.FORMAT_RGB8)
    img2.fill(Color(0.55, 0.56, 0.60))
    return ImageTexture.create_from_image(img2)


func _setup_moon() -> void:
    _moon_mat = ShaderMaterial.new()
    _moon_mat.shader = preload("res://assets/moon.gdshader")
    _moon_mat.set_shader_parameter("albedo", _load_moon_texture())
    var sm := SphereMesh.new()
    sm.radius = 130.0
    sm.height = 260.0
    sm.radial_segments = 48
    sm.rings = 32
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


func _begin_depth_fill() -> void:
    if player == null:
        return
    _depth_fill_center = Vector2(player.global_position.x, player.global_position.z)
    _depth_data.resize(DEPTH_SIZE * DEPTH_SIZE * 4)
    _depth_fill_row = 0
    _depth_fill_active = true


func _fill_depth_rows(budget_usec: int) -> void:
    if not _depth_fill_active or noise == null:
        return
    var t0 := Time.get_ticks_usec()
    var half := DEPTH_RANGE * 0.5
    var last := float(DEPTH_SIZE - 1)
    while _depth_fill_row < DEPTH_SIZE:
        var j := _depth_fill_row
        var wz: float = _depth_fill_center.y - half + (float(j) / last) * DEPTH_RANGE
        var idx := j * DEPTH_SIZE * 4
        for i in DEPTH_SIZE:
            var wx: float = _depth_fill_center.x - half + (float(i) / last) * DEPTH_RANGE
            var h: float = noise.height_at(wx, wz)
            var enc := clampi(int(round((clampf(h, -50.0, 50.0) + 50.0) / 100.0 * 255.0)), 0, 255)
            _depth_data[idx] = enc
            _depth_data[idx + 3] = 255
            idx += 4
        _depth_fill_row += 1
        if _depth_fill_row < DEPTH_SIZE and Time.get_ticks_usec() - t0 > budget_usec:
            break
    if _depth_fill_row >= DEPTH_SIZE:
        _depth_image.set_data(DEPTH_SIZE, DEPTH_SIZE, false, Image.FORMAT_RGBA8, _depth_data)
        _depth_texture.update(_depth_image)
        _depth_center = _depth_fill_center
        _depth_enabled_cached = true
        _depth_fill_active = false
        if _ocean_mat != null:
            _ocean_mat.set_shader_parameter("depth_center", _depth_center)
            _ocean_mat.set_shader_parameter("depth_enabled", 1.0)


func _sample_wind() -> void:
    # Port of the preview's sampleWind (wind.js): veering prevailing
    # flow, travelling gusts, altitude growth, seasonal strength.
    var px := 0.0
    var py := 0.0
    var pz := 0.0
    if player != null:
        px = player.global_position.x
        py = player.global_position.y
        pz = player.global_position.z
    var base: float = (float(_wind_seed_base) / 4294967295.0) * TAU
    var angle: float = base + sin(_sim_time * 0.011 + base) * 0.55 + sin(_sim_time * 0.0031 + base * 1.7) * 0.35 + sin(_season01 * TAU) * 0.6
    var dirx := sin(angle)
    var dirz := cos(angle)
    var slide: float = _sim_time * 0.045
    var gust: float = SeaNoise.value_noise_2d(px * 0.006 - dirx * slide, pz * 0.006 - dirz * slide, _wind_seed_gust)
    var altitude: float = 1.0 + minf(1.4, maxf(0.0, py) / 500.0)
    var seasonal_speed: float = 1.0 - 0.18 * sin(_season01 * TAU)
    _wind_speed_ms = maxf(0.0, (3.2 + gust * 6.8) * altitude * seasonal_speed)
    _wind_dir2 = Vector2(dirx, dirz)
    _wind_speed01 = minf(1.6, _wind_speed_ms / 10.0)
    var hs: float = clampf(0.021 * _wind_speed_ms * _wind_speed_ms, 0.06, 4.2)
    _wave_amp_now = clampf(hs / 1.8, 0.35, 2.8)


func _sample_sky_weather(t: float, spd: float) -> float:
    # Cloud cover only (sky.js sampleSkyWeather); rain is not ported.
    var cover: float = 0.36 + 0.26 * sin(t * TAU / 1500.0 + 1.7) + 0.16 * sin(t * TAU / 430.0 + 0.4) + 0.10 * sin(t * TAU / 137.0 + 2.9)
    cover += clampf((spd - 6.0) / 14.0, 0.0, 1.0) * 0.34
    return clampf(cover, 0.0, 1.0)


func _sample_temperature(season01: float, phase: float, altitude: float, cloud_cover: float, elevation: float) -> float:
    var temp: float = 17.0 + 10.0 * sin(season01 * TAU - 0.5)
    temp += 5.0 * sin((fposmod(phase, 1.0) - 0.10) * TAU)
    temp -= maxf(0.0, altitude) * 0.0065
    var day_amt: float = SeaNoise._sr_range(-0.06, 0.28, elevation)
    temp += clampf(cloud_cover, 0.0, 1.0) * (1.5 - 3.5 * day_amt)
    return temp


func _sea_label() -> String:
    var hs: float = clampf(0.021 * _wind_speed_ms * _wind_speed_ms, 0.06, 4.2)
    if hs < 0.3:
        return "هادئ"
    if hs < 1.0:
        return "متموج"
    if hs < 2.2:
        return "عالٍ"
    if hs < 3.5:
        return "عاصف"
    return "عنيف"


func _sync_ocean_uniforms() -> void:
    if _ocean_mat == null:
        return
    # Reflection/glitter direction: the true sun by day, the moon
    # by night. Passing the sun vector at night (it sits below the
    # horizon) made dot products vanish and killed the moon
    # glitter path on the water entirely.
    var refl_vec := _sun_vec
    if _dn_night > 0.02:
        var mixv := _sun_vec.lerp(_moon_vec, clampf(_dn_night, 0.0, 1.0))
        if mixv.length_squared() > 0.0001:
            refl_vec = mixv.normalized()
    _ocean_mat.set_shader_parameter("sun_dir", refl_vec)
    _ocean_mat.set_shader_parameter("sun_color", _sun_col_s.srgb_to_linear())
    var sky_lin: Color = _sky_col.srgb_to_linear()
    _ocean_mat.set_shader_parameter("sky_color", sky_lin)
    _ocean_mat.set_shader_parameter("zenith_color", sky_lin * 0.55)
    _ocean_mat.set_shader_parameter("glitter_amt", clampf(_dn_day + _dn_night * _moon_illum, 0.0, 1.0))
    _ocean_mat.set_shader_parameter("day_factor", _dn_day)
    _ocean_mat.set_shader_parameter("underwater_amt", _underwater_amt)
    _ocean_mat.set_shader_parameter("wave_amp", _wave_amp_now)
    _ocean_mat.set_shader_parameter("wind_dir", _wind_dir2)
    _ocean_mat.set_shader_parameter("wind_speed", _wind_speed01)
    _ocean_mat.set_shader_parameter("sim_time", _sim_time)


func _setup_stars() -> void:
    var mm := MultiMesh.new()
    mm.transform_format = MultiMesh.TRANSFORM_3D
    var smesh := SphereMesh.new()
    smesh.radius = 4.0
    smesh.height = 8.0
    smesh.radial_segments = 6
    smesh.rings = 4
    _stars_mat = StandardMaterial3D.new()
    _stars_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
    _stars_mat.albedo_color = Color(1.0, 1.0, 1.0, 0.0)
    _stars_mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
    _stars_mat.depth_draw_mode = BaseMaterial3D.DEPTH_DRAW_DISABLED
    _stars_mat.disable_fog = true
    smesh.material = _stars_mat
    mm.mesh = smesh
    var rng := RandomNumberGenerator.new()
    rng.seed = 777001
    mm.instance_count = 700
    for i in 700:
        var dir := Vector3(rng.randf_range(-1.0, 1.0), rng.randf_range(-0.08, 1.0), rng.randf_range(-1.0, 1.0)).normalized()
        mm.set_instance_transform(i, Transform3D(Basis.IDENTITY, dir * 4200.0))
    _stars = MultiMeshInstance3D.new()
    _stars.multimesh = mm
    _stars.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
    _stars.visible = false
    add_child(_stars)


func _make_puff_texture() -> ImageTexture:
    var w := 128
    var h := 64
    var img := Image.create(w, h, false, Image.FORMAT_RGBA8)
    var state := 424243
    var blobs: Array = []
    for i in 26:
        var vals: Array = []
        for k in 3:
            state = (state * 1664525 + 1013904223) & 0xFFFFFFFF
            vals.append(float(state) / 4294967296.0)
        blobs.append([20.0 + float(vals[0]) * 88.0, 22.0 + float(vals[1]) * 21.0, 8.0 + float(vals[2]) * 17.0])
    for b in blobs:
        var bx: float = b[0]
        var by: float = b[1]
        var br: float = b[2]
        var x0 := maxi(int(bx - br), 0)
        var x1 := mini(int(bx + br), w - 1)
        var y0 := maxi(int(by - br), 0)
        var y1 := mini(int(by + br), h - 1)
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                var d: float = Vector2(float(x) - bx, float(y) - by).length() / br
                if d >= 1.0:
                    continue
                var cur := img.get_pixel(x, y)
                var na: float = maxf(cur.a, (1.0 - d) * 0.20)
                img.set_pixel(x, y, Color(1.0, 1.0, 1.0, na))
    return ImageTexture.create_from_image(img)


func _setup_puffs() -> void:
    var tex := _make_puff_texture()
    var rng := RandomNumberGenerator.new()
    rng.seed = 4242
    for i in 36:
        var sp := Sprite3D.new()
        sp.texture = tex
        sp.pixel_size = 1.6
        sp.shaded = false
        sp.modulate = Color(1.0, 1.0, 1.0, 0.45)
        sp.position = Vector3(rng.randf_range(-800.0, 800.0), rng.randf_range(190.0, 320.0), rng.randf_range(-800.0, 800.0))
        sp.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
        add_child(sp)
        _puffs.append(sp)


func _sync_sky_follow(p: Vector3) -> void:
    if _stars != null:
        _stars.global_position = p + Vector3(0.0, 1.5, 0.0)
        var salpha: float = clampf(_dn_night + _dn_eclipse * 0.85, 0.0, 1.0) * 0.95
        _stars.visible = salpha > 0.02 and _underwater_amt < 0.5
        if _stars_mat != null:
            _stars_mat.albedo_color = Color(1.0, 1.0, 1.0, salpha)
    var wind_vec := Vector3(_wind_dir2.x, 0.0, _wind_dir2.y) * _wind_speed_ms
    var puff_alpha: float = (0.15 + _cloud_cover * 0.85) * 0.5
    var puff_col := Color(_cloud_lit_col.r, _cloud_lit_col.g, _cloud_lit_col.b, puff_alpha)
    for sp in _puffs:
        var s3 := sp as Sprite3D
        s3.global_position += wind_vec * get_process_delta_time() * 0.9
        var rel: Vector3 = s3.global_position - p
        if rel.x > 800.0:
            rel.x -= 1600.0
        elif rel.x < -800.0:
            rel.x += 1600.0
        if rel.z > 800.0:
            rel.z -= 1600.0
        elif rel.z < -800.0:
            rel.z += 1600.0
        s3.global_position = p + rel
        s3.modulate = puff_col
        s3.visible = _underwater_amt < 0.5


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
                chunk.build(c, noise, Callable(), maxi(absi(dx), absi(dz)) <= 1, maxi(absi(dx), absi(dz)) <= 2)
                add_child(chunk)
                _chunks[c] = chunk
    # Environment band (radius 2, as in the preview): chunks built
    # earlier without nature get rebuilt once the player is near.
    for key in _chunks.keys():
        var kc: Vector2i = key
        var cheb: int = maxi(absi(kc.x - center.x), absi(kc.y - center.y))
        if cheb <= 2:
            var kept := _chunks[key] as TerrainChunk
            if kept != null and not kept.env_on:
                _chunks.erase(key)
                kept.queue_free()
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
    mode_name += " " + _sea_label() + " " + str(int(round(_wind_speed_ms))) + "m/s"
    _tc.set_mode_label(m == 2)
    _underwater.visible = p.y + 1.2 < WATER_Y
