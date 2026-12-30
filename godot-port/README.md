# Infinite Seaworld — Godot port (native Android)

A native Godot 4.4 rebuild of Infinite Seaworld for phones — not a
WebView wrapper. See `../ANDROID.md` for build/export instructions.

- `scenes/main.tscn` — world root (`scripts/world.gd`): environment,
  sun, ocean, player, HUD, chunk streaming.
- `scenes/player.tscn` — character (`scripts/player.gd`): walk / swim /
  fly, third-person orbit camera. Keyboard + touch merged.
- `scripts/sea_noise.gd` — deterministic infinite height field.
- `scripts/terrain_chunk.gd` — 128 m tiles: mesh + heightfield
  collision, vertex colours, GLB houses, MultiMesh trees, rare
  capital-landmark towers.
- `scripts/touch_controls.gd` — virtual joystick, look drag, buttons.
- `assets/ocean.gdshader` — world-locked wave shader.
- `assets/buildings/` — GLB models imported from the web game's
  generated shell library.
- `scenes/smoke_test.tscn` — F6 self-test (noise + heightfield test).
