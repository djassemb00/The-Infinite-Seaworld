#!/usr/bin/env python3
"""Bake the terrain/ocean photo-detail textures shipped in
godot-port/assets/textures/*.dat (JPEG/PNG payloads, linear-space
values, loaded at runtime by TerrainChunk.load_baked_texture()).

Sources (all CC0 1.0, ambientCG via the zuujis-cc0 GitHub mirrors;
fetch with sparse checkouts of the per-category repos, 1K-JPG sets):
  grass  Grass004_1K-JPG_Color.jpg        (ambientcg-materials-grass)
  sand   Ground026_1K-JPG_Color.jpg       (ambientcg-materials-ground-2)
  rock   Rock026_1K-JPG_Color.jpg         (ambientcg-materials-rock)
  heights: the matching *_Displacement.jpg maps.

Pipeline per colour map: gentle wrap-crossfade seamlessize ->
512px LANCZOS -> sRGB luminance linearized -> contrast-softened
detail multiplier normalized to a target mean (so vertex-coloured
biome albedo keeps its calibrated brightness). Heights are
percentile-stretched. The water normal map is synthesized from
periodic sine sums (seamless by construction) via Sobel.

Run from the repo root:  python3 tools/bake_terrain_textures.py
Source images are expected under $TEXSRC (default /tmp/texsrc).
"""
import io
import os
import sys

import numpy as np
from PIL import Image

TEXSRC = os.environ.get("TEXSRC", "/tmp/texsrc")
OUT_DIR = os.path.join(os.path.dirname(__file__), "..", "godot-port",
                       "assets", "textures")


