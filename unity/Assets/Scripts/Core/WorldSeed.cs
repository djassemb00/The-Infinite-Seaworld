using System.Globalization;

namespace TheInfiniteSeaworld.Core
{
    /// <summary>
    /// Stable FNV-style hash used by the browser prototype. Inputs are UTF-16
    /// code units, matching JavaScript charCodeAt for the supported seed text.
    /// </summary>
    public static class WorldSeed
    {
        public static uint Hash32(params string[] values)
        {
            unchecked
            {
                uint hash = 2166136261;
                if (values == null) return hash;

                foreach (string value in values)
                {
                    string text = value ?? string.Empty;
                    foreach (char character in text)
                    {
                        hash ^= (uint)(character & 0xff);
                        hash *= 16777619;
                        hash ^= (uint)(character >> 8);
                        hash *= 16777619;
                    }
                    hash ^= 0x9e;
                    hash *= 16777619;
                }

                hash ^= hash >> 16;
                hash *= 2246822507;
                hash ^= hash >> 13;
                hash *= 3266489909;
                return hash ^ (hash >> 16);
            }
        }

        public static uint Hash32(string worldSeed, int x, int z, string layer)
        {
            return Hash32(
                worldSeed,
                "chunk-v1",
                x.ToString(CultureInfo.InvariantCulture),
                z.ToString(CultureInfo.InvariantCulture),
                layer);
        }

        public static float Unit(params string[] values)
        {
            return Hash32(values) / 4294967296f;
        }
    }
}
