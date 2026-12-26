using UnityEngine;

namespace TheInfiniteSeaworld.Runtime
{
    /// <summary>One baked building with three optional model LODs and a simple collider.</summary>
    public sealed class BuildingInstance : MonoBehaviour
    {
        private readonly GameObject[] models = new GameObject[3];
        private BuildingRecord record;
        private float nextLodUpdate;

        public void Initialize(BuildingRecord source, BuildingAssetLibrary library)
        {
            record = source;
            transform.position = record.position;
            transform.rotation = Quaternion.Euler(0f, record.rotation, 0f);

            for (int lod = 0; lod < 3; lod++)
            {
                string path = library.GetResourcePath(record, lod);
                if (string.IsNullOrEmpty(path))
                {
                    Debug.LogWarning($"Missing LOD{lod} file for {record.id}");
                    continue;
                }
                GameObject prefab = Resources.Load<GameObject>(path);
                if (prefab == null)
                {
                    Debug.LogWarning($"Missing Unity model prefab at Resources/{path} for {record.id}");
                    continue;
                }
                GameObject model = Instantiate(prefab, transform);
                model.name = $"LOD{lod}";
                model.transform.localPosition = Vector3.zero;
                model.transform.localRotation = Quaternion.identity;
                model.transform.localScale = Vector3.one;
                models[lod] = model;
            }

            AddBoxColliderIfNeeded();
            SetLod(0);
        }

        private void AddBoxColliderIfNeeded()
        {
            if (record.collider == null || record.collider.type != "box") return;
            if (GetComponentInChildren<Collider>(true) != null) return;
            BoxCollider box = gameObject.AddComponent<BoxCollider>();
            box.center = record.collider.center - record.position;
            box.size = record.collider.halfExtents * 2f;
        }

        private void Update()
        {
            if (Time.time < nextLodUpdate || Camera.main == null) return;
            nextLodUpdate = Time.time + 0.5f;
            float distance = Vector3.Distance(Camera.main.transform.position, transform.position);
            SetLod(distance < 35f ? 0 : distance < 90f ? 1 : 2);
        }

        public void SetLod(int lod)
        {
            int selected = Mathf.Clamp(lod, 0, models.Length - 1);
            if (models[selected] == null)
            {
                // If an asset is missing, show the closest available LOD rather
                // than making the building disappear at close range.
                for (int offset = 1; offset < models.Length; offset++)
                {
                    int lower = selected - offset;
                    int upper = selected + offset;
                    if (lower >= 0 && models[lower] != null) { selected = lower; break; }
                    if (upper < models.Length && models[upper] != null) { selected = upper; break; }
                }
            }
            for (int index = 0; index < models.Length; index++)
            {
                if (models[index] != null) models[index].SetActive(index == selected);
            }
        }
    }
}
