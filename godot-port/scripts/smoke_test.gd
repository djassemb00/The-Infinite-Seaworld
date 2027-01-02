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

    # Multi-floor interiors: stair ramps + upper slab, capital
    # roads, and the plaza treasure chest.
    var house2: Node3D = null
    for n2 in cap_chunk.find_children("*", "Node3D", true, false):
        if n2.is_in_group("houses"):
            var has_ramp2 := false
            for sh2 in (n2 as Node3D).find_children("*", "CollisionShape3D", true, false):
                if absf((sh2 as CollisionShape3D).rotation.x) > 0.05:
                    has_ramp2 = true
                    break
            if has_ramp2:
                house2 = n2
                break
    if house2 == null:
        failures.append("no capital house for interior test")
    else:
        var shapes2 := house2.find_children("*", "CollisionShape3D", true, false)
        var has_ramp := false
        for sh in shapes2:
            if absf((sh as CollisionShape3D).rotation.x) > 0.05:
                has_ramp = true
                break
        print("house stair ramp present: ", has_ramp)
        if not has_ramp:
            failures.append("house missing stair ramp collision")
        var lmin2 := Vector3(1.0e9, 1.0e9, 1.0e9)
        var lmax2 := Vector3(-1.0e9, -1.0e9, -1.0e9)
        var stk: Array = []
        for c9 in house2.get_children():
            stk.append([c9, Transform3D.IDENTITY])
        while not stk.is_empty():
            var it9: Array = stk.pop_back()
            var nd9 := it9[0] as Node
            var px9: Transform3D = it9[1]
            var xf9: Transform3D = px9 * ((nd9 as Node3D).transform if nd9 is Node3D else Transform3D.IDENTITY)
            if nd9 is MeshInstance3D:
                var m9 := nd9 as MeshInstance3D
                if m9.mesh != null:
                    var la9: AABB = xf9 * m9.get_aabb()
                    lmin2 = lmin2.min(la9.position)
                    lmax2 = lmax2.max(la9.position + la9.size)
            for cc9 in nd9.get_children():
                stk.append([cc9, xf9])
        var hxf2 := house2.global_transform
        var slab_good := 0
        var slab_y_local: float = lmin2.y + 3.0
        for probe_frac in [0.0, 0.35, 0.7, 1.0]:
            var lp := Vector3(lerpf(lmin2.x + 2.3, lmax2.x - 0.8, probe_frac), slab_y_local, (lmin2.z + lmax2.z) * 0.5)
            var wp2: Vector3 = hxf2 * lp
            var sq := PhysicsRayQueryParameters3D.create(wp2 + Vector3(0.0, 4.0, 0.0), wp2 - Vector3(0.0, 4.0, 0.0), 0xFFFFFFFF)
            sq.collide_with_bodies = true
            var shit := space.intersect_ray(sq)
            print("slab probe hit: ", shit.get("position", "none"))
            if not shit.is_empty():
                var shy: float = (shit["position"] as Vector3).y
                var local_hit_y: float = (hxf2.affine_inverse() * (shit["position"] as Vector3)).y
                if local_hit_y > lmin2.y + 1.4 and local_hit_y < lmax2.y - 0.1:
                    slab_good += 1
        print("upper floor slab probes good: ", slab_good, "/4")
        if slab_good < 1:
            failures.append("house upper floor slab not hit")
    var road_count := 0
    for rd in get_tree().get_nodes_in_group("capital_roads"):
        if cap_chunk.is_ancestor_of(rd):
            road_count += 1
    print("capital roads: ", road_count)
    if road_count < 4:
        failures.append("capital roads missing: %d" % road_count)

    # Planned settlements: the hash assignment is deterministic and
    # a settled land tile grows frontage houses + settlement roads.
    var sinfo_cap: Dictionary = TerrainChunk.settlement_info(Vector2i(1, 0))
    if str(sinfo_cap.get("tier", "")) != "capital":
        failures.append("settlement_info(1,0) tier not capital")
    var settle_found := false
    var settle_checked := 0
    for pvx in range(-14, 15):
        if settle_found or settle_checked >= 6:
            break
        for pvz in range(-14, 15):
            if settle_found or settle_checked >= 6:
                break
            var pvcoord := Vector2i(pvx, pvz)
            var sinfo_probe: Dictionary = TerrainChunk.settlement_info(pvcoord)
            if not bool(sinfo_probe.get("settled", false)) or bool(sinfo_probe.get("capital", false)):
                continue
            settle_checked += 1
            var pvchunk := TerrainChunk.new()
            pvchunk.build(pvcoord, noise, Callable(), true, false)
            add_child(pvchunk)
            var pvhouses := 0
            for pvhn in get_tree().get_nodes_in_group("houses"):
                if pvchunk.is_ancestor_of(pvhn):
                    pvhouses += 1
            var pvroads := 0
            for pvrn in get_tree().get_nodes_in_group("settlement_roads"):
                if pvchunk.is_ancestor_of(pvrn):
                    pvroads += 1
            print("settlement probe ", pvcoord, " tier=", str(sinfo_probe.get("tier", "?")), " target=", int(sinfo_probe.get("target", 0)), " houses=", pvhouses, " roads=", pvroads)
            if pvhouses >= 3 and pvroads >= 4:
                settle_found = true
            pvchunk.queue_free()
            await get_tree().process_frame
    print("settlement tiles checked: ", settle_checked, " found: ", settle_found)
    if not settle_found:
        failures.append("no planned settlement tile produced houses+roads")
    # Terrain visibility contract (regression guard for the
    # "transparent ground on device" report): Godot front faces
    # wind clockwise seen from above, so the visual mesh uses
    # [a,b,c]/[b,d,c]; the shared terrain material additionally
    # disables culling and transparency so the ground can never
    # vanish due to winding/alpha on any driver.
    var terr_checked := false
    for ch in cap_chunk.get_children():
        var tmi := ch as MeshInstance3D
        if tmi == null or tmi.mesh == null:
            continue
        var tmat_raw: Material = tmi.mesh.surface_get_material(0)
        if tmat_raw == null:
            continue
        var tmat := tmat_raw as BaseMaterial3D
        var tsh := tmat_raw as ShaderMaterial
        if tmat == null and tsh == null:
            continue
        if tmat != null and not tmat.vertex_color_use_as_albedo:
            continue
        terr_checked = true
        if tmat != null:
            print("terrain material cull_mode: ", tmat.cull_mode, " transparency: ", tmat.transparency)
            if tmat.cull_mode != BaseMaterial3D.CULL_DISABLED:
                failures.append("terrain material not cull-disabled: %d" % tmat.cull_mode)
            if tmat.transparency != BaseMaterial3D.TRANSPARENCY_DISABLED:
                failures.append("terrain material transparency enabled: %d" % tmat.transparency)
        else:
            var shader_path: String = tsh.shader.resource_path if tsh.shader != null else "null"
            print("terrain material shader: ", shader_path)
            if not shader_path.ends_with("terrain.gdshader"):
                failures.append("terrain shader unexpected: " + shader_path)
        var tarr: Array = tmi.mesh.surface_get_arrays(0)
        var tverts: PackedVector3Array = tarr[Mesh.ARRAY_VERTEX]
        var tind: PackedInt32Array = tarr[Mesh.ARRAY_INDEX]
        if tind.size() >= 3 and tverts.size() > 2:
            var tv0: Vector3 = tverts[tind[0]]
            var tv1: Vector3 = tverts[tind[1]]
            var tv2: Vector3 = tverts[tind[2]]
            var tcross: Vector3 = (tv1 - tv0).cross(tv2 - tv0)
            print("terrain first-triangle winding cross.y: ", tcross.y)
            if tcross.y >= 0.0:
                failures.append("terrain winding not clockwise-from-above (cross.y=%f)" % tcross.y)
        break
    if not terr_checked:
        failures.append("terrain mesh/material not found in capital chunk")

    if cap_chunk.find_child("Treasure", true, false) == null:
        failures.append("capital treasure chest missing")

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
    var found_treasure := false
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
                if probe_chunk.find_child("Treasure", true, false) != null:
                    found_treasure = true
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
    if not found_treasure:
        failures.append("no treasure chest in ruin chunks")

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
        # Web-parity known answers: heights generated by the
        # preview's own JS terrain modules (SEA-2026) — guards the
        # GDScript port of the height field and colour helpers.
        var golden := [
            [0.0, 0.0, 13.0],
            [120.0, 40.0, -11.897312745292552],
            [-350.0, -900.0, -26.657059506382733],
            [8000.0, 3000.0, -2.648312245021998],
            [-45000.0, 20000.0, -13.645091225713594],
            [612.0, -1543.0, -34.22604497357491],
            [-12000.0, -8000.0, 6.195265196315985],
        ]
        for gp in golden:
            var gold_x: float = gp[0]
            var gold_z: float = gp[1]
            var gold_exp: float = gp[2]
            var gold_h: float = noise.height_at(gold_x, gold_z)
            print("golden height ", gold_x, ",", gold_z, ": ", gold_h, " expected ", gold_exp)
            if absf(gold_h - gold_exp) > 0.02:
                failures.append("height parity mismatch at (%s,%s): got %f want %f" % [str(gold_x), str(gold_z), gold_h, gold_exp])
        var gmoist: float = noise.moisture_at(120.0, 40.0)
        print("golden moisture: ", gmoist)
        if absf(gmoist - 0.26575275240568497) > 0.002:
            failures.append("moisture parity mismatch: %f" % gmoist)
        var gseed: int = SeaNoise.noise_seed_for("wind")
        if gseed != 3617299972:
            failures.append("wind seed hash mismatch: %d" % gseed)
        var ghsl: Color = TerrainChunk._hsl(0.27, 0.43, 0.34)
        print("hsl grass: ", ghsl)
        if absf(ghsl.r - 0.304918) > 0.01 or absf(ghsl.g - 0.486206) > 0.01 or absf(ghsl.b - 0.193806) > 0.01:
            failures.append("hsl helper mismatch: %s" % str(ghsl))
        var cdeep: Color = TerrainChunk._color_for_height(-30.0, 0.5, 0.0, 0.0)
        var csand: Color = TerrainChunk._color_for_height(0.8, 0.5, 0.0, 0.0)
        var chigh: Color = TerrainChunk._color_for_height(45.0, 0.5, 0.0, 0.0)
        print("terrain colors deep/sand/high: ", cdeep, " ", csand, " ", chigh)
        if not (cdeep.b > cdeep.r and (cdeep.r + cdeep.g + cdeep.b) < 0.75):
            failures.append("deep seabed colour wrong: %s" % str(cdeep))
        if not (csand.r > csand.g and csand.g > csand.b):
            failures.append("beach sand colour wrong: %s" % str(csand))
        if not ((chigh.r + chigh.g + chigh.b) < 1.6):
            failures.append("high altitude should be rock (snow is shader-side): %s" % str(chigh))
        var terr_mat := TerrainChunk._terrain_mat as ShaderMaterial
        if terr_mat == null:
            failures.append("terrain material is not the detail shader")
        elif terr_mat.get_shader_parameter("detail_map") == null or terr_mat.get_shader_parameter("surface_map") == null or terr_mat.get_shader_parameter("bump_map") == null:
            failures.append("terrain detail textures unset")
        # Baked photo textures (assets/textures/*.dat): must load
        # at expected sizes here; on device they ship raw via the
        # export include filter (the CI strip step asserts).
        var baked_surface := TerrainChunk.load_baked_texture("terrain_surface.dat")
        var baked_detail := TerrainChunk.load_baked_texture("terrain_detail.dat")
        var baked_bump := TerrainChunk.load_baked_texture("terrain_bump.dat")
        var baked_water := TerrainChunk.load_baked_texture("water_normal.dat")
        if baked_surface == null or baked_surface.get_width() != 512:
            failures.append("baked terrain_surface texture bad")
        if baked_detail == null or baked_detail.get_width() != 512:
            failures.append("baked terrain_detail texture bad")
        if baked_bump == null or baked_bump.get_width() != 512:
            failures.append("baked terrain_bump texture bad")
        if baked_water == null or baked_water.get_width() != 256:
            failures.append("baked water_normal texture bad")
        print("baked textures: surface=", baked_surface, " water=", baked_water)
        # Grass tufts mirror the preview: three tilted blade
        # cones with vertex colours (45 verts), vertex-colour
        # material, no shadow casting.
        var tuft_mesh := TerrainChunk._grass_tuft_mesh
        if tuft_mesh == null:
            failures.append("grass tuft mesh missing")
        else:
            var tuft_arrs: Array = tuft_mesh.surface_get_arrays(0)
            var tuft_colors: PackedColorArray = tuft_arrs[Mesh.ARRAY_COLOR]
            var tuft_verts: PackedVector3Array = tuft_arrs[Mesh.ARRAY_VERTEX]
            print("grass tuft verts=", tuft_verts.size(), " colors=", tuft_colors.size())
            if tuft_verts.size() != 45 or tuft_colors.is_empty():
                failures.append("grass tuft mesh not preview 3-cone fan")
        var tuft_mat := TerrainChunk._grass_tuft_mat as StandardMaterial3D
        if tuft_mat == null or not tuft_mat.vertex_color_use_as_albedo:
            failures.append("grass tuft material not vertex-coloured")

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
            # NOTE: Input.parse_input_event does not dispatch to
            # _input/GUI under the headless CI display server
            # (verified empirically: joystick id stayed -2), so the
            # handlers are exercised directly here. Layout is
            # asserted via rects above; on device, OS touch reaches
            # _input through the engine's standard viewport path.
            var joy_start := Vector2(vp_size.x * 0.15, vp_size.y * 0.75)
            var tev := InputEventScreenTouch.new()
            tev.index = 7
            tev.position = joy_start
            tev.pressed = true
            tc._input(tev)
            print("joystick id after touch press: ", tc.get("_joy_id"))
            var dev := InputEventScreenDrag.new()
            dev.index = 7
            dev.position = joy_start + Vector2(60.0, -40.0)
            dev.relative = Vector2(60.0, -40.0)
            tc._input(dev)
            print("joystick move_axis after drag: ", tc.move_axis)
            if tc.move_axis.length() < 0.15:
                failures.append("joystick unresponsive: move_axis=%s" % str(tc.move_axis))
            var tev2 := InputEventScreenTouch.new()
            tev2.index = 7
            tev2.position = joy_start
            tev2.pressed = false
            tc._input(tev2)
            if fly_btn != null:
                fly_btn.emit_signal("button_down")
                await get_tree().process_frame
                await get_tree().physics_frame
                await get_tree().physics_frame
                var pmode: int = int(pl.get("mode"))
                print("mode after FLY press: ", pmode)
                if pmode != 2:
                    failures.append("FLY button did not toggle fly mode (mode=%d)" % pmode)
            else:
                failures.append("FLY/WALK mode button not found")

        # Moon, save roundtrip, and world-map toggle.
        if world.find_child("Moon", true, false) == null:
            failures.append("moon missing from world scene")
        # Ocean visibility contract: a large PlaneMesh with a live
        # shader at water level (regression guard for the
        # "transparent sea on device" report).
        var ocean_checked := false
        for omi in world.find_children("*", "MeshInstance3D", true, false):
            var om_node := omi as MeshInstance3D
            var pm := om_node.mesh as PlaneMesh
            if pm == null or pm.size.x < 1000.0:
                continue
            ocean_checked = true
            var omat := pm.material as ShaderMaterial
            var oshader_ok: bool = omat != null and omat.shader != null
            print("ocean plane size: ", pm.size, " shader ok: ", oshader_ok, " y: ", om_node.global_position.y)
            if not oshader_ok:
                failures.append("ocean shader material missing/invalid")
            if absf(om_node.global_position.y) > 1.0:
                failures.append("ocean not at water level: y=%f" % om_node.global_position.y)
            break
        if not ocean_checked:
            failures.append("ocean plane not found")
        var omat_live := world.get("_ocean_mat") as ShaderMaterial
        if omat_live == null:
            failures.append("ocean material missing on world")
        else:
            world.call("_begin_depth_fill")
            var drain_guard := 0
            while bool(world.get("_depth_fill_active")) and drain_guard < 100:
                world.call("_fill_depth_rows", 120000)
                drain_guard += 1
            var dtex = omat_live.get_shader_parameter("terrain_height")
            var denabled: float = float(omat_live.get_shader_parameter("depth_enabled"))
            var dcenter: Vector2 = omat_live.get_shader_parameter("depth_center")
            var opl := (world.get("_ocean") as MeshInstance3D).mesh as PlaneMesh
            print("ocean depth tex: ", dtex != null, " enabled: ", denabled, " center: ", dcenter, " subdiv: ", opl.subdivide_width if opl != null else -1)
            if dtex == null:
                failures.append("ocean terrain_height texture missing")
            if denabled < 0.5:
                failures.append("ocean depth disabled at sea level")
            if dcenter.distance_to(Vector2(pl.global_position.x, pl.global_position.z)) > 2.0:
                failures.append("ocean depth center mismatch: %s" % str(dcenter))
            if opl == null or opl.subdivide_width < 64:
                failures.append("ocean plane subdivision too coarse")

        world.call("_save_game")
        var cfg := ConfigFile.new()
        var cfg_err := cfg.load("user://seaworld_save.cfg")
        if cfg_err != OK:
            failures.append("save file load failed: %d" % cfg_err)
        elif not cfg.has_section_key("player", "pos"):
            failures.append("save missing player pos")
        else:
            var saved_pos: Vector3 = cfg.get_value("player", "pos")
            var cur_pos: Vector3 = pl.global_position
            print("saved pos: ", saved_pos, " current: ", cur_pos)
            if saved_pos.distance_to(cur_pos) > 3.0:
                failures.append("saved pos mismatch: %s vs %s" % [str(saved_pos), str(cur_pos)])
        var wmap := get_tree().get_first_node_in_group("world_map") as WorldMap
        if wmap == null:
            failures.append("world map missing")
        else:
            wmap.refresh()
            var cell_count: int = (wmap.get("_cells") as Array).size()
            print("world map cells: ", cell_count)
            if cell_count != 5184:
                failures.append("world map grid wrong size: %d" % cell_count)
            tc.call("_on_map_down")
            await get_tree().process_frame
            await get_tree().process_frame
            print("world map visible after toggle: ", wmap.visible)
            if not wmap.visible:
                failures.append("world map did not open")
            tc.call("_on_map_down")
            await get_tree().process_frame
            await get_tree().process_frame
            if wmap.visible:
                failures.append("world map did not close")

        # Underwater sea state: fog must thicken/blue and the ocean
        # shader must switch to its from-below transparent mode.
        if omat_live != null:
            var saved_pos := pl.global_position
            pl.set_physics_process(false)
            pl.global_position = Vector3(saved_pos.x, -6.0, saved_pos.z)
            world.set("_underwater_amt", 1.0)
            world.call("_update_sun")
            world.call("_sync_ocean_uniforms")
            var uw_amt: float = float(omat_live.get_shader_parameter("underwater_amt"))
            var env2 := world.get("_env") as Environment
            print("underwater amt uniform: ", uw_amt, " fog density: ", env2.fog_density, " sky affect: ", env2.fog_sky_affect)
            if uw_amt < 0.99:
                failures.append("underwater_amt uniform did not rise: %f" % uw_amt)
            if env2.fog_density < 0.008:
                failures.append("underwater fog too thin: %f" % env2.fog_density)
            if env2.fog_sky_affect > 0.05:
                failures.append("underwater fog sky affect not zero: %f" % env2.fog_sky_affect)
            pl.global_position = saved_pos
            pl.set_physics_process(true)
            world.set("_underwater_amt", 0.0)
            world.call("_update_sun")

        # Day/night simulation + wind-driven sea (web parity).
        var sun_node := world.get("_sun") as DirectionalLight3D
        world.set("_day_t", 0.25)
        world.call("_update_sun")
        var env3 := world.get("_env") as Environment
        print("noon: day=", world.get("_dn_day"), " sun energy=", sun_node.light_energy, " sunvec y=", (world.get("_sun_vec") as Vector3).y, " ambient=", env3.ambient_light_energy, " ambcol=", env3.ambient_light_color, " ambsrc=", env3.ambient_light_source)
        if float(world.get("_dn_day")) < 0.9:
            failures.append("noon day factor low")
        if sun_node.light_energy < 0.8 or sun_node.light_energy > 1.3:
            failures.append("noon sun energy out of web-matched range: %f" % sun_node.light_energy)
        if int(env3.ambient_light_source) != Environment.AMBIENT_SOURCE_COLOR:
            failures.append("ambient not explicit colour source")
        if env3.ambient_light_energy < 0.7 or env3.ambient_light_energy > 1.0:
            failures.append("noon ambient energy out of web-matched range: %f" % env3.ambient_light_energy)
        if env3.ambient_light_color.get_luminance() < 0.35:
            failures.append("noon ambient colour dark: %s" % str(env3.ambient_light_color))
        if (world.get("_sky_mat") as ShaderMaterial).get_shader_parameter("sun_dir") == null:
            failures.append("sky dome sun_dir uniform unset")
        world.call("_sync_ocean_uniforms")
        var omat := world.get("_ocean_mat") as ShaderMaterial
        print("ocean reflection noon: zenith=", omat.get_shader_parameter("zenith_color"), " glitter=", omat.get_shader_parameter("glitter_amt"))
        if omat.get_shader_parameter("zenith_color") == null:
            failures.append("ocean zenith_color uniform unset")
        if float(omat.get_shader_parameter("glitter_amt")) < 0.8:
            failures.append("noon ocean glitter low: %s" % str(omat.get_shader_parameter("glitter_amt")))
        world.set("_day_t", 0.0)
        world.call("_update_sun")
        var dusk_col := sun_node.light_color
        print("sunrise sun color: ", dusk_col, " dusk=", world.get("_dn_dusk"))
        if not (dusk_col.r > dusk_col.g + 0.1 and dusk_col.g > dusk_col.b):
            failures.append("sunrise not warm: %s" % str(dusk_col))
        world.set("_day_t", 0.75)
        world.call("_update_sun")
        var night_travel: Vector3 = -sun_node.global_transform.basis.z
        var moon_v: Vector3 = world.get("_moon_vec")
        print("midnight: day=", world.get("_dn_day"), " energy=", sun_node.light_energy, " travel.dot(-moon)=", night_travel.dot(-moon_v), " ambient=", env3.ambient_light_energy)
        if env3.ambient_light_energy < 0.75:
            failures.append("night ambient floor too low: %f" % env3.ambient_light_energy)
        if float(world.get("_dn_day")) > 0.1:
            failures.append("midnight day factor high")
        if night_travel.dot(-moon_v) < 0.9:
            failures.append("midnight light not from moon dir")
        world.call("_sync_ocean_uniforms")
        print("ocean reflection midnight: glitter=", omat.get_shader_parameter("glitter_amt"))
        if float(omat.get_shader_parameter("glitter_amt")) < 0.25:
            failures.append("midnight moon glitter path missing")
        var wdir_v: Vector2 = world.get("_wind_dir2")
        if absf(wdir_v.length() - 1.0) > 0.01:
            failures.append("wind dir not unit: %s" % str(wdir_v))
        var wamp: float = float(world.get("_wave_amp_now"))
        if wamp < 0.35 or wamp > 2.8:
            failures.append("wave amp out of range: %f" % wamp)
        print("wind dir: ", wdir_v, " speed: ", world.get("_wind_speed_ms"), " amp: ", wamp, " cover: ", world.get("_cloud_cover"))
        # Swim bobbing: teleport over deep water, expect camera bob.
        var deep_spot := Vector2.ZERO
        var found_deep := false
        for step2 in range(400):
            var ang2: float = float(step2) * 2.39996
            var rad2: float = 20.0 + float(step2) * 3.0
            var cx2: float = cos(ang2) * rad2
            var cz2: float = sin(ang2) * rad2
            if noise.height_at(cx2, cz2) < -12.0:
                deep_spot = Vector2(cx2, cz2)
                found_deep = true
                break
        if not found_deep:
            failures.append("no deep water spot for bobbing test")
        else:
            var saved_pos2: Vector3 = pl.global_position
            pl.set("mode", 1)
            pl.set("wave_dir", world.get("_wind_dir2"))
            pl.set("wind_speed01", world.get("_wind_speed01"))
            pl.set("wave_amp", world.get("_wave_amp_now"))
            pl.set("wind_speed_ms", world.get("_wind_speed_ms"))
            pl.set("sim_time", world.get("_sim_time"))
            pl.global_position = Vector3(deep_spot.x, -0.5, deep_spot.y)
            pl.velocity = Vector3.ZERO
            for fi in 12:
                await get_tree().physics_frame
            var cam2 := pl.get("_camera") as Camera3D
            var wh_now: float = float(pl.call("_wave_height", pl.global_position.x, pl.global_position.z))
            print("swim bob: cam y=", cam2.position.y, " expected~", wh_now * 0.55, " roll=", cam2.rotation.z, " mode=", pl.get("mode"))
            if absf(cam2.position.y - wh_now * 0.55) > 0.12:
                failures.append("swim bob mismatch: cam.y=%f wave=%f" % [cam2.position.y, wh_now])
            if absf(cam2.rotation.z) > 0.081:
                failures.append("swim roll out of clamp: %f" % cam2.rotation.z)
            print("camera fov: ", cam2.fov, " shadow dist: ", sun_node.directional_shadow_max_distance)
            if absf(cam2.fov - 60.0) > 0.1:
                failures.append("camera fov not web 60: %f" % cam2.fov)
            if sun_node.directional_shadow_max_distance < 230.0:
                failures.append("shadow distance too low: %f" % sun_node.directional_shadow_max_distance)
            pl.global_position = saved_pos2
            pl.velocity = Vector3.ZERO
        world.set("_day_t", 0.22)
        world.set("_season01", 0.5)
        world.call("_update_sun")
        var terr_mat2 := TerrainChunk._terrain_mat as ShaderMaterial
        print("terrain uniforms: cloud_darken=", terr_mat2.get_shader_parameter("cloud_darken"), " snow_amount=", terr_mat2.get_shader_parameter("snow_amount"), " sand_time=", terr_mat2.get_shader_parameter("sand_time"))
        if terr_mat2.get_shader_parameter("cloud_darken") == null or float(terr_mat2.get_shader_parameter("cloud_darken")) < 0.05:
            failures.append("terrain cloud shadow darken too low: %s" % str(terr_mat2.get_shader_parameter("cloud_darken")))
        var leaf_alb: Color = TerrainChunk.vegetation_albedo()
        print("autumn leaf albedo: ", leaf_alb)
        if leaf_alb.r < 0.16:
            failures.append("autumn vegetation tint not applied: %s" % str(leaf_alb))

        # Boot/downloader scene (separate assets pack): loads with
        # autostart off, exposes a sane pack URL, and handles a
        # missing pack gracefully.
        var boot_scene := load("res://scenes/boot.tscn") as PackedScene
        if boot_scene == null:
            failures.append("boot scene missing")
        else:
            var boot := boot_scene.instantiate()
            boot.set("autostart", false)
            add_child(boot)
            await get_tree().process_frame
            var boot_url: String = str(boot.call("pack_url"))
            var boot_sha: String = str(boot.call("expected_sha"))
            var boot_ready: bool = bool(boot.call("_pack_ready"))
            print("boot: url=", boot_url, " sha=", boot_sha, " pack_ready=", boot_ready)
            if not boot_url.begins_with("https://github.com/"):
                failures.append("boot pack url bad: " + boot_url)
            var boot_mounted: bool = bool(boot.call("_mount_pack"))
            print("boot mounted in smoke env (want false): ", boot_mounted)
            if boot_mounted:
                failures.append("boot mounted a pack that should not exist in smoke env")
            var boot_probe: bool = bool(boot.call("_probe_pack"))
            print("boot probe in smoke env (disk files exist, any value ok): ", boot_probe)
            # Pack version gate: a pack left by an older APK must be
            # rejected (a mounted pack shadows the shell's newer
            # code/shaders, so an APK update would otherwise change
            # nothing on device), while the current pack passes.
            var bfresh_cur: bool = bool(boot.call("pack_is_fresh", "abc123", "ABC123", 100, 100))
            var bfresh_stale: bool = bool(boot.call("pack_is_fresh", "old999", "abc123", 100, 100))
            var bfresh_nomarker: bool = bool(boot.call("pack_is_fresh", "", "abc123", 100, 100))
            var bfresh_trunc: bool = bool(boot.call("pack_is_fresh", "abc123", "abc123", 50, 100))
            var bfresh_dev: bool = bool(boot.call("pack_is_fresh", "", "", 100, 0))
            print("boot pack gate: cur=", bfresh_cur, " stale=", bfresh_stale, " nomarker=", bfresh_nomarker, " trunc=", bfresh_trunc, " dev=", bfresh_dev)
            if not bfresh_cur or bfresh_stale or bfresh_nomarker or bfresh_trunc or not bfresh_dev:
                failures.append("boot pack freshness gate wrong")
            boot.queue_free()
            await get_tree().process_frame

        world.queue_free()

    if failures.is_empty():
        print("SMOKE TEST PASSED: noise deterministic, land+ocean present, heightfield aligned, world boots and player stands on terrain")
        get_tree().quit(0)
    else:
        for f in failures:
            push_error(f)
        print("SMOKE TEST FAILED: ", failures)
        get_tree().quit(1)
