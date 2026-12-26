using System.IO;
using TheInfiniteSeaworld.Runtime;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace TheInfiniteSeaworld.EditorTools
{
    public static class SeaWorldSceneBuilder
    {
        [MenuItem("SeaWorld/Create Main Scene")]
        public static void CreateMainScene()
        {
            Scene scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
            var root = new GameObject("SeaWorldBootstrap");
            SeaWorldBootstrap bootstrap = root.AddComponent<SeaWorldBootstrap>();

            const string manifestPath = "Assets/Resources/Buildings/manifest.json";
            if (File.Exists(manifestPath))
            {
                TextAsset manifest = AssetDatabase.LoadAssetAtPath<TextAsset>(manifestPath);
                if (manifest != null)
                {
                    var serialized = new SerializedObject(bootstrap);
                    serialized.FindProperty("buildingManifest").objectReferenceValue = manifest;
                    serialized.ApplyModifiedPropertiesWithoutUndo();
                }
            }

            const string directory = "Assets/Scenes";
            const string path = directory + "/Main.unity";
            Directory.CreateDirectory(directory);
            EditorSceneManager.SaveScene(scene, path);
            EditorSceneManager.OpenScene(path);
            Debug.Log($"Created {path}. Press Play to run the Unity vertical slice.");
        }
    }
}
