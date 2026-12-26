import unittest

from tools.blender.building_spec import (
    BuildingSpecError,
    collider_for,
    safe_building_id,
    validate_buildings,
)


class BuildingSpecTests(unittest.TestCase):
    def test_accepts_cli_document_and_aliases(self):
        document = {
            "schema": "sea-world-blueprint",
            "data": {
                "kind": "city",
                "buildings": [{"id": "house", "x": 1, "y": 2, "z": 3, "w": 4, "d": 5, "h": 6}],
            },
        }
        buildings = validate_buildings(document)
        self.assertEqual(len(buildings), 1)
        self.assertEqual(buildings[0]["position"], {"x": 1, "y": 2, "z": 3})
        self.assertEqual(buildings[0]["width"], 4)
        self.assertEqual(buildings[0]["height"], 6)

    def test_accepts_spawn_blueprint_and_array_position(self):
        document = {"settlement": {"buildings": [{"position": [1, 2, 3], "width": 2, "depth": 3, "height": 4}]}}
        buildings = validate_buildings(document)
        self.assertEqual(buildings[0]["position"]["z"], 3)

    def test_rejects_invalid_dimensions_and_empty_input(self):
        with self.assertRaises(BuildingSpecError):
            validate_buildings({"buildings": [{"width": -1}]})
        with self.assertRaises(BuildingSpecError):
            validate_buildings({"buildings": []})

    def test_collider_is_game_space_box(self):
        building = validate_buildings({"buildings": [{"position": {"x": 2, "y": 4, "z": 6}, "width": 4, "depth": 6, "height": 8}]})[0]
        collider = collider_for(building)
        self.assertEqual(collider["type"], "box")
        self.assertEqual(collider["center"], {"x": 2, "y": 8, "z": 6})
        self.assertEqual(collider["halfExtents"], {"x": 2, "y": 4, "z": 3})

    def test_preserves_organic_building_types_and_roof_defaults(self):
        buildings = validate_buildings({"buildings": [
            {"id": "flat", "width": 4, "depth": 3, "height": 3},
            {"id": "court", "type": "courtyard", "width": 5, "depth": 4, "height": 6},
            {"id": "dome", "type": "dome", "width": 4, "depth": 4, "height": 3, "domeRadius": 1.2},
        ]})
        self.assertEqual(buildings[0]["type"], "flat")
        self.assertEqual(buildings[0]["roofHeight"], 0.45)
        self.assertEqual(buildings[1]["type"], "courtyard")
        self.assertEqual(buildings[2]["domeRadius"], 1.2)
        self.assertGreater(buildings[2]["roofHeight"], 0)
        with self.assertRaises(BuildingSpecError):
            validate_buildings({"buildings": [{"type": "cone"}]})

    def test_ids_cannot_escape_output_directory(self):
        self.assertNotIn("..", safe_building_id("../house", 0))
        self.assertNotIn("/", safe_building_id("a/b", 0))


if __name__ == "__main__":
    unittest.main()
