extends CharacterBody3D
## Third-person explorer for the mobile world: walk on land, swim in
## the sea, fly on demand. Input merges the touch HUD (left joystick,
## right-side look drag, buttons) with keyboard/mouse for editor tests.

enum Mode { WALK, SWIM, FLY }

const WALK_SPEED := 8.0
const SWIM_SPEED := 6.5
const FLY_SPEED := 26.0
const WALK_SPRINT := 16.0
const SWIM_SPRINT := 10.0
const FLY_SPRINT := 44.0
const GRAVITY := 24.0
const JUMP_VELOCITY := 8.5
const WATER_Y := 0.0

var mode: Mode = Mode.WALK
var noise: SeaNoise

var _yaw_node: Node3D
var _pitch_node: Node3D
var _body: Node3D
var _camera: Camera3D
var _yaw := 0.0
var _pitch := -0.30
var _prev_jump := false
var sprinting := false
var _prev_mode_key := false
var wave_dir := Vector2(0.865, -0.501)
var wind_speed01 := 0.5
var wave_amp := 1.0
var wind_speed_ms := 5.0
var sim_time := 0.0


func _ready() -> void:
    floor_snap_length = 0.8

    var shape := CollisionShape3D.new()
    var cap := CapsuleShape3D.new()
    cap.radius = 0.35
    cap.height = 1.5
    shape.shape = cap
    shape.position.y = 0.9
    add_child(shape)

    _body = Node3D.new()
    add_child(_body)

    var torso := MeshInstance3D.new()
    var cm := CapsuleMesh.new()
    cm.radius = 0.34
    cm.height = 1.35
    cm.radial_segments = 12
    var tm := StandardMaterial3D.new()
    tm.albedo_color = Color(0.85, 0.45, 0.20)
    cm.material = tm
    torso.mesh = cm
    torso.position.y = 0.95
    _body.add_child(torso)

    var head := MeshInstance3D.new()
    var sm := SphereMesh.new()
    sm.radius = 0.26
    sm.height = 0.52
    sm.radial_segments = 12
    sm.rings = 8
    var hm := StandardMaterial3D.new()
    hm.albedo_color = Color(0.92, 0.75, 0.60)
    sm.material = hm
    head.mesh = sm
    head.position.y = 1.78
    _body.add_child(head)

    var brim := MeshInstance3D.new()
    var bm := BoxMesh.new()
    bm.size = Vector3(0.34, 0.06, 0.30)
    var rm := StandardMaterial3D.new()
    rm.albedo_color = Color(0.20, 0.35, 0.70)
    bm.material = rm
    brim.mesh = bm
    brim.position = Vector3(0.0, 1.90, 0.18)
    _body.add_child(brim)

    _yaw_node = Node3D.new()
    _yaw_node.position.y = 1.55
    add_child(_yaw_node)
    _pitch_node = Node3D.new()
    _yaw_node.add_child(_pitch_node)
    _camera = Camera3D.new()
    _camera.position = Vector3(0.0, 0.0, 7.5)
    _camera.fov = 60.0
    _camera.far = 5000.0
    _pitch_node.add_child(_camera)
    _yaw_node.rotation.y = _yaw
    _pitch_node.rotation.x = _pitch


func _wave_height(x: float, z: float) -> float:
    # Mirror of the ocean shader's vertex swell (open water, shared
    # wind uniforms) for camera bobbing while swimming.
    var wd := wave_dir
    var wp := Vector2(-wave_dir.y, wave_dir.x)
    var p := Vector2(x, z)
    var a: float = sin(p.dot(wd * 0.053) + sim_time * (0.72 + wind_speed01 * 0.45)) * 0.42
    var b: float = sin(p.dot(wp * 0.062) + sim_time * 0.61) * 0.28
    var c: float = sin(p.dot((wd * 0.8 + wp * 0.6) * 0.088) + sim_time * 1.03) * 0.14
    var d: float = sin(p.dot((wd * 0.6 - wp * 0.8) * 0.144) + sim_time * 1.35) * 0.06
    return (a + b + c + d) * wave_amp


