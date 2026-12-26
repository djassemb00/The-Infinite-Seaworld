"""Blender 4.x headless building baker.

Run with:
  blender --background --python tools/blender/bake_buildings.py -- \
    build/blueprints/city.json --out-dir build/buildings

The input may be a normalized city document, a spawn blueprint with
settlement.buildings, or a plain list of building specifications.
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path
from typing import Any

import bpy

try:
    from .building_spec import collider_for, load_buildings, validate_buildings
except ImportError:  # Direct execution by Blender --python.
    from building_spec import collider_for, load_buildings, validate_buildings


def parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("--out-dir", type=Path, default=Path("build/buildings"))
    return parser.parse_args(argv)


def material(name: str, color: tuple[float, float, float, float]):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = color
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = color
        bsdf.inputs["Roughness"].default_value = 0.85
    return mat


def cube(name: str, location: tuple[float, float, float], dimensions: tuple[float, float, float],
         mat, rotation: float = 0.0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=location)
    obj = bpy.context.object
    obj.name = name
    obj.dimensions = dimensions
    obj.rotation_euler[2] = rotation
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(mat)
    return obj


def local_location(building: dict[str, Any], x: float, y: float, z: float) -> tuple[float, float, float]:
    """Convert game-local X/Y/Z coordinates to Blender world coordinates."""
    position = building["position"]
    rotation = building["rotation"]
    cosine, sine = math.cos(rotation), math.sin(rotation)
    return (
        position["x"] + cosine * x + sine * z,
        position["z"] - sine * x + cosine * z,
        position["y"] + y,
    )


def local_box(objects: list[Any], building: dict[str, Any], name: str,
              location: tuple[float, float, float], dimensions: tuple[float, float, float], mat) -> Any:
    # dimensions use game order X/width, Y/height, Z/depth; Blender is Z-up.
    obj = cube(name, local_location(building, *location),
               (dimensions[0], dimensions[2], dimensions[1]), mat, building["rotation"])
    objects.append(obj)
    return obj


def add_parapets(objects: list[Any], building: dict[str, Any], lod: int, mat) -> None:
    width, depth, height = building["width"], building["depth"], building["height"]
    y = height + 0.34
    for side in (-1, 1):
        local_box(objects, building, f"LOD{lod}_parapet_x{side}", (side * width / 2, y, 0),
                  (0.16, 0.48, depth + 0.2), mat)
        local_box(objects, building, f"LOD{lod}_parapet_z{side}", (0, y, side * depth / 2),
                  (width + 0.2, 0.48, 0.16), mat)


def build_lod(building: dict[str, Any], lod: int, mats: dict[str, Any]) -> list[Any]:
    # Blender is Z-up; glTF's Y-up export converts back to the game convention.
    width, depth, height = building["width"], building["depth"], building["height"]
    building_type = building.get("type", "flat")
    objects: list[Any] = []

    if building_type == "courtyard":
        opening_width = max(1.1, width * 0.36)
        opening_depth = max(1.1, depth * 0.36)
        side_width = (width - opening_width) / 2
        end_depth = (depth - opening_depth) / 2
        side_offset = width / 2 - side_width / 2
        end_offset = depth / 2 - end_depth / 2
        for side in (-1, 1):
            local_box(objects, building, f"LOD{lod}_court_side{side}",
                      (side * side_offset, height / 2, 0), (side_width, height, depth), mats["wall"])
            local_box(objects, building, f"LOD{lod}_court_end{side}",
                      (0, height / 2, side * end_offset), (opening_width, height, end_depth), mats["wall"])
            if lod < 2:
                local_box(objects, building, f"LOD{lod}_court_roof_side{side}",
                          (side * side_offset, height + 0.08, 0),
                          (side_width + 0.08, 0.16, depth + 0.16), mats["roof"])
                local_box(objects, building, f"LOD{lod}_court_roof_end{side}",
                          (0, height + 0.08, side * end_offset),
                          (opening_width, 0.16, end_depth + 0.08), mats["roof"])
                local_box(objects, building, f"LOD{lod}_court_inner_x{side}",
                          (side * opening_width / 2, height + 0.27, 0),
                          (0.12, 0.34, opening_depth), mats["wall"])
                local_box(objects, building, f"LOD{lod}_court_inner_z{side}",
                          (0, height + 0.27, side * opening_depth / 2),
                          (opening_width, 0.34, 0.12), mats["wall"])
        if lod < 2:
            add_parapets(objects, building, lod, mats["wall"])
    else:
        local_box(objects, building, f"LOD{lod}_walls", (0, height / 2, 0),
                  (width, height, depth), mats["wall"])
        if lod < 2:
            local_box(objects, building, f"LOD{lod}_roof", (0, height + 0.08, 0),
                      (width + 0.18, 0.16, depth + 0.18), mats["roof"])
            add_parapets(objects, building, lod, mats["wall"])

    if lod < 2 and building_type == "dome":
        radius = building.get("domeRadius", min(width, depth) * 0.3)
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=16, radius=radius, depth=0.35,
            location=local_location(building, 0, height + 0.25, 0),
        )
        drum = bpy.context.object
        drum.name = f"LOD{lod}_dome_drum"
        drum.data.materials.append(mats["roof"])
        objects.append(drum)
        bpy.ops.mesh.primitive_uv_sphere_add(
            segments=16, ring_count=8, radius=radius,
            location=local_location(building, 0, height + 0.4, 0),
        )
        dome = bpy.context.object
        dome.name = f"LOD{lod}_dome"
        dome.scale.z = 0.8
        dome.data.materials.append(mats["dome"])
        objects.append(dome)

    if lod == 0:
        is_courtyard = building_type == "courtyard"
        door_x = 0 if is_courtyard else building.get("doorOffset", 0)
        front_z = depth / 2 + 0.11
        local_box(objects, building, "LOD0_door", (door_x, 1.15, front_z),
                  (0.9, 1.9, 0.16), mats["door"])
        if is_courtyard:
            window_x = opening_width / 2 + side_width / 2
        else:
            window_x = -width * 0.25 if door_x >= 0 else width * 0.25
        local_box(objects, building, "LOD0_window", (window_x, height * 0.58, front_z),
                  (0.55, 0.65, 0.14), mats["window"])
        if building_type == "tower":
            local_box(objects, building, "LOD0_side_window", (width / 2 + 0.08, height * 0.62, 0),
                      (0.14, 0.65, 0.55), mats["window"])
        if building.get("roofAccess") and building_type != "dome":
            local_box(objects, building, "LOD0_roof_access",
                      (width * 0.22, height + 0.65, -depth * 0.22),
                      (1.1, 0.9, 1.1), mats["wall"])
    return objects


def export_lod(building: dict[str, Any], lod: int, out_dir: Path, mats: dict[str, Any]) -> str:
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    objects = build_lod(building, lod, mats)
    # Export each building around its own origin. The Unity instance applies
    # the manifest position, so world-space Blender locations must not be baked
    # into the GLB a second time.
    position = building["position"]
    for obj in objects:
        obj.location.x -= position["x"]
        obj.location.y -= position["z"]
        obj.location.z -= position["y"]
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    filename = f"{building['id']}.lod{lod}.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(out_dir / filename),
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
    )
    return filename


def main() -> None:
    args = parse_args()
    buildings = validate_buildings(load_buildings(args.input))
    args.out_dir.mkdir(parents=True, exist_ok=True)
    mats = {
        "wall": material("SeaWorldWall", (0.72, 0.65, 0.50, 1)),
        "roof": material("SeaWorldRoof", (0.66, 0.59, 0.47, 1)),
        "dome": material("SeaWorldDome", (0.50, 0.57, 0.50, 1)),
        "door": material("SeaWorldDoor", (0.12, 0.07, 0.04, 1)),
        "window": material("SeaWorldWindow", (0.25, 0.65, 0.70, 1)),
    }
    manifest = {"schema": "sea-world-building-manifest", "schemaVersion": 1, "buildings": []}
    for building in buildings:
        record = {
            "id": building["id"],
            "position": building["position"],
            "rotation": building["rotation"],
            "type": building["type"],
            "roofHeight": building["roofHeight"],
            "domeRadius": building.get("domeRadius", 0),
            "files": {
                f"lod{lod}": export_lod(building, lod, args.out_dir, mats)
                for lod in range(3)
            },
            "collider": collider_for(building),
        }
        manifest["buildings"].append(record)
    (args.out_dir / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Baked {len(buildings)} buildings into {args.out_dir}")


if __name__ == "__main__":
    main()
