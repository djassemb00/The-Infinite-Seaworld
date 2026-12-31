extends Node3D
## Self-test (open scenes/smoke_test.tscn and run it with F6).
## Verifies: deterministic noise, land+ocean exist, and the
## trimesh terrain collision matches the terrain mesh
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
    # Nodes created in code carry auto-names like "@CollisionShape3D@5",
    # so look them up by type, not by name pattern.
    var cs_nodes := chunk.find_children("*", "CollisionShape3D", true, false)
    var cs := cs_nodes[0] as CollisionShape3D if not cs_nodes.is_empty() else null
    var body_nodes := chunk.find_children("*", "StaticBody3D", true, false)
    print("body found: ", not body_nodes.is_empty(), " cs found: ", cs != null)
    if cs == null:
        failures.append("synthetic chunk has no CollisionShape3D")
    elif cs.shape != null:
        var shp := cs.shape
        var face_count := -1
        if shp is ConcavePolygonShape3D:
            face_count = (shp as ConcavePolygonShape3D).get_faces().size()
        var bf = shp.get("backface_collision") if "backface_collision" in shp else "n/a"
        print("collision shape faces=", face_count, " backface_collision=", bf)
        if face_count != TerrainChunk.RES * TerrainChunk.RES * 6:
            failures.append("trimesh face count %d, expected %d" % [face_count, TerrainChunk.RES * TerrainChunk.RES * 6])
    await get_tree().create_timer(1.0).timeout
    print("--- late raycasts after 1s ---")
    for rx in [16.0, 32.0, 48.0, 64.0, 80.0, 96.0, 112.0]:
        var q := PhysicsRayQueryParameters3D.create(Vector3(rx, 60.0, 64.0), Vector3(rx, -10.0, 64.0), 0xFFFFFFFF)
        q.collide_with_bodies = true
        var hit := space.intersect_ray(q)
        var expected: float = 2.0 + rx * 0.05
        if hit.is_empty():
            failures.append("heightfield raycast missed at x=%.0f" % rx)
            print("raycast x=", rx, " MISS expected ", expected)
        else:
            var hy: float = (hit["position"] as Vector3).y
            print("raycast x=", rx, " hit y=", hy, " expected ", expected)
            if absf(hy - expected) > 0.6:
                failures.append("heightfield y at x=%.0f expected %.2f got %.2f" % [rx, expected, hy])
    for rz in [16.0, 64.0, 112.0]:
        var qz := PhysicsRayQueryParameters3D.create(Vector3(32.0, 60.0, rz), Vector3(32.0, -10.0, rz))
        var hitz := space.intersect_ray(qz)
        if hitz.is_empty():
            print("raycast z=", rz, " at x=32 MISS")
            failures.append("heightfield raycast missed at z=%.0f (x=32)" % rz)
        else:
            var hyz: float = (hitz["position"] as Vector3).y
            print("raycast z=", rz, " at x=32 hit y=", hyz, " expected 3.6")
            if absf(hyz - 3.6) > 0.6:
                failures.append("heightfield y at z=%.0f (x=32) expected 3.6 got %.2f" % [rz, hyz])

    # Capital chunk: flattened plaza + true-scale 2400 m landmark
    # with the civ's house ring (houses are near-player content).
    var cap_chunk := TerrainChunk.new()
    cap_chunk.build(Vector2i(1, 0), noise)
    add_child(cap_chunk)
    await get_tree().physics_frame
    await get_tree().physics_frame
    if TerrainChunk.capital_civ(Vector2i(1, 0)) != 2:
        failures.append("forced capital at (1,0) not recognised")
    var lm_node := cap_chunk.find_child("CapitalLandmark", true, false)
    if lm_node == null:
        failures.append("capital chunk missing CapitalLandmark")
    else:
        var meshes := lm_node.find_children("*", "MeshInstance3D", true, false)
        if lm_node is MeshInstance3D:
            meshes.append(lm_node)
        var top_y := -1.0e9
        var bot_y := 1.0e9
        for mi in meshes:
            var m3 := mi as MeshInstance3D
            var ga: AABB = m3.global_transform * m3.get_aabb()
            top_y = maxf(top_y, ga.position.y + ga.size.y)
            bot_y = minf(bot_y, ga.position.y)
        var tower_h := top_y - bot_y
        print("capital landmark height: ", tower_h)
        if tower_h < 2000.0:
            failures.append("capital landmark height %.0f < 2000 (expect 2400 m / 1000 floors)" % tower_h)
    var pq := PhysicsRayQueryParameters3D.create(Vector3(216.0, 60.0, 64.0), Vector3(216.0, -10.0, 64.0), 0xFFFFFFFF)
    pq.collide_with_bodies = true
    var phit := space.intersect_ray(pq)
    if phit.is_empty():
        failures.append("capital plaza raycast missed")
    else:
        var phy: float = (phit["position"] as Vector3).y
        print("capital plaza y=", phy, " expected ~3.0")
        if absf(phy - 3.0) > 0.8:
            failures.append("capital plaza height %.2f expected ~3.0" % phy)
    cap_chunk.queue_free()
    await get_tree().physics_frame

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