func _physics_process(delta: float) -> void:
    var tc := get_tree().get_first_node_in_group("touch_controls") as TouchControls
    var joy := Vector2.ZERO
    var look := Vector2.ZERO
    var jump_held := false
    var up_held := false
    var down_held := false
    var mode_toggled := false
    if tc != null:
        joy = tc.move_axis
        look = tc.consume_look()
        jump_held = tc.jump_held
        up_held = tc.up_held
        down_held = tc.down_held
        mode_toggled = tc.consume_mode_toggle()

    var kx := 0.0
    var kz := 0.0
    if Input.is_physical_key_pressed(KEY_A):
        kx -= 1.0
    if Input.is_physical_key_pressed(KEY_D):
        kx += 1.0
    if Input.is_physical_key_pressed(KEY_W):
        kz -= 1.0
    if Input.is_physical_key_pressed(KEY_S):
        kz += 1.0
    var move_input := Vector2(kx, kz) + joy
    if move_input.length() > 1.0:
        move_input = move_input.normalized()

    if look != Vector2.ZERO:
        _yaw -= look.x * 0.0045
        _pitch = clampf(_pitch + look.y * 0.0045, -1.15, 0.40)
    _yaw_node.rotation.y = _yaw
    _pitch_node.rotation.x = _pitch

    # Keep the camera out of the terrain (pull in on a raycast hit).
    var head_pos: Vector3 = _yaw_node.global_position
    var cam_target: Vector3 = _pitch_node.global_transform.origin + _pitch_node.global_transform.basis.z * 7.5
    var cam_dist := 7.5
    var space := get_world_3d().direct_space_state
    var query := PhysicsRayQueryParameters3D.create(head_pos, cam_target)
    query.exclude = [get_rid()]
    var cam_hit := space.intersect_ray(query)
    if not cam_hit.is_empty():
        var hit_pos: Vector3 = cam_hit["position"]
        cam_dist = maxf(head_pos.distance_to(hit_pos) * 0.9, 0.4)
    _camera.position = Vector3(0.0, 0.0, cam_dist)

    var ground_h: float = noise.height_at(global_position.x, global_position.z) if noise != null else -16.0
    var depth_here: float = WATER_Y - ground_h
    if mode != Mode.FLY:
        mode = Mode.SWIM if depth_here > 1.2 else Mode.WALK

    # Riding the swell (web parity): near the surface the camera bobs
    # and rolls with the local wave instead of sitting dead-level.
    var bob_roll := 0.0
    if mode == Mode.SWIM and global_position.y < 1.8 and global_position.y > -3.2 and ground_h < global_position.y - 2.0:
        var wh: float = _wave_height(global_position.x, global_position.z)
        _camera.position.y += wh * 0.55
        var wslope: float = _wave_height(global_position.x + 2.0, global_position.z) - wh
        bob_roll = clampf(wslope * 0.35, -0.08, 0.08)
    _camera.rotation.z = bob_roll

    var mode_key := Input.is_physical_key_pressed(KEY_F)
    if mode_toggled or (mode_key and not _prev_mode_key):
        mode = Mode.WALK if mode == Mode.FLY else Mode.FLY
        if mode == Mode.FLY:
            velocity.y = 0.0
    _prev_mode_key = mode_key

    var jump_pressed_now: bool = jump_held and not _prev_jump
    _prev_jump = jump_held
    var ascend: bool = up_held or jump_held or Input.is_physical_key_pressed(KEY_SPACE)
    var descend: bool = down_held or Input.is_physical_key_pressed(KEY_C)

    var fwd := Vector3(-sin(_yaw), 0.0, -cos(_yaw))
    var right := Vector3(cos(_yaw), 0.0, -sin(_yaw))
    var desired: Vector3 = right * move_input.x + fwd * (-move_input.y)

    sprinting = Input.is_physical_key_pressed(KEY_SHIFT) or joy.length() > 0.95
    var speed := WALK_SPRINT if sprinting else WALK_SPEED
    if mode == Mode.SWIM:
        speed = SWIM_SPRINT if sprinting else SWIM_SPEED
    elif mode == Mode.FLY:
        speed = FLY_SPRINT if sprinting else FLY_SPEED
    var target: Vector3 = desired * speed
    if mode == Mode.FLY:
        # Wind drift (web parity): the shared wind simulation carries
        # a flying player leeward at 70% strength.
        target += Vector3(wave_dir.x, 0.0, wave_dir.y) * wind_speed_ms * 0.7
    velocity.x = move_toward(velocity.x, target.x, 60.0 * delta)
    velocity.z = move_toward(velocity.z, target.z, 60.0 * delta)

    if mode == Mode.WALK:
        if is_on_floor():
            velocity.y = -1.0
            if jump_pressed_now:
                velocity.y = JUMP_VELOCITY
        else:
            velocity.y -= GRAVITY * delta
    elif mode == Mode.SWIM:
        var buoy: float = (WATER_Y - 1.05) - global_position.y
        velocity.y = clampf(buoy * 3.0, -3.0, 3.5)
        if ascend:
            velocity.y = 3.5
        elif descend:
            velocity.y = -4.0
    else:
        var vert := 0.0
        if ascend:
            vert += 18.0
        if descend:
            vert -= 18.0
        velocity.y = move_toward(velocity.y, vert, 80.0 * delta)

    move_and_slide()

    if desired.length() > 0.05:
        var target_yaw: float = atan2(desired.x, desired.z)
        _body.rotation.y = lerp_angle(_body.rotation.y, target_yaw, 1.0 - exp(-12.0 * delta))
    var tilt := 0.5 if (mode != Mode.WALK and desired.length() > 0.1) else 0.0
    _body.rotation.x = lerpf(_body.rotation.x, tilt, 1.0 - exp(-6.0 * delta))
