// node test.js <UnityProject> : compares each folder's theme icon with SimpleFolderIcon's rule, and writes theme.json.
const fs = require('fs'), path = require('path'), assert = require('assert');
const { buildTheme, writeTheme } = require('./extension.js');
const assets = path.join(process.argv[2], 'Assets');

// Unity messages: offered at member level of a class that leads to a Unity type, nowhere else.
const { suggest, scriptIndex } = require('./unity-messages.js');
const find = scriptIndex(assets);
const names = (code, known = () => undefined) => suggest(code.replace('|', ''), code.indexOf('|'), known).map(m => m.name);
const body = (base, inside) => `using UnityEngine;\nnamespace Game {\n    public class Foo${base} {\n        void Start() { }\n${inside}\n    }\n}`;
assert(names(body(' : MonoBehaviour', '        OnTrig|')).includes('OnTriggerEnter'), 'offered in a MonoBehaviour');
assert(!names(body(' : MonoBehaviour', '        OnTrig|')).includes('Start'), 'not offered twice');
assert.deepEqual(names(body(' : MonoBehaviour', '        void Update() {\n            OnTrig|\n        }')), [], 'not inside a method');
assert.deepEqual(names(body(' : MonoBehaviour', '        // OnTrig|')), [], 'not inside a comment');
assert.deepEqual(names(body(' : MonoBehaviour', '        private float OnTrig|')), [], 'not after a field type');
assert.deepEqual(names(body('', '        OnTrig|')), [], 'not in a plain class');
assert.deepEqual(names(body(' : IDisposable', '        OnTrig|')), [], 'not for an interface');
assert.deepEqual(names(body(' : MonoBehaviour', '        struct Hit {\n            OnTrig|\n        }')), [], 'not in a nested struct');
assert(names(body(' : ScriptableObject', '        On|')).includes('OnValidate') && !names(body(' : ScriptableObject', '        On|')).includes('OnTriggerEnter'));
const one = code => suggest(code.replace('|', ''), code.indexOf('|'), () => undefined).find(m => m.name === 'OnTriggerEnter').insert;
assert.equal(one(body(' : MonoBehaviour', '        OnTrig|')), 'private void OnTriggerEnter(Collider other) {\n\t$0\n}');
assert.equal(one(body(' : MonoBehaviour', '        protected void OnTrig|')), 'OnTriggerEnter(Collider other) {\n\t$0\n}');
assert.equal(one(body(' : MonoBehaviour', '        void Late()\n        {\n        }\n        public OnTrig|')), 'void OnTriggerEnter(Collider other)\n{\n\t$0\n}');
// A base class declared in the project is followed to its own base.
for (const [file, expected] of Object.entries(JSON.parse(process.argv[3] ?? '{}')))
  assert.equal(names(`class X : ${file} {\n    OnTrig|`, find).includes('OnTriggerEnter'), expected, file);
// The Unity look: applied to what Unity wrote, once, and never to a project Unity has not written settings for.
const { unityLook } = require('./extension.js');
const unitys = { '**/*.meta': true, '**/*.prefab': true, 'Library/': true }, types = { '**/*.prefab': true };
const look = unityLook(unitys, undefined, types);
assert.deepEqual(look['files.exclude'], { '**/*.meta': true, 'Library/': true }, 'asset types shown, the rest stays hidden');
assert.equal(Object.keys(look).at(-1), 'files.exclude', 'files.exclude is written last');
assert.equal(unityLook(look['files.exclude'], look['workbench.iconTheme'], types), undefined, 'nothing to do the second time');
assert.equal(unityLook(undefined, undefined, types), undefined, 'not before Unity wrote its settings');
assert.deepEqual(unityLook(unitys, undefined)['files.exclude'], unitys, 'no asset list in the user settings: nothing is shown');
const { folderNames, iconDefinitions, fileExtensions } = buildTheme(assets);
const icons = fs.readdirSync(path.join(__dirname, 'icons/folders')).map(f => path.parse(f).name);

let count = 0;
const wrong = [];
for (const e of fs.readdirSync(assets, { withFileTypes: true, recursive: true })) {
  if (!e.isDirectory()) continue;
  const parts = path.relative(path.dirname(assets), path.join(e.parentPath, e.name)).toLowerCase().split(path.sep);
  const match = parts.findLast(p => icons.includes(p));
  const shown = folderNames[parts.slice(-2).join('/')] ?? folderNames[parts.at(-1)];
  count++;
  if (shown !== (match && `folders/${match}`)) wrong.push(parts.join('/'));
}
for (const id of [...Object.values(folderNames), ...Object.values(fileExtensions)])
  assert(fs.existsSync(path.join(__dirname, iconDefinitions[id].iconPath)), id);
console.log(`${count - wrong.length}/${count} folders match Unity. Different:`, wrong);
assert(!wrong.some(p => p.startsWith('assets/_game/')), 'a _Game folder differs from Unity');

// Two projects open at once: the theme keeps the other project's folders, and this project's own win.
const other = path.join(__dirname, 'projects', 'test.json'), theme = () => JSON.parse(fs.readFileSync(path.join(__dirname, 'theme.json'), 'utf8')).folderNames;
fs.mkdirSync(path.dirname(other), { recursive: true });
const mine = Object.keys(folderNames).find(k => k.includes('/'));
fs.writeFileSync(other, JSON.stringify({ 'other project/child': 'folders/scripts', [mine]: 'folders/other' }));
writeTheme(assets);
assert.equal(theme()['other project/child'], 'folders/scripts', 'the other project keeps its folders');
assert.equal(theme()[mine], folderNames[mine], 'this project wins where both name the same pair');
fs.rmSync(other);
writeTheme(assets);
assert.equal(theme()['other project/child'], undefined);
