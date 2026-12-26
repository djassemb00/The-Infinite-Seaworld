using System;
using System.Collections.Generic;
using UnityEngine;

namespace TheInfiniteSeaworld.Runtime
{
    [Serializable]
    public sealed class BuildingManifest
    {
        public int schemaVersion;
        public List<BuildingRecord> buildings = new List<BuildingRecord>();
    }

    [Serializable]
    public sealed class BuildingRecord
    {
        public string id;
        public Vector3 position;
        public float rotation;
        public BuildingFiles files;
        public ColliderSpec collider;
    }

    [Serializable]
    public sealed class BuildingFiles
    {
        public string lod0;
        public string lod1;
        public string lod2;
    }

    [Serializable]
    public sealed class ColliderSpec
    {
        public string type;
        public Vector3 center;
        public Vector3 halfExtents;
        public float rotationY;
    }
}
