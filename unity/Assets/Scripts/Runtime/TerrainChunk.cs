using TheInfiniteSeaworld.Core;
using UnityEngine;

namespace TheInfiniteSeaworld.Runtime
{
    /// <summary>Builds one terrain mesh from the pure height field.</summary>
    public sealed class TerrainChunk : MonoBehaviour
    {
        private MeshFilter meshFilter;
        private Material chunkMaterial;

        public ChunkCoordinate Coordinate { get; private set; }

        public void Build(ChunkCoordinate coordinate, string worldSeed)
        {
            Coordinate = coordinate;
            int segments = WorldConstants.ChunkSegments;
            int row = segments + 1;
            var vertices = new Vector3[row * row];
            var colors = new Color[row * row];
            var triangles = new int[segments * segments * 6];
            float centerX = (coordinate.X + 0.5f) * WorldConstants.ChunkSize;
            float centerZ = (coordinate.Z + 0.5f) * WorldConstants.ChunkSize;

            for (int z = 0; z < row; z++)
            {
                for (int x = 0; x < row; x++)
                {
                    int index = z * row + x;
                    float localX = (x / (float)segments - 0.5f) * WorldConstants.ChunkSize;
                    float localZ = (z / (float)segments - 0.5f) * WorldConstants.ChunkSize;
                    float height = TerrainSampler.SampleHeight(centerX + localX, centerZ + localZ, worldSeed);
                    vertices[index] = new Vector3(localX, height, localZ);
                    colors[index] = ColorForHeight(height);
                }
            }

            int triangleIndex = 0;
            for (int z = 0; z < segments; z++)
            {
                for (int x = 0; x < segments; x++)
                {
                    int a = z * row + x;
                    int b = a + 1;
                    int c = a + row;
                    int d = c + 1;
                    // Same winding as the browser prototype, viewed from +Y.
                    triangles[triangleIndex++] = a;
                    triangles[triangleIndex++] = c;
                    triangles[triangleIndex++] = b;
                    triangles[triangleIndex++] = b;
                    triangles[triangleIndex++] = c;
                    triangles[triangleIndex++] = d;
                }
            }

            var mesh = new Mesh { name = $"TerrainMesh:{coordinate.Key}" };
            mesh.SetVertices(vertices);
            mesh.SetColors(colors);
            mesh.SetTriangles(triangles, 0);
            mesh.RecalculateNormals();
            mesh.RecalculateBounds();

            meshFilter = gameObject.AddComponent<MeshFilter>();
            meshFilter.sharedMesh = mesh;
            var meshRenderer = gameObject.AddComponent<MeshRenderer>();
            chunkMaterial = CreateMaterial();
            meshRenderer.sharedMaterial = chunkMaterial;
        }

        private static Color ColorForHeight(float height)
        {
            if (height < -17f) return new Color(0.12f, 0.25f, 0.34f);
            if (height < -3f) return new Color(0.18f, 0.34f, 0.38f);
            if (height < 2.2f) return new Color(0.72f, 0.65f, 0.42f);
            if (height < 15f) return new Color(0.25f, 0.48f, 0.28f);
            return new Color(0.48f, 0.43f, 0.35f);
        }

        private static Material CreateMaterial()
        {
            Shader shader = Shader.Find("SeaWorld/Terrain");
            if (shader == null) shader = Shader.Find("Universal Render Pipeline/Lit");
            if (shader == null) shader = Shader.Find("Standard");
            if (shader == null) shader = Shader.Find("Unlit/Color");
            var material = new Material(shader) { name = "SeaWorldTerrain" };
            if (material.HasProperty("_BaseColor")) material.SetColor("_BaseColor", Color.white);
            if (material.HasProperty("_Color")) material.SetColor("_Color", Color.white);
            return material;
        }

        private void OnDestroy()
        {
            if (meshFilter != null && meshFilter.sharedMesh != null) Destroy(meshFilter.sharedMesh);
            if (chunkMaterial != null) Destroy(chunkMaterial);
        }
    }
}
