"""Pure Python building-spec validation, independent of Blender's bpy module."""
from __future__ import annotations

import json
import math
import re
from pathlib import Path
from typing import Any


class BuildingSpecError(ValueError):
    """Raised when a building cannot be baked safely."""


def _number(value: Any, label: str) -> float:
    try:
        result = float(value)
    except (TypeError, ValueError) as error:
        raise BuildingSpecError(f"{label} must be a number") from error
    if not math.isfinite(result):
        raise BuildingSpecError(f"{label} must be finite")
    return result


def _position(value: Any, index: int) -> dict[str, float]:
    if isinstance(value, dict):
        return {
            "x": _number(value.get("x", 0), f"building {index} position.x"),
            "y": _number(value.get("y", 0), f"building {index} position.y"),
            "z": _number(value.get("z", value.get("y", 0)), f"building {index} position.z"),
        }
    if isinstance(value, (list, tuple)) and len(value) >= 2:
        return {
            "x": _number(value[0], f"building {index} position[0]"),
            "y": _number(value[1], f"building {index} position[1]"),
            "z": _number(value[2], f"building {index} position[2]") if len(value) > 2
            else _number(value[1], f"building {index} position[1]"),
        }
    raise BuildingSpecError(f"building {index} position must be an object or [x, y, z] array")


def buildings_from_document(document: Any) -> list[Any]:
    """Accept a plain list, city data, CLI document, or spawn blueprint."""
    if isinstance(document, list):
        return document
    if not isinstance(document, dict):
        raise BuildingSpecError("building input must be an object or array")
    if isinstance(document.get("buildings"), list):
        return document["buildings"]
    if isinstance(document.get("data"), dict):
        return buildings_from_document(document["data"])
    if isinstance(document.get("settlement"), dict):
        return buildings_from_document(document["settlement"])
    raise BuildingSpecError("No buildings array found in input")


def load_buildings(path: Path) -> list[Any]:
    return buildings_from_document(json.loads(path.read_text(encoding="utf-8")))


def safe_building_id(value: Any, index: int) -> str:
    raw = str(value if value is not None else f"building-{index + 1}")
    safe = re.sub(r"[^A-Za-z0-9_.-]+", "_", raw).strip("._-")
    if safe in {"", ".", ".."}:
        safe = f"building-{index + 1}"
    return safe


BUILDING_TYPES = frozenset({"flat", "courtyard", "dome", "tower"})


def validate_building(building: Any, index: int) -> dict[str, Any]:
    if not isinstance(building, dict):
        raise BuildingSpecError(f"building {index} must be an object")
    position = _position(building.get("position", building), index)
    building_type = building.get("type", "flat")
    if not isinstance(building_type, str) or building_type not in BUILDING_TYPES:
        raise BuildingSpecError(f"building {index} has unsupported type {building_type}")
    dimensions = {
        "width": building.get("width", building.get("w", 4)),
        "depth": building.get("depth", building.get("d", 4)),
        "height": building.get("height", building.get("h", 3.2)),
    }
    validated_dimensions = {
        key: _number(value, f"building {index} {key}") for key, value in dimensions.items()
    }
    for key in ("width", "depth", "height"):
        if validated_dimensions[key] <= 0:
            raise BuildingSpecError(f"building {index} has invalid {key}")

    if "roofHeight" in building:
        roof_height = building["roofHeight"]
    elif building_type == "dome":
        roof_height = min(validated_dimensions["width"], validated_dimensions["depth"]) * 0.3 + 0.35
    else:
        roof_height = 0.45
    validated_dimensions["roofHeight"] = _number(roof_height, f"building {index} roofHeight")
    if validated_dimensions["roofHeight"] <= 0:
        raise BuildingSpecError(f"building {index} has invalid roofHeight")

    result = dict(building)
    result.update(validated_dimensions)
    result["type"] = building_type
    if building_type == "dome":
        result["domeRadius"] = _number(
            building.get("domeRadius", min(validated_dimensions["width"], validated_dimensions["depth"]) * 0.3),
            f"building {index} domeRadius",
        )
        if result["domeRadius"] <= 0:
            raise BuildingSpecError(f"building {index} has invalid domeRadius")
    result["id"] = safe_building_id(building.get("id"), index)
    result["position"] = position
    result["rotation"] = _number(
        building.get("rotation", building.get("rot", 0)), f"building {index} rotation")
    return result


def validate_buildings(document: Any) -> list[dict[str, Any]]:
    buildings = [validate_building(item, index) for index, item in enumerate(buildings_from_document(document))]
    if not buildings:
        raise BuildingSpecError("input contains no buildings")
    return buildings


def collider_for(building: dict[str, Any]) -> dict[str, Any]:
    """Return a simple game-space Y-up box collider for a validated building."""
    position = building["position"]
    return {
        "type": "box",
        "center": {
            "x": position["x"],
            "y": position["y"] + building["height"] / 2,
            "z": position["z"],
        },
        "halfExtents": {
            "x": building["width"] / 2,
            "y": building["height"] / 2,
            "z": building["depth"] / 2,
        },
        "rotationY": building["rotation"],
    }
