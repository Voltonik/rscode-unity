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

// shortcut: one theme file for all windows, so two Unity projects open at once share the last one written.
function writeTheme(assets) {
  const json = JSON.stringify(buildTheme(assets), null, 1);
  if (!fs.existsSync(themeFile) || fs.readFileSync(themeFile, 'utf8') !== json) fs.writeFileSync(themeFile, json);
}

function activate(context) {
  const { workspace, RelativePattern, ConfigurationTarget } = require('vscode');
  const root = workspace.workspaceFolders[0];
  const assets = path.join(root.uri.fsPath, 'Assets');
  if (!fs.existsSync(assets)) return;

  const forgetScripts = require('./unity-messages').register(context, assets);
  require('./unity-debug').register(context, root);

  const useUnityLook = async () => {
    const settings = workspace.getConfiguration(undefined, root.uri);
    const value = key => settings.inspect(key);
    const look = unityLook(value('files.exclude').workspaceValue, value('workbench.iconTheme').workspaceValue, value('search.exclude').globalValue);
    for (const [key, to] of Object.entries(look ?? {})) await settings.update(key, to, ConfigurationTarget.Workspace);
  };
  // Again when Unity writes its settings into a project that was opened before it had any.
  context.subscriptions.push(workspace.onDidChangeConfiguration(e => e.affectsConfiguration('files.exclude', root.uri) && useUnityLook()));
  useUnityLook();

  let timer;
  const refresh = (ms = 500) => { forgetScripts(); clearTimeout(timer); timer = setTimeout(writeTheme, ms, assets); };
  const watcher = workspace.createFileSystemWatcher(new RelativePattern(root, 'Assets/**'), false, true, false);
  context.subscriptions.push(watcher, watcher.onDidCreate(() => refresh()), watcher.onDidDelete(() => refresh()), listenForUnity(root.uri.fsPath));
  refresh(5000); // not during startup: the walk holds up the extension host for a few hundred ms
}

// The settings that make the Explorer look like Unity's Project window, for the project's .vscode/settings.json: they are
// only right inside a Unity project, so they cannot be user settings. Nothing when they are already there.
// hidden: the project's files.exclude, where Unity hides asset files. assetTypes: the user's search.exclude, where
// setup.ps1 puts Unity's asset types; only those are shown again.
function unityLook(hidden, iconTheme, assetTypes = {}) {
  if (!hidden) return; // Unity has not written its settings yet, and it never adds them to a file that exists
  const assets = Object.keys(hidden).filter(pattern => pattern in assetTypes);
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
