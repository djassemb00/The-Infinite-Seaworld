using System.Collections.Generic;
using TheInfiniteSeaworld.Core;
using UnityEngine;

namespace TheInfiniteSeaworld.Runtime
{
    /// <summary>Maintains a moving window of loaded terrain chunks.</summary>
    public sealed class TerrainChunkStreamer : MonoBehaviour
    {
        [SerializeField, Min(1)] private int renderRadius = WorldConstants.DefaultRenderRadius;
        private readonly Dictionary<ChunkCoordinate, TerrainChunk> chunks = new Dictionary<ChunkCoordinate, TerrainChunk>();
        private Transform target;
        private string worldSeed = "SEA-2026";
        private float nextUpdate;

        public int LoadedChunkCount => chunks.Count;

        public void Initialize(Transform player, string seed)
        {
            target = player;
            worldSeed = string.IsNullOrWhiteSpace(seed) ? "SEA-2026" : seed;
            if (target != null) UpdateWindow(target.position, true);
        }

        private void Update()
        {
            if (target == null || Time.time < nextUpdate) return;
            nextUpdate = Time.time + 0.25f;
            UpdateWindow(target.position);
        }

        public void UpdateWindow(Vector3 worldPosition, bool instant = false)
        {
            ChunkCoordinate current = ChunkCoordinate.FromWorld(worldPosition.x, worldPosition.z);

            var toUnload = new List<ChunkCoordinate>();
            foreach (KeyValuePair<ChunkCoordinate, TerrainChunk> pair in chunks)
            {
                if (Mathf.Abs(pair.Key.X - current.X) > renderRadius + 1
                    || Mathf.Abs(pair.Key.Z - current.Z) > renderRadius + 1)
                {
                    toUnload.Add(pair.Key);
                }
            }
            foreach (ChunkCoordinate coordinate in toUnload)
            {
                TerrainChunk chunk = chunks[coordinate];
                chunks.Remove(coordinate);
                if (chunk != null) Destroy(chunk.gameObject);
            }

            var desired = new List<ChunkCoordinate>();
            for (int z = current.Z - renderRadius; z <= current.Z + renderRadius; z++)
            {
                for (int x = current.X - renderRadius; x <= current.X + renderRadius; x++)
                {
                    var coordinate = new ChunkCoordinate(x, z);
                    if (!chunks.ContainsKey(coordinate)) desired.Add(coordinate);
                }
            }
            desired.Sort((a, b) => DistanceSquared(a, current).CompareTo(DistanceSquared(b, current)));

            int budget = instant ? desired.Count : 2;
            for (int i = 0; i < Mathf.Min(budget, desired.Count); i++)
            {
                CreateChunk(desired[i]);
            }
        }

        private static int DistanceSquared(ChunkCoordinate a, ChunkCoordinate b)
        {
            int dx = a.X - b.X;
            int dz = a.Z - b.Z;
            return dx * dx + dz * dz;
        }

        private void CreateChunk(ChunkCoordinate coordinate)
        {
            var chunkObject = new GameObject($"Terrain:{coordinate.Key}");
            chunkObject.transform.SetParent(transform, false);
            chunkObject.transform.position = new Vector3(
                (coordinate.X + 0.5f) * WorldConstants.ChunkSize,
                0f,
                (coordinate.Z + 0.5f) * WorldConstants.ChunkSize);
            TerrainChunk chunk = chunkObject.AddComponent<TerrainChunk>();
            chunk.Build(coordinate, worldSeed);
            chunks.Add(coordinate, chunk);
        }
    }
}
