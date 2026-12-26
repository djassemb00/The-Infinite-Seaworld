using System.Collections.Generic;
using System.IO;
using UnityEngine;

namespace TheInfiniteSeaworld.Runtime
{
    /// <summary>Loads baked GLB prefabs and their manifest from Resources/Buildings.</summary>
    public sealed class BuildingAssetLibrary : MonoBehaviour
    {
        private readonly Dictionary<string, BuildingRecord> records = new Dictionary<string, BuildingRecord>();

        public IEnumerable<BuildingRecord> Records => records.Values;
        public bool IsReady => records.Count > 0;

        public void LoadManifest(TextAsset asset)
        {
            records.Clear();
            if (asset == null)
            {
                Debug.LogWarning("Building manifest is missing.");
                return;
            }

            BuildingManifest manifest = JsonUtility.FromJson<BuildingManifest>(asset.text);
            if (manifest?.buildings == null)
            {
                Debug.LogWarning("Building manifest has no buildings array.");
                return;
            }

            foreach (BuildingRecord record in manifest.buildings)
            {
                if (record == null || string.IsNullOrWhiteSpace(record.id) || record.files == null) continue;
                if (records.ContainsKey(record.id))
                {
                    Debug.LogWarning($"Duplicate building id skipped: {record.id}");
                    continue;
                }
                records.Add(record.id, record);
            }
            Debug.Log($"Loaded {records.Count} baked building records.");
        }

        public BuildingRecord Get(string id)
        {
            return id != null && records.TryGetValue(id, out BuildingRecord record) ? record : null;
        }

        public string GetResourcePath(BuildingRecord record, int lod)
        {
            string file = lod == 0 ? record.files.lod0 : lod == 1 ? record.files.lod1 : record.files.lod2;
            if (string.IsNullOrWhiteSpace(file)) return null;
            return $"Buildings/{Path.GetFileNameWithoutExtension(file)}";
        }

        public BuildingInstance Spawn(BuildingRecord record, Transform parent = null)
        {
            if (record == null) return null;
            var instanceObject = new GameObject($"BakedBuilding:{record.id}");
            instanceObject.transform.SetParent(parent != null ? parent : transform, false);
            BuildingInstance instance = instanceObject.AddComponent<BuildingInstance>();
            instance.Initialize(record, this);
            return instance;
        }

        public void SpawnAll(Transform parent = null)
        {
            foreach (BuildingRecord record in records.Values) Spawn(record, parent);
        }
    }
}
