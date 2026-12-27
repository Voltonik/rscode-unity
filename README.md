# RSCode for Unity

Sets up [RSCode](https://github.com/rokartur/rscode) as the code editor for Unity projects on a Windows device, with one script.

After it runs:

- Double-clicking a script in Unity opens it in RSCode, with C# autocomplete, hover, go-to-definition and Unity's code analyzers.
- **F5** in RSCode attaches a debugger to the open Unity Editor; breakpoints in your scripts are hit.
- Typing `OnTrig` inside a `MonoBehaviour` offers `OnTriggerEnter(Collider other)` and the other Unity messages.
- In a Unity project the Explorer looks like Unity's Project window: Unity's own icons, coloured folders, assets shown.
- RSCode is the editor for code files in Windows and for git commit messages.

No Unity project needs a script, a package or settings of its own for this. (One small package is optional, for faster opens: see below.)

## Install

You need Windows 10 or 11, [git](https://git-scm.com/download/win) and at least one Unity Editor installed through Unity Hub.

```powershell
git clone https://github.com/Voltonik/rscode-unity.git
```

```powershell
cd rscode-unity
```

See what it would do, without changing anything:

```powershell
powershell -ExecutionPolicy Bypass -File .\setup.ps1 -DryRun
```

Then run it:

```powershell
powershell -ExecutionPolicy Bypass -File .\setup.ps1
```

It needs no administrator rights. Run it again whenever you like: steps that are already done are skipped.

To make the icons with a particular Unity version, add `-UnityExe "C:\Program Files\Unity\Hub\Editor\<version>\Editor\Unity.exe"`.

## What the script does

| Step | What it installs or changes | Where it comes from | How it is checked |
| --- | --- | --- | --- |
| RSCode | The editor, if it is missing. **It asks you first**, and you click through the installer yourself. | Latest release on RSCode's GitHub page | SHA-256 that GitHub publishes for the file, and the installer's code signature |
| .NET SDK 10 | Only if no SDK 10 or newer is installed | `winget` | winget's own check |
| C# extension | `muhammad-sammy.csharp`, the open-source build of the C# extension | Open VSX, through RSCode | RSCode's own check |
| Roslyn language server | Version pinned at the top of `setup.ps1`, in `~\.rscode\roslyn-server\` | The .NET team's public package feed | Pinned SHA-256, and Microsoft's code signature |
| Unity debugger | The Mono debugger from DotRush, in `~\.rscode\unity-debugger\` | DotRush's GitHub release | Pinned SHA-256 |
| Unity analyzers | `Microsoft.Unity.Analyzers`, only if Microsoft's Unity extension for VS Code is not installed | nuget.org | Pinned SHA-256, and Microsoft's code signature |
| Icons | 32 px icons in `~\.rscode\unity-icons\`, drawn by your own Unity Editor in a throwaway project (a few minutes, once) | Your Unity install | - |
| `unity-explorer` | The extension in this repository, built with those icons | This repository | - |
| RSCode settings | Adds the settings in `settings.json` that you have not set yourself. Your own values and comments are kept. | This repository | - |
| Unity preferences | External Script Editor = RSCode; project files for embedded and local packages only | - | - |
| Default editor | Registers RSCode for code file types (it appears under *Open with* and in *Default apps*), makes it the default where Windows allows, and sets git's `core.editor` | - | - |

Everything is installed for the current user only. Downloads go to `%TEMP%\rscode-unity-setup`, which you can delete afterwards.

## What you click yourself

The script cannot and should not do these for you:

1. **Trust the folder.** The first time a project opens in RSCode it is in Restricted Mode and C# stays off. Click **Manage** in the blue bar at the top, then **Trust**.
2. **Default app for code files.** RSCode becomes the default straight away only for file types no other app claims (Unity's own, such as `.asmdef` and `.uss`). For the rest Windows keeps the app you chose before, or asks once the first time you open such a file. The script lists them at the end. To set them in one place, open **Settings > Apps > Default apps > RSCode** and pick RSCode for the ones you want.
3. **If Unity was open while the script ran**, close Unity and run the script once more, because Unity writes its own copy of its preferences when it closes.

## Using it

- **Open a script**: double-click it in Unity. Unity writes the project files and opens RSCode on the project folder.
- **Debug**: with the project open in Unity, press **F5** in RSCode (or run **Unity: Attach Debugger**). The first time, Unity asks to switch to debug mode: choose **Enable debugging for this session**.
- **Unity's look**: a folder with `ProjectSettings/ProjectVersion.txt` and `Assets` gets Unity's icons and shows its asset files by itself, with no question. The extension does it by adding three settings (icon theme, assets shown, Unity's cache folders not watched) to the `.vscode/settings.json` Unity writes for the project, so a project that keeps that file in git shows it as changed once. Other folders are left alone. To switch it off for one project, disable the Unity Explorer extension for that workspace.
- **Unity messages**: inside a class that derives from `MonoBehaviour`, `ScriptableObject`, `EditorWindow` or `Editor`, start typing a message name on an empty line.

## How Unity and RSCode are connected

Unity's own *Visual Studio Editor* package accepts any editor whose program path contains "code", so it treats `rscode.exe` as VS Code: it writes the solution and project files, adds Unity's analyzers, and opens files at the right line. Nothing is added to your Unity projects.

Opening a file this way holds Unity up for a moment, because Unity re-checks its project files before every open: about 0.4 s in a small project and 1.5 to 2 s in a large one (measured on Unity 6000.6 and 6000.4).

### Optional: instant opens

The [Editor Link](https://github.com/Voltonik/unity-editor-link) package skips that check and hands the file straight to the RSCode window that has the project open. A script then shows about 0.05 to 0.12 s after the double-click, and Unity is held up for under 0.05 s. It is the one thing that goes into a project. Add it in Unity with **Window > Package Manager > + > Install package from git URL**:

```
https://github.com/Voltonik/unity-editor-link.git
```

## Updating

The versions and hashes of the Roslyn language server, the debugger and the analyzers are at the top of `setup.ps1`. To move to a newer one, change the version and its SHA-256 together, then run the script.

To make the icons again (for example after a Unity upgrade), delete `~\.rscode\unity-icons` and run the script.

## The same extension in VS Code

The script installs Unity Explorer into RSCode only. The same file also works in VS Code, where Microsoft's Unity extension keeps doing the debugging and the Unity messages, and Unity Explorer adds the Project-window look and the fast opens. After the script has run:

```powershell
code --install-extension (Get-Item "$env:TEMP\rscode-unity-setup\unity-explorer-*.vsix" | Sort-Object LastWriteTime | Select-Object -Last 1).FullName --force
```

If you use VS Code profiles, run it again with `--profile <name>` for each profile that should have it.

## Undoing it

- Unity: **Edit > Preferences > External Tools > External Script Editor**, pick another editor.
- git: `git config --global core.editor "<your editor>"`.
- File types: **Settings > Apps > Default apps**.
- Everything else lives in `~\.rscode` and goes away when RSCode is uninstalled and that folder is deleted.

## Licences

This repository is under the MIT licence (see `LICENSE`).

| Part | Licence | Note |
| --- | --- | --- |
| RSCode | Apache-2.0 | Downloaded from its own release page |
| C# extension (`muhammad-sammy.csharp`) | MIT | |
| Roslyn language server | MIT | |
| Microsoft.Unity.Analyzers | MIT | |
| DotRush Mono debugger | MIT | Includes Microsoft's debug-protocol library, which Microsoft licenses for redistribution with other programs |
| Darkbox colour themes (`unity-explorer/themes`) | MIT | Licence file is in that folder |
| SimpleFolderIcon (folder pictures) | MIT | Fetched by Unity while the icons are made |

**Not used, on purpose:** Microsoft's C# Dev Kit, its Unity extension for VS Code and its `vsdbg` debugger are licensed for Microsoft's own editors only, so this setup neither installs nor copies them.

**Unity's icons are not in this repository.** They belong to Unity, so each device draws them from its own Unity install.
