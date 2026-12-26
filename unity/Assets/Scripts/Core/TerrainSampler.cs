using UnityEngine;

namespace TheInfiniteSeaworld.Core
{
    /// <summary>Pure deterministic height field; no scene objects are required.</summary>
    public static class TerrainSampler
    {
        private static uint NoiseSeed(string worldSeed) => WorldSeed.Hash32(worldSeed, "seaworld-noise-v1");

        private static uint Hash2(int x, int y, uint seed)
        {
            unchecked
            {
                uint value = seed ^ ((uint)x * 374761393u) ^ ((uint)y * 668265263u);
                value = (value ^ (value >> 13)) * 1274126177u;
                return value ^ (value >> 16);
            }
        }

        private static float SmoothStep(float value) => value * value * (3f - 2f * value);
        private static float Lerp(float a, float b, float amount) => a + (b - a) * amount;

        public static float ValueNoise2D(float x, float y, uint seed)
        {
            int x0 = Mathf.FloorToInt(x);
            int y0 = Mathf.FloorToInt(y);
            float tx = SmoothStep(x - x0);
            float ty = SmoothStep(y - y0);

            float a = Hash2(x0, y0, seed) / 4294967295f;
            float b = Hash2(x0 + 1, y0, seed) / 4294967295f;
            float c = Hash2(x0, y0 + 1, seed) / 4294967295f;
            float d = Hash2(x0 + 1, y0 + 1, seed) / 4294967295f;
            return Lerp(Lerp(a, b, tx), Lerp(c, d, tx), ty);
        }

        public static float Fbm2D(float x, float y, uint seed, int octaves = 4)
        {
            float amplitude = 0.5f;
            float frequency = 1f;
            float sum = 0f;
            float normalization = 0f;

            for (int octave = 0; octave < octaves; octave++)
            {
                uint octaveSeed = unchecked(seed + (uint)(octave * 1013));
                sum += ValueNoise2D(x * frequency, y * frequency, octaveSeed) * amplitude;
                normalization += amplitude;
                amplitude *= 0.5f;
                frequency *= 2.03f;
            }
            return sum / normalization;
        }

        public static float SmoothStepRange(float edge0, float edge1, float value)
        {
            float t = Mathf.Clamp01((value - edge0) / (edge1 - edge0));
            return t * t * (3f - 2f * t);
        }

        /// <summary>
        /// Expands only the deep and high bands. The habitable band remains
        /// unchanged so the spawn settlement and shallow reefs stay in place.
        /// </summary>
        public static float MapHeight(float baseHeight)
        {
            if (float.IsNaN(baseHeight) || float.IsInfinity(baseHeight)) return -WorldConstants.MaxDepth;
            float height = Mathf.Clamp(baseHeight, -29f, 32f);
            if (height < -17f)
            {
                float deep = SmoothStepRange(-29f, -17f, height);
                return Mathf.Lerp(-WorldConstants.MaxDepth, -17f, deep);
            }
            if (height > 15f)
            {
                float elevation = SmoothStepRange(15f, 32f, height);
                return Mathf.Lerp(15f, WorldConstants.MaxElevation, elevation);
            }
            return height;
        }

        public static float SampleHeight(float worldX, float worldZ, string worldSeed)
        {
            uint seed = NoiseSeed(worldSeed);
            float continental = Fbm2D(worldX / 620f, worldZ / 620f, seed, 4);
            float islandMask = SmoothStepRange(0.49f, 0.68f, continental);
            float detail = Fbm2D(worldX / 82f, worldZ / 82f, unchecked(seed + 771u), 3);
            float ridge = Fbm2D(worldX / 185f, worldZ / 185f, unchecked(seed + 1919u), 2);

            float spawnDistance = Mathf.Sqrt(worldX * worldX + worldZ * worldZ);
            float spawnIsland = Mathf.Max(0f, 1f - spawnDistance / 225f);
            float spawnLift = spawnIsland * spawnIsland * (3f - 2f * spawnIsland) * 42f;

            float height = -29f
                + islandMask * 55f
                + (detail - 0.5f) * 13f * islandMask
                + (ridge - 0.5f) * 8f * islandMask
                + spawnLift;

            return MapHeight(height);
        }
    }
}
