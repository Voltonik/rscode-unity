#Requires -Version 5.1
<#
.SYNOPSIS
    Sets up RSCode as the code editor for Unity projects on this Windows device.
.DESCRIPTION
    Installs or configures, in this order: RSCode, the C# extension with Roslyn's language server, a debugger for the
    Unity Editor, the unity-explorer extension (with icons made from this device's own Unity install), RSCode's user
    settings, Unity's External Script Editor, and RSCode as the default app for code files and for git.
    Run it again any time: each step does nothing when it is already done.
.PARAMETER DryRun
    Show what would be installed or changed, and change nothing.
.PARAMETER UnityExe
    The Unity.exe to make the icons with. Default: the newest release found through Unity Hub.
.EXAMPLE
    .\setup.ps1 -DryRun
#>
[CmdletBinding()]
param(
    [switch]$DryRun,
    [string]$UnityExe
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue' # Invoke-WebRequest is many times slower while it draws its progress bar
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem

# ---- What gets installed, and what each download must hash to. Change a version here together with its hash. ----

$RSCodeSigner = 'Artur Rok'   # the name on RSCode's code-signing certificate
$CSharpExtension = 'muhammad-sammy.csharp'   # the open-source build of the C# extension, from Open VSX

# Roslyn's language server (MIT), from the feed Microsoft's own C# extension is built from.
$Roslyn = @{
    Version = '5.15.0-1.26615.14'
    Sha256  = 'ca2ef5a3e4057549080a412f64eb76991eb2bb69ebc37bb06086b7f1d7a5a92e'
    Feed    = 'https://pkgs.dev.azure.com/azure-public/vside/_packaging/msft_consumption/nuget/v3/index.json'
    Package = 'roslyn-language-server.win-x64'
}

# The Mono debugger from DotRush (MIT). It attaches to the Unity Editor; DotRush's own language server is not installed.
$Debugger = @{
    Url    = 'https://github.com/JaneySprings/DotRush/releases/download/2026.11/DotRush.Bundle.DebuggerMono.zip'
    Sha256 = '66675e46198705d0b6d25fdf938f33c9ebc472353b7bb9a085d1e044e1e84f71'
}

# Microsoft.Unity.Analyzers (MIT), from nuget.org. Only used when Microsoft's Unity extension for VS Code is not installed.
$Analyzers = @{
    Url    = 'https://api.nuget.org/v3-flatcontainer/microsoft.unity.analyzers/1.28.0/microsoft.unity.analyzers.1.28.0.nupkg'
    Sha256 = '8b5fcfc94090a5d925a84c78b0091962a8accd682ef978c4753cffbc01cefb21'
}

# Folder colours in Unity's Project window come from this package; its pictures become the Explorer's folder icons.
$FolderIconPackage = 'https://github.com/Voltonik/SimpleFolderIcon.git?path=Packages/com.seaeees.simple-folder-icon'

$CodeTypes = '.cs .csx .shader .hlsl .cginc .compute .glsl .uss .uxml .asmdef .asmref .json .jsonc .yaml .yml .toml .ini .cfg .md .xml .js .mjs .cjs .ts .tsx .jsx .css .scss .py .rs .go .c .cpp .h .hpp .java .lua .sh .ps1 .psm1 .sql .gitignore .gitattributes .editorconfig'.Split(' ')

$Data = Join-Path $env:USERPROFILE '.rscode'          # RSCode keeps settings and extensions here
$Work = Join-Path $env:TEMP 'rscode-unity-setup'      # downloads and build folders; safe to delete
$Todo = New-Object System.Collections.Generic.List[string]   # what is left for the person to do by hand

# ---- Helpers ----

function Say($Text) { Write-Host "`n== $Text" -ForegroundColor Cyan }

# Every change to the device goes through here, so -DryRun can show it instead.
function Step($Text, [scriptblock]$Action) {
    if ($DryRun) { Write-Host "  would: $Text" -ForegroundColor Yellow }
    else { Write-Host "  $Text"; & $Action }
}

function Get-Verified($Url, $Sha256, $Name) {
    New-Item -ItemType Directory -Force $Work | Out-Null
    $file = Join-Path $Work $Name
    if (!(Test-Path $file) -or ((Get-FileHash $file -Algorithm SHA256).Hash -ne $Sha256)) { Invoke-WebRequest $Url -OutFile $file -UseBasicParsing }
    if ((Get-FileHash $file -Algorithm SHA256).Hash -ne $Sha256) {
        Remove-Item $file
        throw "$Name does not match its expected SHA-256, so nothing was installed from it. Source: $Url"
    }
    $file
}

function Expand-Zip($File, $Folder) {
    if (Test-Path $Folder) { Remove-Item $Folder -Recurse -Force }
    [IO.Compression.ZipFile]::ExtractToDirectory($File, $Folder)
}

function Assert-Signed($File, $Signer) {
    $signature = Get-AuthenticodeSignature $File
    if (($signature.Status -ne 'Valid') -or ($signature.SignerCertificate.Subject -notmatch [regex]::Escape($Signer))) {
        throw "$File is not signed by '$Signer' (status $($signature.Status), signer '$($signature.SignerCertificate.Subject)')."
    }
}

# Keys are under HKEY_CURRENT_USER; the name '' is a key's default value. Not Get-ItemProperty: it fails on Unity's key.
function Get-Reg($Key, $Name) { [Microsoft.Win32.Registry]::GetValue("HKEY_CURRENT_USER\$Key", $Name, $null) }
function Set-Reg($Key, $Name, $Value, $Kind = 'String') { [Microsoft.Win32.Registry]::SetValue("HKEY_CURRENT_USER\$Key", $Name, $Value, $Kind) }

function Find-RSCode {
    @("$env:ProgramFiles\RSCode", "$env:LOCALAPPDATA\Programs\RSCode") | Where-Object { Test-Path "$_\rscode.exe" } | Select-Object -First 1
}

function Find-Unity {
    if ($UnityExe) { return $UnityExe }
    $roots = @("$env:ProgramFiles\Unity\Hub\Editor")
    $custom = "$env:APPDATA\UnityHub\secondaryInstallPath.json"
    if (Test-Path $custom) { $roots += Get-Content $custom -Raw | ConvertFrom-Json }
    $roots | Where-Object { $_ -and (Test-Path $_) } | ForEach-Object { Get-ChildItem $_ -Directory } |
        Where-Object { ($_.Name -match '^\d+\.\d+\.\d+f\d+$') -and (Test-Path "$($_.FullName)\Editor\Unity.exe") } |
        Sort-Object { [version]($_.Name -replace 'f\d+$') } | Select-Object -Last 1 | ForEach-Object { "$($_.FullName)\Editor\Unity.exe" }
}

# ---- 1. RSCode ----

Say 'RSCode'
$RSCode = Find-RSCode
if ($RSCode) { Write-Host "  installed at $RSCode" }
else {
    $release = Invoke-RestMethod 'https://api.github.com/repos/rokartur/rscode/releases/latest'
    $asset = $release.assets | Where-Object { $_.name -like 'RSCodeUserSetup-x64-*.exe' } | Select-Object -First 1
    Write-Host "  RSCode is not installed. Its installer is $($asset.name) ($([int]($asset.size / 1MB)) MB) from"
    Write-Host "  $($asset.browser_download_url)"
    Step 'download the installer, check its SHA-256 and signature, then run it (you click through it)' {
        if ((Read-Host '  Download and run it? This is your approval of that download (y/n)') -ne 'y') { throw 'RSCode is needed for everything after this. Install it yourself, then run this script again.' }
        $installer = Get-Verified $asset.browser_download_url ($asset.digest -replace '^sha256:') $asset.name
        Assert-Signed $installer $RSCodeSigner
        Start-Process $installer -Wait
        $script:RSCode = Find-RSCode
        if (!$script:RSCode) { throw 'RSCode was not found after the installer closed.' }
    }
    if (!$RSCode) { $RSCode = "$env:LOCALAPPDATA\Programs\RSCode" } # dry run: where the installer would put it
}
$Exe = "$RSCode\rscode.exe"
$Cli = "$RSCode\bin\rscode.cmd"
$Bun = "$RSCode\bun.exe"   # RSCode's own JavaScript runtime, used below to run two small scripts
$HaveRSCode = Test-Path $Exe

# ---- 2. C# ----

Say 'C# (.NET SDK, C# extension, Roslyn language server)'
$sdks = if (Get-Command dotnet -ErrorAction SilentlyContinue) { @(& dotnet --list-sdks) } else { @() }
if ($sdks | Where-Object { [int]($_ -split '\.')[0] -ge 10 }) { Write-Host '  .NET SDK 10 or newer is installed' }
else { Step 'install the .NET 10 SDK with winget (Roslyn loads Unity''s project files through it)' { winget install --id Microsoft.DotNet.SDK.10 -e --accept-source-agreements --accept-package-agreements } }

$extensions = if ($HaveRSCode) { @(& $Cli --list-extensions --show-versions) } else { @() }
if ($extensions -match "^$([regex]::Escape($CSharpExtension))@") { Write-Host "  $CSharpExtension is installed" }
else { Step "install the extension $CSharpExtension from Open VSX" { & $Cli --install-extension $CSharpExtension } }

$Server = "$Data\roslyn-server\$($Roslyn.Version)\Microsoft.CodeAnalysis.LanguageServer.exe"
if (Test-Path $Server) { Write-Host "  Roslyn language server $($Roslyn.Version) is installed" }
else {
    Step "download Roslyn language server $($Roslyn.Version) from the .NET team's package feed and check it" {
        $base = ((Invoke-RestMethod $Roslyn.Feed).resources | Where-Object { $_.'@type' -like 'PackageBaseAddress*' } | Select-Object -First 1).'@id'
        $package = Get-Verified "$base$($Roslyn.Package)/$($Roslyn.Version)/$($Roslyn.Package).$($Roslyn.Version).nupkg" $Roslyn.Sha256 'roslyn-language-server.zip'
        Expand-Zip $package "$Work\roslyn"
        $tools = Get-ChildItem "$Work\roslyn\tools" -Recurse -Filter 'Microsoft.CodeAnalysis.LanguageServer.exe' | Select-Object -First 1
        Assert-Signed $tools.FullName 'Microsoft Corporation'
        New-Item -ItemType Directory -Force (Split-Path $Server) | Out-Null
        Copy-Item "$($tools.DirectoryName)\*" (Split-Path $Server) -Recurse -Force
    }
}

# ---- 3. Unity debugger ----

Say 'Unity debugger'
if (Test-Path "$Data\unity-debugger\monodbg.dll") { Write-Host '  installed' }
else {
    Step 'download the Mono debugger from DotRush''s release, check it and unpack it' {
        Expand-Zip (Get-Verified $Debugger.Url $Debugger.Sha256 'DotRush.Bundle.DebuggerMono.zip') "$Data\unity-debugger"
    }
}

# ---- 4. Unity analyzers ----
# Unity adds the analyzers it finds in this folder to every project file it writes. It only looks where Microsoft's Unity
# extension for VS Code would be, so without that extension the analyzer goes into a folder of its own next to it.

Say 'Unity code analyzers'
$vscodeExtensions = "$env:USERPROFILE\.vscode\extensions"
if (Get-ChildItem $vscodeExtensions -Directory -Filter 'visualstudiotoolsforunity.vstuc*' -ErrorAction SilentlyContinue | Where-Object { Test-Path "$($_.FullName)\Analyzers\Microsoft.Unity.Analyzers.dll" }) { Write-Host '  already present' }
else {
    Step 'download Microsoft.Unity.Analyzers from nuget.org, check it and put it where Unity looks' {
        Expand-Zip (Get-Verified $Analyzers.Url $Analyzers.Sha256 'microsoft.unity.analyzers.zip') "$Work\analyzers"
        Assert-Signed "$Work\analyzers\analyzers\dotnet\cs\Microsoft.Unity.Analyzers.dll" 'Microsoft Corporation'
        $target = "$vscodeExtensions\visualstudiotoolsforunity.vstuc-0-analyzers-only\Analyzers"
        New-Item -ItemType Directory -Force $target | Out-Null
        Copy-Item "$Work\analyzers\analyzers\dotnet\cs\Microsoft.Unity.Analyzers.dll" $target -Force
    }
}

# ---- 5. unity-explorer extension ----

Say 'unity-explorer extension'
$Icons = "$Data\unity-icons"
$iconsMade = $false
if (Test-Path "$Icons\file.png") { Write-Host "  icons already made ($Icons; delete that folder to make them again)" }
else {
    $unity = Find-Unity
    if (!$unity) { Write-Warning 'No Unity install found, so the Explorer gets no Unity icons. Run again with -UnityExe <path to Unity.exe>.' }
    else {
        Step "make the icons with $unity in a throwaway project (takes a few minutes)" {
            $project = "$Work\icon-project"
            if (Test-Path $project) { Remove-Item $project -Recurse -Force }
            New-Item -ItemType Directory -Force "$project\Assets\Editor", "$project\Packages", "$project\ProjectSettings" | Out-Null
            Copy-Item "$PSScriptRoot\icons\ExportIcons.cs" "$project\Assets\Editor"

            # Without a version file Unity treats the folder as a new project and adds two dozen packages to it.
            $version = (Get-Item $unity).Directory.Parent.Name
            if ($version -match '^\d+\.\d+\.\d+') { Set-Content "$project\ProjectSettings\ProjectVersion.txt" "m_EditorVersion: $version" }

            $packages = [ordered]@{}
            if (Get-Command git -ErrorAction SilentlyContinue) { $packages['com.seaeees.simple-folder-icon'] = $FolderIconPackage }
            else { Write-Warning 'git is not installed, so the coloured folder icons are skipped.' }
            foreach ($module in 'animation', 'imgui', 'imageconversion', 'physics2d') { $packages["com.unity.modules.$module"] = '1.0.0' }

            # Input actions and shader graphs get their icons from packages; the Editor lists the version of each that fits it.
            $bundled = "$(Split-Path $unity)\Data\Resources\PackageManager\Editor\manifest.json"
            if (Test-Path $bundled) {
                $known = (Get-Content $bundled -Raw | ConvertFrom-Json).packages
                foreach ($package in 'com.unity.inputsystem', 'com.unity.shadergraph') { if ($known.$package.version) { $packages[$package] = $known.$package.version } }
            }
            Set-Content "$project\Packages\manifest.json" (@{ dependencies = $packages } | ConvertTo-Json)

            $arguments = '-batchmode', '-quit', '-projectPath', "`"$project`"", '-executeMethod', 'ExportIcons.Run', '-iconsOut', "`"$Icons`"", '-logFile', "`"$Work\icons.log`""
            $run = Start-Process $unity -ArgumentList $arguments -Wait -PassThru
            if (($run.ExitCode -ne 0) -or !(Test-Path "$Icons\file.png")) { throw "Unity did not write the icons (exit code $($run.ExitCode)). Its log: $Work\icons.log" }
            $script:iconsMade = $true
        }
    }
}

$source = "$PSScriptRoot\unity-explorer"
$version = (Get-Content "$source\package.json" -Raw | ConvertFrom-Json).version
if (!$iconsMade -and ($extensions -contains "local.unity-explorer@$version")) { Write-Host "  unity-explorer $version is installed" }
else { Step "build unity-explorer $version with those icons and install it in RSCode" {
    $stage = "$Work\vsix"
    if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
    New-Item -ItemType Directory -Force "$stage\extension\icons\files", "$stage\extension\icons\folders" | Out-Null
    Copy-Item "$source\*" "$stage\extension" -Recurse -Force
    if (Test-Path $Icons) { Copy-Item "$Icons\*" "$stage\extension\icons" -Recurse -Force }

    # The icon theme lists whatever icons exist; the extension rewrites it for each project's folders later.
    Push-Location "$stage\extension"
    try { & $Bun -e "require('./extension.js').writeTheme('')" } finally { Pop-Location }

    $manifest = Get-Content "$source\package.json" -Raw | ConvertFrom-Json
    Set-Content -LiteralPath "$stage\extension.vsixmanifest" -Encoding UTF8 -Value @"
<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
<Metadata><Identity Language="en-US" Id="$($manifest.name)" Version="$version" Publisher="$($manifest.publisher)"/><DisplayName>$($manifest.displayName)</DisplayName><Description>$($manifest.displayName)</Description>
<Properties><Property Id="Microsoft.VisualStudio.Code.Engine" Value="$($manifest.engines.vscode)"/></Properties></Metadata>
<Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation><Dependencies/>
<Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/></Assets></PackageManifest>
"@
    Set-Content -LiteralPath "$stage\[Content_Types].xml" -Encoding UTF8 -Value '<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension=".json" ContentType="application/json"/><Default Extension=".vsixmanifest" ContentType="text/xml"/><Default Extension=".js" ContentType="application/javascript"/><Default Extension=".png" ContentType="image/png"/><Default Extension=".woff" ContentType="font/woff"/><Default Extension=".txt" ContentType="text/plain"/></Types>'

    # Not Compress-Archive: Windows PowerShell writes backslashes into the archive, which the installer rejects.
    $vsix = "$Work\unity-explorer-$version.vsix"
    if (Test-Path $vsix) { Remove-Item $vsix }
    $zip = [IO.Compression.ZipFile]::Open($vsix, 'Create')
    try {
        Get-ChildItem -LiteralPath $stage -Recurse -File | ForEach-Object {
            [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $_.FullName.Substring($stage.Length + 1).Replace('\', '/'))
        }
    } finally { $zip.Dispose() }

    & $Cli --install-extension $vsix --force
} }

# ---- 6. RSCode user settings ----

Say "RSCode user settings ($Data\User\settings.json)"
if ($HaveRSCode) {
    $arguments = "$PSScriptRoot\apply-settings.js", "$Data\User\settings.json", "$PSScriptRoot\settings.json", $RSCode, $Server
    if ($DryRun) { $arguments += '--dry-run' }
    & $Bun @arguments
} else { Write-Host '  would: add the settings from settings.json that are missing' -ForegroundColor Yellow }

# ---- 7. Unity ----
# Unity's own Visual Studio package treats RSCode as VS Code (it only checks the program's path for "code"), so it writes
# the project files and opens scripts in RSCode with no extra Unity script. These preferences apply to every Unity version.

Say 'Unity preferences'
$prefs = 'Software\Unity Technologies\Unity Editor 5.x'
$editor = 'kScriptsDefaultApp_h2657262712'              # Preferences > External Tools > External Script Editor
$generation = 'unity_project_generation_flag_h3448460154'   # which packages get project files: 3 = embedded and local
$currentEditor = if (Get-Reg $prefs $editor) { [Text.Encoding]::UTF8.GetString((Get-Reg $prefs $editor)).TrimEnd([char]0) }
if (($currentEditor -eq $Exe) -and ((Get-Reg $prefs $generation) -eq 3)) { Write-Host '  External Script Editor is RSCode; project files for embedded and local packages only' }
else {
    Step "set the External Script Editor to $Exe and project files to embedded and local packages only" {
        Set-Reg $prefs $editor ([byte[]]([Text.Encoding]::UTF8.GetBytes($Exe) + 0)) 'Binary'
        Set-Reg $prefs $generation 3 'DWord'
    }
    if (Get-Process Unity -ErrorAction SilentlyContinue) { $Todo.Add('Unity is open and saves its own copy of its preferences when it closes: close Unity, then run this script once more (or pick RSCode yourself under Edit > Preferences > External Tools > External Script Editor > Browse).') }
}

# ---- 8. Default app for code files, and for git ----

Say 'Default editor'
$classes = 'Software\Classes'
$open = "`"$Exe`" `"%1`""
if (((Get-Reg "$classes\RSCode.SourceFile\shell\open\command" '') -eq $open) -and ((Get-Reg "$classes\$($CodeTypes[-1])\OpenWithProgids" 'RSCode.SourceFile') -ne $null)) { Write-Host '  RSCode is registered for code file types' }
else { Step 'register RSCode for code file types (Open with, Default apps)' {
    Set-Reg "$classes\RSCode.SourceFile" '' 'Source file'
    Set-Reg "$classes\RSCode.SourceFile\DefaultIcon" '' "$Exe,0"
    Set-Reg "$classes\RSCode.SourceFile\shell\open\command" '' $open
    Set-Reg "$classes\Applications\rscode.exe" 'FriendlyAppName' 'RSCode'
    Set-Reg "$classes\Applications\rscode.exe\shell\open\command" '' $open
    Set-Reg "$classes\Applications\rscode.exe\Capabilities" 'ApplicationName' 'RSCode'
    Set-Reg "$classes\Applications\rscode.exe\Capabilities" 'ApplicationDescription' 'Code editor'
    Set-Reg 'Software\RegisteredApplications' 'RSCode' 'Software\Classes\Applications\rscode.exe\Capabilities'
    foreach ($type in $CodeTypes) {
        Set-Reg "$classes\Applications\rscode.exe\SupportedTypes" $type ''
        Set-Reg "$classes\Applications\rscode.exe\Capabilities\FileAssociations" $type 'RSCode.SourceFile'
        Set-Reg "$classes\$type\OpenWithProgids" 'RSCode.SourceFile' ''
    }
} }
# Windows guards a person's own choice of default app: only they can change it, in Settings.
$chosen = @{}
foreach ($type in $CodeTypes) { $chosen[$type] = Get-Reg "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\$type\UserChoice" 'ProgId' }
$free = @($CodeTypes | Where-Object { !$chosen[$_] -and ((Get-Reg "$classes\$_" '') -ne 'RSCode.SourceFile') })
if ($free) {
    Step "make RSCode the default app for: $($free -join ' ')" {
        foreach ($type in $free) { Set-Reg "$classes\$type" '' 'RSCode.SourceFile' }

        # Tells Explorer that file associations changed, so it does not keep the old ones until the next sign-in.
        $shell = Add-Type -Namespace RSCodeSetup -Name Shell -PassThru -MemberDefinition '[DllImport("shell32.dll")] public static extern void SHChangeNotify(int eventId, int flags, IntPtr item1, IntPtr item2);'
        $shell::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)
    }
}

# What Windows really opens each type with: it keeps an earlier choice, and asks once where several apps claim a type.
$assoc = Add-Type -Namespace RSCodeSetup -Name Assoc -PassThru -MemberDefinition '[DllImport("Shlwapi.dll", CharSet = CharSet.Unicode)] public static extern uint AssocQueryString(int flags, int str, string assoc, string extra, System.Text.StringBuilder result, ref uint length);'
$others = @($CodeTypes | Where-Object {
    $length = 1024; $command = New-Object Text.StringBuilder 1024
    ($assoc::AssocQueryString(0, 1, $_, 'open', $command, [ref]$length) -ne 0) -or ($command.ToString() -notlike '*rscode.exe*')
})
if ($others) { $Todo.Add("Windows does not open these with RSCode yet, because another app claims them or you chose one before: $($others -join ' '). Only you can change that: open Settings > Apps > Default apps > RSCode (or run:  start ms-settings:defaultapps?registeredAppUser=RSCode ) and set the ones you want.") }

if (Get-Command git -ErrorAction SilentlyContinue) {
    $gitEditor = "'$($Cli -replace '\\', '/')' --wait"
    if ((& git config --global core.editor) -eq $gitEditor) { Write-Host '  git already uses RSCode for commit messages' }
    else { Step "git config --global core.editor $gitEditor" { & git config --global core.editor $gitEditor } }
}

# ---- What is left ----

$Todo.Add('The first time a folder opens in RSCode it is in Restricted Mode and C# stays off: click "Manage" in the blue bar at the top, then "Trust".')
$Todo.Add('In a Unity project, answer "Yes" when RSCode asks to show it like Unity''s Project window (once per project).')
Say 'Left for you'
$Todo | ForEach-Object { Write-Host "  - $_" }
if ($DryRun) { Write-Host "`nDry run: nothing was changed." -ForegroundColor Yellow }
