// Attaches a debugger to the Unity Editor. The adapter is DotRush's Mono debugger (MIT), which setup.ps1 installs;
// Microsoft's Unity debugger is licensed for Microsoft's editors only.
const fs = require('fs');
const os = require('os');
const path = require('path');

const adapter = path.join(os.homedir(), '.rscode', 'unity-debugger', 'monodbg.dll');

function register(context, folder) {
  const { commands, debug, extensions, DebugAdapterExecutable } = require('vscode');
  const attach = { name: 'Attach to Unity', type: 'unity', request: 'attach', cwd: folder.uri.fsPath };

  context.subscriptions.push(
    debug.registerDebugAdapterDescriptorFactory('unity', {
      createDebugAdapterDescriptor() {
        if (!fs.existsSync(adapter)) throw new Error(`The Unity debugger is not installed (${adapter}). Run setup.ps1 from the rscode-unity repository.`);
        return new DebugAdapterExecutable('dotnet', [adapter]);
      },
    }),
    // F5 with no launch.json arrives here with an empty configuration.
    debug.registerDebugConfigurationProvider('unity', { resolveDebugConfiguration: (_, configuration) => ({ ...attach, ...configuration }) }),
    commands.registerCommand('unityExplorer.attach', () => debug.startDebugging(folder, attach)),
  );

  // Unity writes a launch.json for Microsoft's debugger ("vstuc"). Where that extension is missing, F5 attaches with this one.
  commands.executeCommand('setContext', 'unityExplorer.f5Attaches', !extensions.getExtension('visualstudiotoolsforunity.vstuc'));
}

module.exports = { register };
