class_name TouchControls
extends Control
## Phone-first HUD: left virtual joystick, drag on the right side to
## orbit the camera, and big touch buttons (JUMP / UP / DOWN / FLY).
## Touch positions are converted from window pixels into canvas
## coordinates so the joystick stays correct under stretch scaling.

var move_axis := Vector2.ZERO
var jump_held := false
var up_held := false
var down_held := false

const JOY_RADIUS := 110.0

var _look_accum := Vector2.ZERO
var _mode_toggle_pending := false
var _joy_id := -2
var _joy_anchor := Vector2.ZERO
var _joy_current := Vector2.ZERO
var _look_id := -2
var _look_last := Vector2.ZERO
var _buttons: Array[Button] = []
var _mode_button: Button = null


func _ready() -> void:
    add_to_group("touch_controls")
    mouse_filter = Control.MOUSE_FILTER_IGNORE
    set_anchors_preset(Control.PRESET_FULL_RECT)

    var jb := _make_button("JUMP", Vector2(-20, -20), Vector2(104, 104), true)
    jb.button_down.connect(_on_jump_down)
    jb.button_up.connect(_on_jump_up)
    var ub := _make_button("UP", Vector2(-140, -20), Vector2(100, 104), false)
    ub.button_down.connect(_on_up_down)
    ub.button_up.connect(_on_up_up)
    var db := _make_button("DOWN", Vector2(-140, -136), Vector2(100, 88), false)
    db.button_down.connect(_on_down_down)
    db.button_up.connect(_on_down_up)
    _mode_button = _make_button("FLY", Vector2(-20, -136), Vector2(104, 88), false)
    _mode_button.button_down.connect(_on_mode_down)


func _make_button(text: String, corner_offset: Vector2, btn_size: Vector2, accent: bool) -> Button:
    var b := Button.new()
    b.text = text
    b.custom_minimum_size = btn_size
    b.anchor_left = 1.0
    b.anchor_right = 1.0
    b.anchor_top = 1.0
    b.anchor_bottom = 1.0
    b.offset_left = corner_offset.x - btn_size.x
    b.offset_right = corner_offset.x
    b.offset_top = corner_offset.y - btn_size.y
    b.offset_bottom = corner_offset.y
    var style := StyleBoxFlat.new()
    style.bg_color = Color(0.10, 0.16, 0.24, 0.62) if not accent else Color(0.85, 0.45, 0.15, 0.82)
    style.set_corner_radius_all(18)
    style.border_color = Color(1.0, 1.0, 1.0, 0.35)
    style.set_border_width_all(2)
    b.add_theme_stylebox_override("normal", style)
    var pressed := style.duplicate() as StyleBoxFlat
    pressed.bg_color = style.bg_color.lightened(0.25)
    b.add_theme_stylebox_override("pressed", pressed)
    b.add_theme_stylebox_override("hover", style)
    b.add_theme_stylebox_override("focus", style)
    b.add_theme_font_size_override("font_size", 20)
    add_child(b)
    _buttons.append(b)
    return b


func _on_jump_down() -> void:
    jump_held = true


func _on_jump_up() -> void:
    jump_held = false


func _on_up_down() -> void:
    up_held = true


func _on_up_up() -> void:
    up_held = false


func _on_down_down() -> void:
    down_held = true


func _on_down_up() -> void:
    down_held = false


func _on_mode_down() -> void:
    _mode_toggle_pending = true


func consume_look() -> Vector2:
    var v := _look_accum
    _look_accum = Vector2.ZERO
    return v


func consume_mode_toggle() -> bool:
    var v := _mode_toggle_pending
    _mode_toggle_pending = false
    return v


func set_mode_label(flying: bool) -> void:
    if _mode_button != null:
        _mode_button.text = "WALK" if flying else "FLY"


func _to_canvas(screen_pos: Vector2) -> Vector2:
    return get_canvas_transform().affine_inverse() * screen_pos


func _point_on_button(p: Vector2) -> bool:
    for b in _buttons:
        if b.get_global_rect().has_point(p):
            return true
    return false


func _input(event: InputEvent) -> void:
    if event is InputEventScreenTouch:
        var t := event as InputEventScreenTouch
        var p := _to_canvas(t.position)
        if t.pressed:
            if _point_on_button(p):
                return
            if p.x < size.x * 0.45 and _joy_id == -2:
                _joy_id = t.index
                _joy_anchor = p
                _joy_current = p
                queue_redraw()
            elif _look_id == -2:
                _look_id = t.index
                _look_last = p
        else:
            if t.index == _joy_id:
                _joy_id = -2
                move_axis = Vector2.ZERO
                queue_redraw()
            if t.index == _look_id:
                _look_id = -2
    elif event is InputEventScreenDrag:
        var d := event as InputEventScreenDrag
        var p := _to_canvas(d.position)
        if d.index == _joy_id:
            _joy_current = p
            var delta: Vector2 = _joy_current - _joy_anchor
            if delta.length() > JOY_RADIUS:
                delta = delta.normalized() * JOY_RADIUS
            move_axis = delta / JOY_RADIUS
            queue_redraw()
        elif d.index == _look_id:
            _look_accum += p - _look_last
            _look_last = p


func _draw() -> void:
    if _joy_id != -2:
        draw_circle(_joy_anchor, 84.0, Color(1.0, 1.0, 1.0, 0.16))
        draw_arc(_joy_anchor, 84.0, 0.0, TAU, 48, Color(1.0, 1.0, 1.0, 0.45), 3.0)
        var knob: Vector2 = _joy_anchor + move_axis * JOY_RADIUS * 0.55
        draw_circle(knob, 38.0, Color(1.0, 1.0, 1.0, 0.40))
    else:
        var c := Vector2(130.0, size.y - 130.0)
        draw_circle(c, 84.0, Color(1.0, 1.0, 1.0, 0.08))
        draw_arc(c, 84.0, 0.0, TAU, 48, Color(1.0, 1.0, 1.0, 0.25), 3.0)
        draw_circle(c, 38.0, Color(1.0, 1.0, 1.0, 0.18))