def seamlessize(a: np.ndarray, fade_frac: float = 0.10) -> np.ndarray:
    """Blend with the half-shifted self near the borders so the
    result tiles seamlessly (ambientCG maps already tile; this is
    cheap insurance against JPEG edge artifacts)."""
    h, w = a.shape[:2]
    rolled = np.roll(a, (h // 2, w // 2), axis=(0, 1))
    fx, fy = max(int(w * fade_frac), 1), max(int(h * fade_frac), 1)

    def tent(n, f):
        d = np.minimum(np.arange(n), n - 1 - np.arange(n)).astype(np.float32)
        return np.clip(1.0 - d / f, 0.0, 1.0)

    wx = tent(w, fx)[None, :, None] if a.ndim == 3 else tent(w, fx)[None, :]
    wy = tent(h, fy)[:, None, None] if a.ndim == 3 else tent(h, fy)[:, None]
    wgt = np.maximum(wx, wy)
    return (a * wgt + rolled * (1.0 - wgt)).astype(np.float32)


def load_map(path: str, size: int) -> np.ndarray:
    """Load an sRGB photo as float32 0..1, seamlessized, resized."""
    im = Image.open(path).convert("RGB")
    a = np.asarray(im).astype(np.float32) / 255.0
    a = seamlessize(a)
    im = Image.fromarray(np.clip(a * 255, 0, 255).astype(np.uint8))
    im = im.resize((size, size), Image.LANCZOS)
    return np.asarray(im).astype(np.float32) / 255.0


def lin_lum(rgb01: np.ndarray) -> np.ndarray:
    lin = np.where(rgb01 <= 0.04045, rgb01 / 12.92,
                   ((rgb01 + 0.055) / 1.055) ** 2.4)
    return 0.2126 * lin[..., 0] + 0.7152 * lin[..., 1] + 0.0722 * lin[..., 2]


def make_detail(rgb01: np.ndarray, target: float, exponent: float,
                floor: float, cap: float) -> np.ndarray:
    """Photo luminance -> linear detail multiplier around `target`."""
    lum = lin_lum(rgb01)
    ratio = lum / max(float(lum.mean()), 1e-6)
    det = target * np.power(np.clip(ratio, 1e-4, None), exponent)
    det = np.clip(det, floor, cap)
    det *= target / max(float(det.mean()), 1e-6)
    return np.clip(det, floor, cap).astype(np.float32)


def load_height(path: str, size: int) -> np.ndarray:
    im = Image.open(path).convert("L")
    a = np.asarray(im).astype(np.float32) / 255.0
    a = seamlessize(a[..., None])[..., 0]
    im = Image.fromarray(np.clip(a * 255, 0, 255).astype(np.uint8))
    im = im.resize((size, size), Image.LANCZOS)
    h = np.asarray(im).astype(np.float32) / 255.0
    lo, hi = np.percentile(h, [1.5, 98.5])
    h = np.clip((h - lo) / max(hi - lo, 1e-6), 0.0, 1.0)
    return (0.5 + (h - 0.5) * 0.8).astype(np.float32)


def water_normal(n: int = 256, seed: int = 11, strength: float = 2.4,
                 components: int = 56) -> np.ndarray:
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:n, 0:n]
    h = np.zeros((n, n), np.float32)
    for _ in range(components):
        kx = int(rng.integers(-16, 17))
        ky = int(rng.integers(-16, 17))
        if kx == 0 and ky == 0:
            continue
        k = float(np.hypot(kx, ky))
        amp = 1.0 / (1.0 + k ** 1.35)
        phase = float(rng.uniform(0, 2 * np.pi))
        h += amp * np.sin(2 * np.pi * (kx * xx + ky * yy) / n + phase)
    h /= max(float(np.abs(h).max()), 1e-6)
    gx = np.roll(h, -1, axis=1) - np.roll(h, 1, axis=1)
    gy = np.roll(h, -1, axis=0) - np.roll(h, 1, axis=0)
    nx, ny = -gx * strength, -gy * strength
    inv = 1.0 / np.sqrt(nx * nx + ny * ny + 1.0)
    rgb = np.stack([nx * inv, ny * inv, inv], axis=-1)
    return (rgb * 0.5 + 0.5).astype(np.float32)


def save_jpeg_dat(rgb01: np.ndarray, path: str, quality: int = 90) -> int:
    im = Image.fromarray(np.clip(rgb01 * 255, 0, 255).astype(np.uint8))
    buf = io.BytesIO()
    im.save(buf, format="JPEG", quality=quality)
    data = buf.getvalue()
    with open(path, "wb") as f:
        f.write(data)
    return len(data)


def save_png_dat(rgb01: np.ndarray, path: str) -> int:
    im = Image.fromarray(np.clip(rgb01 * 255, 0, 255).astype(np.uint8))
    buf = io.BytesIO()
    im.save(buf, format="PNG", optimize=True)
    data = buf.getvalue()
    with open(path, "wb") as f:
        f.write(data)
    return len(data)


def gray3(g: np.ndarray) -> np.ndarray:
    return np.stack([g, g, g], axis=-1)


def main() -> int:
    os.makedirs(OUT_DIR, exist_ok=True)
    grass = load_map(os.path.join(
        TEXSRC, "grass/Grass004/1K-JPG/Grass004_1K-JPG_Color.jpg"), 512)
    sand = load_map(os.path.join(
        TEXSRC, "ground2/Ground026/1K-JPG/Ground026_1K-JPG_Color.jpg"), 512)
    rock = load_map(os.path.join(
        TEXSRC, "rock/Rock026/1K-JPG/Rock026_1K-JPG_Color.jpg"), 512)

    grass_det = make_detail(grass, 0.88, 0.65, 0.30, 1.30)
    sand_det = make_detail(sand, 0.88, 0.70, 0.35, 1.25)
    rock_det = make_detail(rock, 0.90, 0.50, 0.32, 1.25)

    surface = np.stack([sand_det, grass_det, rock_det], axis=-1)
    n = save_jpeg_dat(surface, os.path.join(OUT_DIR, "terrain_surface.dat"))
    print("terrain_surface.dat", n, "bytes  means",
          [round(float(surface[..., i].mean()), 3) for i in range(3)])

    n = save_jpeg_dat(gray3(rock_det),
                      os.path.join(OUT_DIR, "terrain_detail.dat"))
    print("terrain_detail.dat", n, "bytes  mean",
          round(float(rock_det.mean()), 3))

    rock_h = load_height(os.path.join(
        TEXSRC, "rock/Rock026/1K-JPG/Rock026_1K-JPG_Displacement.jpg"), 512)
    grass_h = load_height(os.path.join(
        TEXSRC, "grass/Grass004/1K-JPG/Grass004_1K-JPG_Displacement.jpg"), 512)
    sand_h = load_height(os.path.join(
        TEXSRC, "ground2/Ground026/1K-JPG/Ground026_1K-JPG_Displacement.jpg"), 512)
    bump = np.stack([rock_h, grass_h, sand_h], axis=-1)
    n = save_jpeg_dat(bump, os.path.join(OUT_DIR, "terrain_bump.dat"))
    print("terrain_bump.dat", n, "bytes")

    wn = water_normal()
    n = save_png_dat(wn, os.path.join(OUT_DIR, "water_normal.dat"))
    print("water_normal.dat", n, "bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
