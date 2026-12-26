using NUnit.Framework;
using TheInfiniteSeaworld.Core;
using UnityEngine;

namespace TheInfiniteSeaworld.Tests
{
    public sealed class WorldCoreTests
    {
        [Test]
        public void HashIsDeterministicAndMatchesPrototypeFixture()
        {
            Assert.AreEqual(WorldSeed.Hash32("SEA-2026", "4", "-9"), WorldSeed.Hash32("SEA-2026", "4", "-9"));
            Assert.AreEqual(2861232150u, WorldSeed.Hash32("SEA-2026", "4", "-9"));
            Assert.AreNotEqual(WorldSeed.Hash32("SEA-2026", "4", "-9"), WorldSeed.Hash32("SEA-2027", "4", "-9"));
        }

        [Test]
        public void HeightFieldMatchesPrototypeFixtures()
        {
            Assert.AreEqual(13.000000f, TerrainSampler.SampleHeight(0f, 0f, "SEA-2026"), 0.02f);
            Assert.AreEqual(-1.921127f, TerrainSampler.SampleHeight(64f, 64f, "SEA-2026"), 0.02f);
            Assert.AreEqual(-12.312538f, TerrainSampler.SampleHeight(128f, 0f, "SEA-2026"), 0.02f);
            // Deep values use the expanded vertical scale; allow for Float32 noise rounding.
            Assert.AreEqual(-71978.7325f, TerrainSampler.SampleHeight(-128f, 128f, "SEA-2026"), 2f);
        }

        [Test]
        public void VerticalScaleReachesRequestedDepthAndElevation()
        {
            Assert.AreEqual(-WorldConstants.MaxDepth, TerrainSampler.MapHeight(-29f));
            Assert.AreEqual(WorldConstants.MaxElevation, TerrainSampler.MapHeight(32f));
            Assert.AreEqual(13f, TerrainSampler.MapHeight(13f));
        }

        [Test]
        public void NegativeChunkCoordinatesUseFloorNotTruncate()
        {
            ChunkCoordinate coordinate = ChunkCoordinate.FromWorld(-1f, WorldConstants.ChunkSize + 1f);
            Assert.AreEqual(-1, coordinate.X);
            Assert.AreEqual(1, coordinate.Z);
        }

        [Test]
        public void LayersCoverUnderwaterSurfaceAndSky()
        {
            Assert.AreEqual(WorldLayer.Underwater, WorldLayerUtility.ForHeight(-2f));
            Assert.AreEqual(WorldLayer.Surface, WorldLayerUtility.ForHeight(2f));
            Assert.AreEqual(WorldLayer.Sky, WorldLayerUtility.ForHeight(50f));
        }
    }
}
