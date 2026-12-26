// bun apply-settings.js <user settings.json> <defaults.json> <RSCode folder> <Roslyn server exe> [--dry-run]
// Adds the settings from defaults.json that the user's file does not have yet, and sets the two this device needs. What is
// already in the file wins, and its comments and layout are kept. Prints one line per change.
const fs = require('fs');
const path = require('path');

const [file, defaultsFile, rscode, server, dryRun] = process.argv.slice(2);
// RSCode ships this library with its built-in extensions; it edits JSON that has comments without rewriting the file.
const { parse, modify, applyEdits } = require(path.join(rscode, 'resources', 'app', 'extensions', 'configuration-editing', 'node_modules', 'jsonc-parser'));

let text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '{}';
const before = text;
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const set = (keys, value) => {
  text = applyEdits(text, modify(text, keys, value, { formattingOptions: { insertSpaces: true, tabSize: 4 } }));
  console.log(`  ${dryRun ? 'would set' : 'set'} ${keys.join(' > ')}`);
};

for (const [key, value] of Object.entries(JSON.parse(fs.readFileSync(defaultsFile, 'utf8')))) {
  const current = parse(text)[key];
  if (current === undefined) set([key], value);
  else if (isObject(value) && isObject(current)) for (const [inner, innerValue] of Object.entries(value)) if (!(inner in current)) set([key, inner], innerValue);
}

// These depend on the device or on which C# extension is installed, so they are set even when present.
const required = [
  [['dotnet.server.path'], server],
  [['[csharp]', 'editor.defaultFormatter'], 'muhammad-sammy.csharp'], // a formatter id copied over from VS Code names an extension RSCode cannot have
];
for (const [keys, value] of required) if (keys.reduce((node, key) => node?.[key], parse(text)) !== value) set(keys, value);

if (text === before) console.log('  settings already up to date');
else if (!dryRun) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
