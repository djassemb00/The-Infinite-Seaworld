using UnityEngine;

namespace TheInfiniteSeaworld.Runtime
{
    /// <summary>Creates the minimal playable scene without hand-authored assets.</summary>
    public sealed class SeaWorldBootstrap : MonoBehaviour
    {
        [SerializeField] private string worldSeed = "SEA-2026";

        private void Awake()
        {
            Application.targetFrameRate = 60;
            RenderSettings.fog = true;
            RenderSettings.fogColor = new Color(0.56f, 0.77f, 0.82f);
            RenderSettings.fogDensity = 0.0018f;

            var player = new GameObject("Player");
            player.transform.position = new Vector3(0f, 18f, 180f);
            player.transform.rotation = Quaternion.Euler(0f, 180f, 0f);
            PlayerController controller = player.AddComponent<PlayerController>();
            controller.SetWorldSeed(worldSeed);

            var cameraObject = new GameObject("Main Camera");
            cameraObject.tag = "MainCamera";
            Camera camera = cameraObject.AddComponent<Camera>();
            camera.farClipPlane = WorldConstants.MaxElevation * 2f + 2600f;
            camera.backgroundColor = new Color(0.56f, 0.77f, 0.82f);
            controller.SetCamera(cameraObject.transform);

            var streamerObject = new GameObject("TerrainStreamer");
            var streamer = streamerObject.AddComponent<TerrainChunkStreamer>();
            streamer.Initialize(player.transform, worldSeed);

            var oceanObject = new GameObject("Ocean");
            var ocean = oceanObject.AddComponent<OceanSurface>();
            ocean.SetTarget(player.transform);

            if (buildingManifest != null)
            {
                var libraryObject = new GameObject("BuildingAssetLibrary");
                var library = libraryObject.AddComponent<BuildingAssetLibrary>();
                library.LoadManifest(buildingManifest);
                library.SpawnAll();
            }

            var sunObject = new GameObject("Sun");
            var sun = sunObject.AddComponent<Light>();
            sun.type = LightType.Directional;
            sun.intensity = 1.4f;
            sunObject.transform.rotation = Quaternion.Euler(50f, -30f, 0f);

            var ambient = new GameObject("Ambient");
            var ambientLight = ambient.AddComponent<Light>();
            ambientLight.type = LightType.Directional;
            ambientLight.intensity = 0.35f;
            ambientLight.color = new Color(0.65f, 0.85f, 1f);
            ambient.transform.rotation = Quaternion.Euler(70f, 140f, 0f);
        }
    }
}
