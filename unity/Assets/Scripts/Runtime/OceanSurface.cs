using TheInfiniteSeaworld.Core;
using UnityEngine;

namespace TheInfiniteSeaworld.Runtime
{
    /// <summary>Simple mobile-friendly ocean placeholder for the Unity slice.</summary>
    public sealed class OceanSurface : MonoBehaviour
    {
        private Transform target;
        private GameObject surface;

        public void SetTarget(Transform player)
        {
            target = player;
        }

        private void Awake()
        {
            surface = GameObject.CreatePrimitive(PrimitiveType.Plane);
            surface.name = "OceanSurface";
            surface.transform.localScale = Vector3.one * 320f;
            surface.transform.position = Vector3.zero;
            Collider surfaceCollider = surface.GetComponent<Collider>();
            if (surfaceCollider != null) Destroy(surfaceCollider);

            var renderer = surface.GetComponent<MeshRenderer>();
            Shader shader = Shader.Find("Universal Render Pipeline/Lit");
            if (shader == null) shader = Shader.Find("Standard");
            if (shader == null) shader = Shader.Find("Unlit/Color");
            var material = new Material(shader) { name = "OceanSurfaceMaterial" };
            Color water = new Color(0.04f, 0.42f, 0.58f, 0.82f);
            if (material.HasProperty("_BaseColor")) material.SetColor("_BaseColor", water);
            if (material.HasProperty("_Color")) material.SetColor("_Color", water);
            renderer.sharedMaterial = material;
        }

        private void Update()
        {
            if (target == null || surface == null) return;
            float oceanScale = Mathf.Max(1f, Mathf.Abs(target.position.y) / 1000f);
            surface.transform.localScale = new Vector3(320f * oceanScale, 1f, 320f * oceanScale);
            surface.transform.position = new Vector3(target.position.x, WorldConstants.WaterLevel, target.position.z);
        }

        private void OnDestroy()
        {
            if (surface != null) Destroy(surface);
        }
    }
}
