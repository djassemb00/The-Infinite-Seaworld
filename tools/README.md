# Production tools

## Blueprint CLI

The CLI turns exported data into versioned, generator-neutral JSON documents. It is useful for validating an export before connecting it to Unity or Blender.

```bash
node tools/generate.mjs geojson region.geojson --out build/blueprints/region.json
node tools/generate.mjs azgaar region.map --out build/blueprints/azgaar-region.json
node tools/generate.mjs city city.json --out build/blueprints/city.json
node tools/generate.mjs dungeon dungeon.json --out build/blueprints/dungeon.json
node tools/generate.mjs stl city.stl --out build/blueprints/city-stl.json
node tools/generate.mjs stl probable-train.zip --out build/blueprints/probable-train.json
```

Without `--out`, the normalized document is written to stdout. You can also use `npm run generate -- <kind> <input> --out <output>`. Generated files belong in the ignored `build/` directory.

Run `npm run test:python` for pure-Python spec/collider tests and syntax checks. These tests do not import or execute `bpy`; `building_spec.py` is deliberately independent of Blender.

The adapters intentionally support a documented, tested subset of schemas. Inspect `warnings` and add a specific adapter after examining a real export; do not assume that a third-party private schema is fully supported.

### Azgaar cells GeoJSON

When a GeoJSON `FeatureCollection` contains cell polygons with FMG `height`, `biome`, and `type` properties, the `geojson` command automatically emits an `azgaar-geojson` document. It preserves cell IDs, friendly heights, biome/feature metadata, neighbors, polygon rings, markers, and lines. `heightUnit` is `fmg-friendly` and `coordinateSystem` is `geographic-lon-lat`; neither value is silently converted to metres or world coordinates.

Plain `.map` files and gzip `.map.gz` files are also accepted through `azgaar`: the CLI reads the header/settings, grid points, features, heights, feature IDs, `prec`, `t`, and `temp` arrays, features, burgs, rivers, markers, routes, cell-route links, and zones. Present Grid arrays are checked against the point count; missing optional arrays are reported in `warnings`. Map-plane coordinates use `azgaar-map-plane`, and grid heights use `fmg-grid`; the additional FMG values are preserved without unit conversion. Base64-encoded UTF-8 and URI-encoded map text are accepted as well. Embedded SVG line endings are normalized without treating them as map-record separators.

Legacy settings records with trailing `|...` fields are handled with bracket- and string-aware JSON extraction, including braces inside JSON strings. Cell polygons are **not** reconstructed from the stored Voronoi graph; use Azgaar's **Export → cells GeoJSON** for the polygon pipeline. The schema-based tests and inspected real fixtures do not replace a sample export check from the exact FMG version used in production. Source: [GIS data export](https://github.com/Azgaar/Fantasy-Map-Generator/wiki/GIS-data-export) and [export.ts](https://github.com/Azgaar/Fantasy-Map-Generator/blob/master/src/services/io/export.ts).

### STL and ZIP input

`stl` accepts ASCII STL, little-endian binary STL, and ZIP archives containing STL members. ZIP stored and deflate entries are read in memory; members are not extracted to disk. Encrypted and ZIP64 archives are rejected explicitly. The archive result contains one normalized result per STL member, preserving its member name.

This covers the binary STL/ZIP export boundary used by Probable Train's `model_generator.ts` and its `threejs-export-stl` dependency. For archives containing the inspected `model/domain.stl`, `model/sea.stl`, `model/coastline.stl`, `model/river.stl`, `model/roads.stl`, `model/blocks.stl`, and `model/buildings.stl` members, the CLI emits a `probabletrain-stl-archive` document with per-file `role` labels and a `roles` index. Coordinates and units remain `source-stl-coordinates` and `source-stl-units`; no axis or scale conversion is applied. Other ZIP archives remain generic `stl-archive` documents.

The adapter does **not** combine `domain`, `sea`, `coastline`, `river`, `roads`, `blocks`, and `buildings` into a playable city: the source documentation leaves Boolean assembly and placement to Blender. That assembly remains a separate, unverified Blender step. Source inspected: [ProbableTrain/MapGenerator](https://github.com/ProbableTrain/MapGenerator).

## Blender headless baking

With Blender installed, run:

```bash
blender --background --python tools/blender/bake_buildings.py -- \
  build/blueprints/city.json --out-dir build/buildings
```

The script accepts a normalized city document, a spawn blueprint containing `settlement.buildings`, or a plain array of building specifications. It writes one GLB per building per LOD plus `manifest.json` containing simple box colliders, building type, roof height, and source metadata. `flat`, `courtyard`, `dome`, and `tower` specifications produce flat roofs/parapets, four-wing courtyards, domes, and taller simple masses respectively; the browser adds the finer arched doors and courtyard planting. Blender exports are simplified LOD assets, not a second procedural settlement generator.

Blender is not installed in the current development sandbox, so this script must be run and validated in a Blender 4.x environment before its GLB output is used by the game.
