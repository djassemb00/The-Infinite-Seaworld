using NUnit.Framework;
using TheInfiniteSeaworld.Runtime;
using UnityEngine;

namespace TheInfiniteSeaworld.Tests
{
    public sealed class BuildingManifestTests
    {
        [Test]
        public void ManifestDeserializesFilesAndCollider()
        {
            const string json = "{\"schemaVersion\":1,\"buildings\":[{\"id\":\"house\",\"position\":{\"x\":1,\"y\":2,\"z\":3},\"rotation\":0.5,\"files\":{\"lod0\":\"house.lod0.glb\",\"lod1\":\"house.lod1.glb\",\"lod2\":\"house.lod2.glb\"},\"collider\":{\"type\":\"box\",\"center\":{\"x\":1,\"y\":5,\"z\":3},\"halfExtents\":{\"x\":2,\"y\":3,\"z\":2.5},\"rotationY\":0.5}}]}";
            BuildingManifest manifest = JsonUtility.FromJson<BuildingManifest>(json);
            Assert.AreEqual(1, manifest.buildings.Count);
            Assert.AreEqual("house", manifest.buildings[0].id);
            Assert.AreEqual("house.lod1.glb", manifest.buildings[0].files.lod1);
            Assert.AreEqual(5f, manifest.buildings[0].collider.center.y);
            Assert.AreEqual(2.5f, manifest.buildings[0].collider.halfExtents.z);
        }
    }
}
