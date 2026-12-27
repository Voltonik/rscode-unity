// Gives every folder under Assets the icon SimpleFolderIcon draws in Unity:
// the one named after the folder itself, else after its nearest ancestor that has one.
const fs = require('fs');
const path = require('path');
const net = require('net');
const crypto = require('crypto');

const themeFile = path.join(__dirname, 'theme.json');
const iconNames = dir => fs.readdirSync(path.join(__dirname, 'icons', dir)).map(f => path.parse(f).name);

function buildTheme(assets) {
  const colored = iconNames('folders');
  const files = iconNames('files');
  const folderNames = Object.fromEntries(colored.map(n => [n, `folders/${n}`]));

  // shortcut: a theme key holds one parent only, so equal parent/child pairs share an icon and
  // the last one walked (_Game) wins. Fix if VS Code ever matches longer paths.
  (function walk(dir, parent, inherited) {
    if (!fs.existsSync(dir)) return; // setup.ps1 writes the first theme.json with no project at hand
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const name = entry.name.toLowerCase();
      const own = colored.includes(name);
      if (!own && inherited) folderNames[`${parent}/${name}`] = `folders/${inherited}`;
      else if (!own) delete folderNames[`${parent}/${name}`];
      walk(path.join(dir, entry.name), name, own ? name : inherited);
    }
  })(assets, 'assets', undefined);

  const icons = ['file', 'folder', 'folder-open', ...files.map(n => `files/${n}`), ...colored.map(n => `folders/${n}`)];
  return {
    iconDefinitions: Object.fromEntries(icons.map(i => [i, { iconPath: `./icons/${i}.png` }])),
    file: 'file',
    folder: 'folder',
    folderExpanded: 'folder-open',
    folderNames,
    folderNamesExpanded: folderNames,
    fileExtensions: Object.fromEntries(files.map(n => [n, `files/${n}`])),
  };
}

// All windows share theme.json, so each project keeps its folders in a file of its own and the theme holds them all.
// Where two projects colour the same pair of names differently, the one written last wins: the window in front.
// shortcut: a project's file stays after its window closes, so its folders can colour equal pairs of names that have
// no colour in another project. Delete the file on close if that ever shows.
function writeTheme(assets, walk = true) {
  const theme = buildTheme(''); // the part every project shares
  if (assets) {
    const dir = path.join(__dirname, 'projects');
    const mine = crypto.createHash('md5').update(assets.toLowerCase()).digest('hex') + '.json';
    fs.mkdirSync(dir, { recursive: true });
    if (walk || !fs.existsSync(path.join(dir, mine))) fs.writeFileSync(path.join(dir, mine), JSON.stringify(buildTheme(assets).folderNames));
    for (const file of [...fs.readdirSync(dir).filter(f => f !== mine), mine]) {
      try { Object.assign(theme.folderNames, JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'))); } catch { } // half written by another window
    }
  }
  const json = JSON.stringify(theme, null, 1);
  if (!fs.existsSync(themeFile) || fs.readFileSync(themeFile, 'utf8') !== json) fs.writeFileSync(themeFile, json);
}

function activate(context) {
  const { extensions, window, workspace, RelativePattern, ConfigurationTarget } = require('vscode');
  const root = workspace.workspaceFolders[0];
  const assets = path.join(root.uri.fsPath, 'Assets');
  if (!fs.existsSync(assets)) return;

  // Microsoft's Unity extension offers Unity's messages itself where it is installed (VS Code).
  const forgetScripts = extensions.getExtension('visualstudiotoolsforunity.vstuc') ? () => { } : require('./unity-messages').register(context, assets);
  require('./unity-debug').register(context, root);

  const useUnityLook = async () => {
    const settings = workspace.getConfiguration(undefined, root.uri);
    const look = unityLook(settings.inspect('files.exclude').workspaceValue, settings.inspect('workbench.iconTheme').workspaceValue);
    for (const [key, to] of Object.entries(look ?? {})) await settings.update(key, to, ConfigurationTarget.Workspace);
  };
  // Again when Unity writes its settings into a project that was opened before it had any.
  context.subscriptions.push(workspace.onDidChangeConfiguration(e => e.affectsConfiguration('files.exclude', root.uri) && useUnityLook()));
  useUnityLook();

  let timer;
  const refresh = (ms = 500) => { forgetScripts(); clearTimeout(timer); timer = setTimeout(writeTheme, ms, assets); };
  const watcher = workspace.createFileSystemWatcher(new RelativePattern(root, 'Assets/**'), false, true, false);
  context.subscriptions.push(watcher, watcher.onDidCreate(() => refresh()), watcher.onDidDelete(() => refresh()), listenForUnity(root.uri.fsPath),
    window.onDidChangeWindowState(state => state.focused && writeTheme(assets, false)));
  refresh(5000); // not during startup: the walk holds up the extension host for a few hundred ms
}

// The file types Unity hides in the Explorer although its Project window shows them. Same list as search.exclude in ../settings.json.
const assetTypes = 'dll exe pdf mid midi wav gif ico jpg jpeg png psd tga tif tiff 3ds 3DS fbx FBX lxo LXO ma MA obj OBJ asset cubemap flare mat prefab unity'
  .split(' ').map(type => `**/*.${type}`);

// The settings that make the Explorer look like Unity's Project window, for the project's .vscode/settings.json: they are
// only right inside a Unity project, so they cannot be user settings. Nothing when they are already there.
// hidden: the project's files.exclude, where Unity hides asset files; only those are shown again.
function unityLook(hidden, iconTheme) {
  if (!hidden) return; // Unity has not written its settings yet, and it never adds them to a file that exists
  const assets = assetTypes.filter(pattern => pattern in hidden);
  if (iconTheme === 'unity-explorer' && !assets.length) return;
  return {
    'workbench.iconTheme': 'unity-explorer',
    'files.watcherExclude': Object.fromEntries(['Library', 'Temp', 'Logs', 'obj', 'UserSettings'].map(f => [`**/${f}/**`, true])),
    'files.exclude': Object.fromEntries(Object.entries(hidden).filter(([pattern]) => !assets.includes(pattern))), // last: its change runs this again
  };
}

const pipeName = project => '\\\\.\\pipe\\unity-explorer-' + crypto.createHash('md5').update(project.toLowerCase()).digest('hex').slice(0, 16);

// The optional Unity package "Editor Link" sends "path\nline\ncolumn\n" here, so a double-click in Unity opens in this
// window without starting a second editor process. Unity brings the window to the front itself.
function listenForUnity(project) {
  const { window, Uri, Range } = require('vscode');
  const server = net.createServer(socket => socket.once('data', data => {
    const [file, line, column] = data.toString().split('\n');
    socket.end();
    const at = [Math.max(0, line - 1), Math.max(0, column - 1)];
    window.showTextDocument(Uri.file(file), { selection: new Range(...at, ...at) }).then(undefined, () => { });
  }));
  server.on('error', () => { }); // a second window on the same project: the first one keeps the pipe
  server.listen(pipeName(project));
  return { dispose: () => server.close() };
}

module.exports = { activate, buildTheme, writeTheme, pipeName, unityLook };
