namespace TheInfiniteSeaworld.Core
{
    /// <summary>Shared world scale. Keep these values synchronized with the prototype.</summary>
    public static class WorldConstants
    {
        public const float ChunkSize = 128f;
        public const int ChunkSegments = 24;
        public const float WaterLevel = 0f;
        public const float MaxDepth = 100000f;
        public const float MaxElevation = 200000f;
        public const int DefaultRenderRadius = 3;
        public const float SkyLayerHeight = 35f;
    }

    public enum WorldLayer
    {
        Underwater,
        Surface,
        Sky,
    }

    public static class WorldLayerUtility
    {
        public static WorldLayer ForHeight(float height)
        {
            if (height < WorldConstants.WaterLevel) return WorldLayer.Underwater;
            if (height > WorldConstants.SkyLayerHeight) return WorldLayer.Sky;
            return WorldLayer.Surface;
        }
    }
}
