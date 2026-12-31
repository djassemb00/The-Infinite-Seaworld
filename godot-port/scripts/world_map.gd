class_name WorldMap
extends Control
## Full-screen map overlay (web parity, simplified): heightfield
## sampled live from SeaNoise around the player, with capital
## markers and a player arrow. Toggled by the MAP button.

var noise: SeaNoise
var player: Node3D

var _cells: Array = []
var _origin := Vector2.ZERO
var _range := 900.0
var _grid := 72
var _refresh_t := 0.0


func _ready() -> void:
    mouse_filter = Control.MOUSE_FILTER_IGNORE
    visible = false
    add_to_group("world_map")
    # Explicit viewport sizing (same lesson as TouchControls: a
    # CanvasLayer child's anchors alone left it at size (0,0)).
    get_viewport().size_changed.connect(_on_viewport_resized)
    _on_viewport_resized()


func _on_viewport_resized() -> void:
    size = get_viewport().get_visible_rect().size


func refresh() -> void:
    if noise == null or player == null:
        return
    var pp := player.global_position
    _origin = Vector2(pp.x, pp.z)
    _cells.clear()
    var step := (2.0 * _range) / float(_grid)
    for j in _grid:
        for i in _grid:
            var wx := _origin.x - _range + (float(i) + 0.5) * step
            var wz := _origin.y - _range + (float(j) + 0.5) * step
            _cells.append(noise.height_at(wx, wz))
    queue_redraw()


func _process(delta: float) -> void:
    if not visible:
        return
    _refresh_t -= delta
    if _refresh_t <= 0.0:
        _refresh_t = 0.5
        refresh()


func _cell_color(h: float) -> Color:
    if h < -2.0:
        return Color(0.05, 0.25, 0.45)
    if h < 0.4:
        return Color(0.76, 0.70, 0.52)
    if h < 1.6:
        return Color(0.82, 0.76, 0.56)
    var g := Color(0.30, 0.52, 0.24).lerp(Color(0.55, 0.50, 0.34), clampf((h - 18.0) / 34.0, 0.0, 1.0))
    if h > 52.0:
        g = g.lerp(Color(0.92, 0.94, 0.97), clampf((h - 52.0) / 10.0, 0.0, 1.0))
    return g


func _draw() -> void:
    draw_rect(Rect2(Vector2.ZERO, size), Color(0.03, 0.05, 0.08, 0.82))
    if _cells.is_empty():
        return
    var cell_px := size / Vector2(_grid, _grid)
    var sx := size.x / (2.0 * _range)
    var sz := size.y / (2.0 * _range)
    for j in _grid:
        for i in _grid:
            var h: float = _cells[j * _grid + i]
            draw_rect(Rect2(Vector2(float(i) * cell_px.x, float(j) * cell_px.y), cell_px + Vector2(1.0, 1.0)), _cell_color(h))
    # Capital markers (deterministic civ capitals in range).
    var ccx0 := int(floor((_origin.x - _range) / TerrainChunk.SIZE)) - 1
    var ccz0 := int(floor((_origin.y - _range) / TerrainChunk.SIZE)) - 1
    var ccx1 := int(floor((_origin.x + _range) / TerrainChunk.SIZE)) + 1
    var ccz1 := int(floor((_origin.y + _range) / TerrainChunk.SIZE)) + 1
    for cx in range(ccx0, ccx1 + 1):
        for cz in range(ccz0, ccz1 + 1):
            if TerrainChunk.capital_civ(Vector2i(cx, cz)) >= 0:
                var wx := cx * TerrainChunk.SIZE + 64.0
                var wz := cz * TerrainChunk.SIZE + 64.0
                var mp := Vector2((wx - _origin.x) * sx + size.x * 0.5, (wz - _origin.y) * sz + size.y * 0.5)
                draw_circle(mp, 7.0, Color(1.0, 0.75, 0.25))
                draw_arc(mp, 11.0, 0.0, TAU, 24, Color(1.0, 0.85, 0.4), 2.0)
    # Player arrow (centre), heading from the camera yaw.
    var c := size * 0.5
    var yaw: float = 0.0
    if player != null:
        yaw = float(player.get("_yaw"))
    var fwd := Vector2(-sin(yaw), -cos(yaw))
    var perp := Vector2(-fwd.y, fwd.x)
    draw_colored_polygon(PackedVector2Array([c + fwd * 12.0, c + perp * 7.0 - fwd * 8.0, c - perp * 7.0 - fwd * 8.0]), Color(1.0, 1.0, 1.0))
