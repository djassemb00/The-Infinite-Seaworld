using System;
using UnityEngine;

namespace TheInfiniteSeaworld.Core
{
    [Serializable]
    public struct ChunkCoordinate : IEquatable<ChunkCoordinate>
    {
        public int X;
        public int Z;

        public ChunkCoordinate(int x, int z)
        {
            X = x;
            Z = z;
        }

        public static ChunkCoordinate FromWorld(float worldX, float worldZ)
        {
            return new ChunkCoordinate(
                Mathf.FloorToInt(worldX / WorldConstants.ChunkSize),
                Mathf.FloorToInt(worldZ / WorldConstants.ChunkSize));
        }

        public string Key => $"{X},{Z}";

        public bool Equals(ChunkCoordinate other) => X == other.X && Z == other.Z;
        public override bool Equals(object obj) => obj is ChunkCoordinate other && Equals(other);
        public override int GetHashCode() => unchecked((X * 397) ^ Z);
        public override string ToString() => Key;
    }
}
