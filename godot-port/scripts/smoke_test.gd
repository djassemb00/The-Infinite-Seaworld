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
    var min_h := 0.0
    var gx := -3000.0
    while gx < 3000.0:
        var gz := -3000.0
        while gz < 3000.0:
            var h: float = noise.height_at(gx, gz)
            if h > 3.0:
                found_land = true
            if h < -6.0:
                found_sea = true
            min_h = minf(min_h, h)
            gz += 37.0
        gx += 37.0
    if not found_land:
        failures.append("no land found in sample grid")
    if not found_sea:
        failures.append("no ocean found in sample grid")
    print("deepest sampled height: ", min_h)
    if min_h > -28.0:
        failures.append("no deep underwater canyons sampled (min %.1f)" % min_h)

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
    var plaza_good := 0
    for probe_xz in [Vector2(212.0, 64.0), Vector2(192.0, 84.0), Vector2(172.0, 64.0), Vector2(192.0, 44.0)]:
        var pq := PhysicsRayQueryParameters3D.create(Vector3(probe_xz.x, 60.0, probe_xz.y), Vector3(probe_xz.x, -10.0, probe_xz.y), 0xFFFFFFFF)
        pq.collide_with_bodies = true
        var phit := space.intersect_ray(pq)
        if phit.is_empty():
            print("capital plaza probe ", probe_xz, " MISS")
        else:
            var phy: float = (phit["position"] as Vector3).y
            print("capital plaza probe ", probe_xz, " y=", phy)
            if absf(phy - 3.0) <= 0.8:
                plaza_good += 1
    if plaza_good < 3:
        failures.append("capital plaza too few flat probes passed: %d/4" % plaza_good)
    # Ring houses are solid with enterable front doors.
    var ring_houses: Array = []
    for n in cap_chunk.find_children("*", "Node3D", true, false):
        if n.is_in_group("houses"):
            ring_houses.append(n)
    print("capital ring houses: ", ring_houses.size())
    if ring_houses.size() < 8:
        failures.append("capital ring houses too few: %d" % ring_houses.size())
    if not ring_houses.is_empty():
        var house := ring_houses[0] as Node3D
        var shapes := house.find_children("*", "CollisionShape3D", true, false)
        print("house collision shapes: ", shapes.size())
        if shapes.size() < 5:
            failures.append("house collision shapes too few: %d" % shapes.size())
        # True local AABB (same walk the game uses for its boxes).
        var lmin := Vector3(1.0e9, 1.0e9, 1.0e9)
        var lmax := Vector3(-1.0e9, -1.0e9, -1.0e9)
        var stack2: Array = []
        for c0 in house.get_children():
            stack2.append([c0, Transform3D.IDENTITY])
        while not stack2.is_empty():
            var item2: Array = stack2.pop_back()
            var node2 := item2[0] as Node
            var pxf: Transform3D = item2[1]
            var xf2: Transform3D = pxf * ((node2 as Node3D).transform if node2 is Node3D else Transform3D.IDENTITY)
            if node2 is MeshInstance3D:
                var m4 := node2 as MeshInstance3D
                if m4.mesh != null:
                    var la2: AABB = xf2 * m4.get_aabb()
                    lmin = lmin.min(la2.position)
                    lmax = lmax.max(la2.position + la2.size)
            for c2 in node2.get_children():
                stack2.append([c2, xf2])
        var hxf := house.global_transform
        var lcz := (lmin.z + lmax.z) * 0.5
        var lcx := (lmin.x + lmax.x) * 0.5
        # Wall-top probe: the solid wall box must be hit near the
        # shell top.
        var wall_top_world: Vector3 = hxf * Vector3(lmin.x + 0.34, lmax.y, lcz)
        var wq := PhysicsRayQueryParameters3D.create(wall_top_world + Vector3(0.0, 5.0, 0.0), wall_top_world - Vector3(0.0, 5.0, 0.0), 0xFFFFFFFF)
        wq.collide_with_bodies = true
        var whit := space.intersect_ray(wq)
        if whit.is_empty():
            failures.append("house wall-top raycast missed")
        else:
            var why: float = (whit["position"] as Vector3).y
            print("house wall-top hit y=", why, " expected ~", wall_top_world.y)
            if absf(why - wall_top_world.y) > 1.2:
                failures.append("house wall-top mismatch: %.2f vs %.2f" % [why, wall_top_world.y])
        # Door probe: from outside the +Z door toward the interior;
        # the ray must pass the doorway (first hit well inside).
        var fdir: Vector3 = (hxf.basis * Vector3(0.0, 0.0, 1.0)).normalized()
        fdir.y = 0.0
        fdir = fdir.normalized()
        var door_world: Vector3 = hxf * Vector3(lcx, 1.3, lmax.z)
        var dstart: Vector3 = door_world + fdir * 3.0
        var dq := PhysicsRayQueryParameters3D.create(dstart, door_world - fdir * 2.0, 0xFFFFFFFF)
        dq.collide_with_bodies = true
        var dhit := space.intersect_ray(dq)
        if dhit.is_empty():
            print("house door probe: clear through doorway")
        else:
            var dpos: Vector3 = dhit["position"]
            var ddist: float = dpos.distance_to(dstart)
            print("house door probe first hit dist=", ddist)
            if ddist < 4.2:
                failures.append("house front door blocked at %.2f m (gap misaligned?)" % ddist)

    var cap_villagers := 0
    for nv in get_tree().get_nodes_in_group("villagers"):
        if cap_chunk.is_ancestor_of(nv):
            cap_villagers += 1
    print("capital villagers: ", cap_villagers)
    if cap_villagers < 6:
        failures.append("capital villagers too few: %d" % cap_villagers)
    cap_chunk.queue_free()
    await get_tree().physics_frame

    # Sky islands + underwater ruins exist in the endless world.
    var found_sky := false
    var found_ruin := false
    for scx in range(-5, 6):
        for scz in range(-5, 6):
            var probe_h: float = noise.height_at(scx * 128.0 + 64.0, scz * 128.0 + 64.0)
            var want_ruin := probe_h < -4.0 and TerrainChunk.capital_civ(Vector2i(scx, scz)) < 0
            if found_sky and (found_ruin or not want_ruin):
                continue
            var probe_chunk := TerrainChunk.new()
            probe_chunk.build(Vector2i(scx, scz), noise)
            if not found_sky and probe_chunk.find_child("SkyIsland", true, false) != null:
                found_sky = true
            if want_ruin and probe_chunk.find_child("UnderwaterRuin", true, false) != null:
                found_ruin = true
            probe_chunk.free()
            if found_sky and found_ruin:
                break
        if found_sky and found_ruin:
            break
    print("sky island found: ", found_sky, " ruin found: ", found_ruin)
    if not found_sky:
        failures.append("no sky island in scanned chunks")
    if not found_ruin:
        failures.append("no underwater ruin in scanned chunks")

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
        # Touch controls: present, on-screen, and responsive to
        # injected touch/mouse input (regression guard for the
        # "controls missing on device" report).
        var tc := get_tree().get_first_node_in_group("touch_controls") as TouchControls
        if tc == null:
            failures.append("touch controls node missing")
        else:
            print("touch controls rect: ", tc.get_global_rect(), " visible: ", tc.is_visible_in_tree())
            var btns := tc.find_children("*", "Button", true, false)
            print("touch buttons: ", btns.size())
            if btns.size() < 4:
                failures.append("touch buttons missing: %d" % btns.size())
            var vp_size: Vector2 = get_viewport().get_visible_rect().size
            print("viewport size: ", vp_size)
            var fly_btn: Button = null
            for b in btns:
                var bb := b as Button
                var r: Rect2 = bb.get_global_rect()
                print("button ", bb.text, " rect=", r, " visible=", bb.is_visible_in_tree())
                if bb.text == "FLY" or bb.text == "WALK":
                    fly_btn = bb
                if r.size.x < 40.0 or r.size.y < 40.0 or r.position.x < -5.0 or r.position.y < -5.0 or r.position.x + r.size.x > vp_size.x + 5.0 or r.position.y + r.size.y > vp_size.y + 5.0:
                    failures.append("button %s off-screen/degenerate: %s" % [bb.text, str(r)])
            var joy_start := Vector2(vp_size.x * 0.15, vp_size.y * 0.75)
            var tev := InputEventScreenTouch.new()
            tev.index = 7
            tev.position = joy_start
            tev.pressed = true
            Input.parse_input_event(tev)
            await get_tree().process_frame
            await get_tree().process_frame
            print("joystick id after touch press: ", tc.get("_joy_id"))
            var dev := InputEventScreenDrag.new()
            dev.index = 7
            dev.position = joy_start + Vector2(60.0, -40.0)
            dev.relative = Vector2(60.0, -40.0)
            Input.parse_input_event(dev)
            await get_tree().process_frame
            await get_tree().process_frame
            print("joystick move_axis after drag: ", tc.move_axis)
            if tc.move_axis.length() < 0.15:
                failures.append("joystick unresponsive: move_axis=%s" % str(tc.move_axis))
            var tev2 := InputEventScreenTouch.new()
            tev2.index = 7
            tev2.position = joy_start
            tev2.pressed = false
            Input.parse_input_event(tev2)
            await get_tree().process_frame
            if fly_btn != null:
                var fc: Vector2 = fly_btn.get_global_rect().get_center()
                var mb := InputEventMouseButton.new()
                mb.button_index = MOUSE_BUTTON_LEFT
                mb.position = fc
                mb.pressed = true
                Input.parse_input_event(mb)
                await get_tree().process_frame
                var mb2 := InputEventMouseButton.new()
                mb2.button_index = MOUSE_BUTTON_LEFT
                mb2.position = fc
                mb2.pressed = false
                Input.parse_input_event(mb2)
                await get_tree().process_frame
                await get_tree().process_frame
                await get_tree().physics_frame
                await get_tree().physics_frame
                var pmode: int = int(pl.get("mode"))
                print("mode after FLY press: ", pmode)
                if pmode != 2:
                    failures.append("FLY button did not toggle fly mode (mode=%d)" % pmode)
            else:
                failures.append("FLY/WALK mode button not found")

        world.queue_free()

    if failures.is_empty():
        print("SMOKE TEST PASSED: noise deterministic, land+ocean present, heightfield aligned, world boots and player stands on terrain")
        get_tree().quit(0)
    else:
        for f in failures:
            push_error(f)
        print("SMOKE TEST FAILED: ", failures)
        get_tree().quit(1)
