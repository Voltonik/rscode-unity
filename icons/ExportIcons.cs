using System;
using System.Collections.Generic;
using System.IO;

using UnityEditor;

using UnityEditorInternal;

using UnityEngine;

/// <summary>
/// Writes the icons Unity's Project window draws as 32x32 PNGs, for the unity-explorer editor extension. The icons are
/// Unity's, so they are made on each device from its own Unity install and never stored in the repository.
/// setup.ps1 runs this in a throwaway project: Unity -batchmode -executeMethod ExportIcons.Run -iconsOut [folder].
/// </summary>
static class ExportIcons {
    private const int Size = 32;
    private const string FolderIcons = "Packages/com.seaeees.simple-folder-icon/Icons";

    // File types the Editor knows by extension, whether or not the project holds such an asset.
    private static readonly string[] ByExtension =
        ("cs shader txt uss uxml asmdef asmref prefab unity mat controller overridecontroller mixer physicmaterial mask lighting " +
         "curves wav mp3 ogg aiff flac ttf otf mp4 mov webm dll unitypackage").Split(' ');

    // The ones it names differently from what the Project window draws, or not at all: a type, or an icon's name.
    private static readonly (string extensions, object icon)[] Chosen = {
        ("png jpg jpeg psd tga tif tiff exr hdr gif bmp", typeof(Texture2D)),
        ("fbx obj blend", "PrefabModel Icon"),
        ("anim", typeof(AnimationClip)),
        ("asset", "ScriptableObject Icon"),
        ("hlsl cginc", typeof(ShaderInclude)),
        ("compute", typeof(ComputeShader)),
        ("rendertexture", typeof(RenderTexture)),
        ("physicsmaterial2d", typeof(PhysicsMaterial2D)),
        ("json xml md yaml", typeof(TextAsset)),
    };

    public static void Run() {
        string[] arguments = Environment.GetCommandLineArgs();
        string output = arguments[Array.IndexOf(arguments, "-iconsOut") + 1];
        Directory.CreateDirectory(Path.Combine(output, "files"));
        Directory.CreateDirectory(Path.Combine(output, "folders"));

        Texture plain = EditorGUIUtility.IconContent("DefaultAsset Icon").image;
        Save(plain, Path.Combine(output, "file.png"));
        Save(EditorGUIUtility.IconContent("Folder Icon").image, Path.Combine(output, "folder.png"));
        Save(EditorGUIUtility.IconContent("FolderOpened Icon").image, Path.Combine(output, "folder-open.png"));

        var icons = new Dictionary<string, Texture>();
        foreach (string extension in ByExtension) icons[extension] = InternalEditorUtility.GetIconForFile("x." + extension);
        foreach (var (extensions, icon) in Chosen) {
            foreach (string extension in extensions.Split(' ')) icons[extension] = (icon is Type type) ? AssetPreview.GetMiniTypeThumbnail(type) : EditorGUIUtility.IconContent((string)icon).image;
        }

        // Types that packages bring (input actions, shader graphs...) take the icon of the first such asset in this project.
        foreach (string path in AssetDatabase.GetAllAssetPaths()) {
            string extension = Path.GetExtension(path).TrimStart('.').ToLowerInvariant();
            if ((extension.Length == 0) || icons.ContainsKey(extension) || AssetDatabase.IsValidFolder(path)) continue;

            // A texture's own icon is a thumbnail of its picture.
            Type main = AssetDatabase.GetMainAssetTypeAtPath(path);
            icons[extension] = ((main != null) && typeof(Texture).IsAssignableFrom(main)) ? AssetPreview.GetMiniTypeThumbnail(main) : AssetDatabase.GetCachedIcon(path);
        }

        int files = 0;
        foreach (var pair in icons) {
            if ((pair.Value == null) || (pair.Value == plain)) continue; // the extension falls back to file.png

            Save(pair.Value, Path.Combine(output, "files", pair.Key + ".png"));
            files++;
        }

        // SimpleFolderIcon names each picture after the folder it colours, and pads it by 1/18 on every side.
        int folders = 0;
        if (AssetDatabase.IsValidFolder(FolderIcons)) {
            foreach (string guid in AssetDatabase.FindAssets("t:Texture2D", new[] { FolderIcons })) {
                string path = AssetDatabase.GUIDToAssetPath(guid);
                if (Path.GetDirectoryName(path).Replace('\\', '/') != FolderIcons) continue;

                Save(AssetDatabase.LoadAssetAtPath<Texture2D>(path), Path.Combine(output, "folders", Path.GetFileNameWithoutExtension(path).ToLowerInvariant() + ".png"), 1f / 18f);
                folders++;
            }
        }

        Debug.Log($"ExportIcons: {files} file icons and {folders} folder icons written to {output}");
    }

    /// <summary> Editor icons cannot be read directly, so each is drawn into a small target and read back from there. </summary>
    private static void Save(Texture icon, string file, float trim = 0f) {
        RenderTexture target = RenderTexture.GetTemporary(Size, Size, 0, RenderTextureFormat.ARGB32, RenderTextureReadWrite.Default);
        RenderTexture before = RenderTexture.active;
        Graphics.Blit(icon, target, Vector2.one * (1f - (2f * trim)), Vector2.one * trim);

        RenderTexture.active = target;
        var copy = new Texture2D(Size, Size, TextureFormat.RGBA32, false);
        copy.ReadPixels(new Rect(0, 0, Size, Size), 0, 0);
        copy.Apply();
        RenderTexture.active = before;
        RenderTexture.ReleaseTemporary(target);

        File.WriteAllBytes(file, copy.EncodeToPNG());
        UnityEngine.Object.DestroyImmediate(copy);
    }
}
