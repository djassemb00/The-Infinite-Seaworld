# Baked building assets

Copy the Blender output here after running `tools/blender/bake_buildings.py`:

```text
Assets/Resources/Buildings/
  manifest.json
  house.lod0.glb
  house.lod1.glb
  house.lod2.glb
```

Unity must import each GLB as a model prefab. `BuildingAssetLibrary` resolves
`house.lod0.glb` as `Resources.Load<GameObject>("Buildings/house.lod0")`.
Assign the imported `manifest.json` TextAsset to `SeaWorldBootstrap.buildingManifest`
or load it through a `BuildingAssetLibrary` component.
