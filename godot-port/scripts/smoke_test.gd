extends Node3D
## Self-test (open scenes/smoke_test.tscn and run it with F6).
## Verifies: deterministic noise, land+ocean exist, and the
## HeightMapShape3D collision orientation matches the terrain mesh
## (raycasts down a synthetic ramp that rises along +x).


func _ready() -> void:
    var failures: Array[String] = []
    var noise := SeaNoise.new()
    var noise2 := SeaNoise.new()
    var samples := [[0.0, 0.0], [120.5, -88.25], [-500.0, 300.0], [4096.0, -2048.0]]
    for s in samples:
        var a: float = noise.height_at(s[0], s[1])
        var b: float = noise2.height_at(s[0], s[1])
        if absf(a - b) > 0.0001:
            failures.append("noise not deterministic at %s" % str(s))

    var found_land := false
    var found_sea := false
    var gx := -3000.0
    while gx < 3000.0:
        var gz := -3000.0
        while gz < 3000.0:
            var h: float = noise.height_at(gx, gz)
            if h > 3.0:
                found_land = true
            if h < -6.0:
                found_sea = true
            gz += 37.0
        gx += 37.0
    if not found_land:
        failures.append("no land found in sample grid")
    if not found_sea:
        failures.append("no ocean found in sample grid")

    TerrainChunk.preload_assets()
    var chunk := TerrainChunk.new()
    var ramp := func(x: float, z: float) -> float:
        return 2.0 + x * 0.05
    chunk.build(Vector2i(0, 0), noise, ramp)
    add_child(chunk)
    await get_tree().physics_frame
    await get_tree().physics_frame

    var space := get_world_3d().direct_space_state
    var q1 := PhysicsRayQueryParameters3D.create(Vector3(32.0, 60.0, 64.0), Vector3(32.0, -10.0, 64.0))
    var hit1 := space.intersect_ray(q1)
    if hit1.is_empty():
        failures.append("heightfield raycast missed at x=32")
    else:
        var y1: float = (hit1["position"] as Vector3).y
        if absf(y1 - 3.6) > 0.6:
            failures.append("heightfield y at x=32 expected ~3.6 got %.2f" % y1)

    var q2 := PhysicsRayQueryParameters3D.create(Vector3(96.0, 60.0, 64.0), Vector3(96.0, -10.0, 64.0))
    var hit2 := space.intersect_ray(q2)
    if hit2.is_empty():
        failures.append("heightfield raycast missed at x=96")
    else:
        var y2: float = (hit2["position"] as Vector3).y
        if absf(y2 - 6.8) > 0.6:
            failures.append("heightfield y at x=96 expected ~6.8 got %.2f" % y2)

    # Integration: the real world scene boots, streams chunks, and the
    # player settles on the terrain instead of falling through it.
    var world_scene := load("res://scenes/main.tscn") as PackedScene
    if world_scene == null:
        failures.append("main.tscn failed to load")
    else:
        var world := world_scene.instantiate()
        add_child(world)
        var chunks: Dictionary = world.get("_chunks")
        if chunks.size() < 9:
            failures.append("world streamed too few chunks at boot: %d" % chunks.size())
        await get_tree().create_timer(2.0).timeout
        var pl := world.get("player") as Node3D
        if pl == null:
            failures.append("world player missing after boot")
        else:
            var pp: Vector3 = pl.global_position
            var gh: float = noise.height_at(pp.x, pp.z)
            if pp.y < gh - 3.0:
                failures.append("player fell through terrain: y=%.2f ground=%.2f" % [pp.y, gh])
            print("world boot ok: player at ", pp, " ground ", gh, " chunks ", chunks.size())
        world.queue_free()

    if failures.is_empty():
        print("SMOKE TEST PASSED: noise deterministic, land+ocean present, heightfield aligned, world boots and player stands on terrain")
        get_tree().quit(0)
    else:
        for f in failures:
            push_error(f)
        print("SMOKE TEST FAILED: ", failures)
        get_tree().quit(1)
