// Offers Unity's message methods (Awake, OnTriggerEnter...) while typing a member of a class that derives from a Unity type.
// Microsoft's Unity extension does this inside Roslyn; it is licensed for Microsoft's editors only, so this is a text-level stand-in.
const fs = require('fs');
const path = require('path');

const messages = {
  MonoBehaviour: [
    'Awake()', 'Start()', 'Update()', 'FixedUpdate()', 'LateUpdate()', 'OnEnable()', 'OnDisable()', 'OnDestroy()', 'OnValidate()', 'Reset()',
    'OnTriggerEnter(Collider other)', 'OnTriggerStay(Collider other)', 'OnTriggerExit(Collider other)',
    'OnCollisionEnter(Collision collision)', 'OnCollisionStay(Collision collision)', 'OnCollisionExit(Collision collision)',
    'OnTriggerEnter2D(Collider2D collision)', 'OnTriggerStay2D(Collider2D collision)', 'OnTriggerExit2D(Collider2D collision)',
    'OnCollisionEnter2D(Collision2D collision)', 'OnCollisionStay2D(Collision2D collision)', 'OnCollisionExit2D(Collision2D collision)',
    'OnControllerColliderHit(ControllerColliderHit hit)', 'OnJointBreak(float breakForce)', 'OnJointBreak2D(Joint2D brokenJoint)',
    'OnParticleCollision(GameObject other)', 'OnParticleSystemStopped()', 'OnParticleTrigger()', 'OnParticleUpdateJobScheduled()',
    'OnMouseDown()', 'OnMouseDrag()', 'OnMouseEnter()', 'OnMouseExit()', 'OnMouseOver()', 'OnMouseUp()', 'OnMouseUpAsButton()',
    'OnBecameVisible()', 'OnBecameInvisible()', 'OnPreCull()', 'OnPreRender()', 'OnPostRender()', 'OnRenderObject()', 'OnWillRenderObject()',
    'OnRenderImage(RenderTexture source, RenderTexture destination)', 'OnDrawGizmos()', 'OnDrawGizmosSelected()', 'OnGUI()',
    'OnApplicationFocus(bool focus)', 'OnApplicationPause(bool pause)', 'OnApplicationQuit()',
    'OnAnimatorIK(int layerIndex)', 'OnAnimatorMove()', 'OnAudioFilterRead(float[] data, int channels)',
    'OnTransformChildrenChanged()', 'OnTransformParentChanged()', 'OnBeforeTransformParentChanged()',
    'OnCanvasGroupChanged()', 'OnCanvasHierarchyChanged()', 'OnRectTransformDimensionsChange()', 'OnDidApplyAnimationProperties()',
  ],
  ScriptableObject: ['Awake()', 'OnEnable()', 'OnDisable()', 'OnDestroy()', 'OnValidate()', 'Reset()'],
  EditorWindow: [
    'CreateGUI()', 'OnGUI()', 'Update()', 'Awake()', 'OnEnable()', 'OnDisable()', 'OnDestroy()', 'OnFocus()', 'OnLostFocus()',
    'OnSelectionChange()', 'OnInspectorUpdate()', 'OnHierarchyChange()', 'OnProjectChange()', 'OnBecameVisible()', 'OnBecameInvisible()',
  ],
  Editor: ['OnEnable()', 'OnDisable()', 'OnDestroy()', 'OnSceneGUI()', 'OnValidate()'],
};

// Comments and string contents become spaces, so braces inside them are not counted. Offsets stay the same.
const blank = text => text.replace(/\/\/.*|\/\*[\s\S]*?(?:\*\/|$)|@"(?:[^"]|"")*(?:"|$)|"(?:[^"\\\n]|\\.)*(?:"|$)|'(?:[^'\\\n]|\\.)*'/g, s => s.replace(/[^\n]/g, ' '));

/** The first base type a type declaration names, without its namespace. `name` picks one declaration; by default any. */
function declaredBase(code, name = '\\w+') {
  const type = new RegExp(`\\b(?:class|struct|record)\\s+${name}\\b\\s*(?:<[^>]*>)?\\s*(?::\\s*([\\w.]+))?`).exec(code);
  return type?.[1]?.split('.').pop();
}

/** The base type of the declaration that owns the innermost open brace; undefined when that brace is not a type's. */
function enclosingBase(before) {
  const open = [];
  let start = 0;
  for (let i = 0; i < before.length; i++) {
    const c = before[i];
    if (c === '{') open.push(before.slice(start, i));
    else if (c === '}') open.pop();
    if (c === '{' || c === '}' || c === ';') start = i + 1;
  }
  return declaredBase(open.at(-1) ?? '');
}

/** Which Unity type a base class leads to. `find` returns the file declaring a class, if the project has one. */
function unityRoot(base, find, depth = 0) {
  if (!base || depth > 8) return undefined;
  if (messages[base]) return base;
  const file = find(base);
  if (file) return unityRoot(declaredBase(blank(fs.readFileSync(file, 'utf8')), base), find, depth + 1);

  // shortcut: a base class from a package or DLL is judged by its name, since only Roslyn knows its real ancestors.
  if (/(Exception|Attribute|EventArgs|Drawer|Provider|Processor|Pass)$/.test(base) || /^I[A-Z]/.test(base)) return undefined;
  if (/Scriptable/.test(base)) return 'ScriptableObject';
  if (/Window$/.test(base)) return 'EditorWindow';
  if (/Editor$/.test(base)) return 'Editor';
  return 'MonoBehaviour';
}

/** The completions for a cursor at `offset`, as { name, signature, insert }. Empty unless a member can be declared there. */
function suggest(text, offset, find) {
  const before = blank(text.slice(0, offset));
  const line = before.slice(before.lastIndexOf('\n') + 1);
  if (line !== text.slice(offset - line.length, offset)) return []; // inside a comment or a string
  if (!/^\s*(?:(?:private|protected|public|internal|virtual|new|void)\s+)*\w*$/.test(line)) return [];

  const root = unityRoot(enclosingBase(before), find);
  if (!root) return [];

  const declared = new Set([...blank(text).matchAll(/\b(?:void|IEnumerator)\s+(\w+)\s*\(/g)].map(m => m[1]));
  const prefix = /\bvoid\s+\w*$/.test(line) ? '' : /\b(private|protected|public|internal)\b/.test(line) ? 'void ' : 'private void ';
  const brace = /\)\s*\r?\n\s*\{/.test(text) ? '\n{' : ' {'; // follow the file's own brace style

  return messages[root].map(signature => ({ name: signature.slice(0, signature.indexOf('(')), signature }))
    .filter(m => !declared.has(m.name))
    .map(m => ({ ...m, root, insert: `${prefix}${m.signature}${brace}\n\t$0\n}` }));
}

/** Class name to file, from the script file names under Assets (Unity's own rule for a MonoBehaviour's file). */
function scriptIndex(assets) {
  let scripts;
  const find = name => {
    if (!scripts) {
      scripts = new Map();
      (function walk(dir) {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (entry.isDirectory()) walk(path.join(dir, entry.name));
          else if (entry.name.endsWith('.cs')) scripts.set(entry.name.slice(0, -3), path.join(dir, entry.name));
        }
      })(assets);
    }
    return scripts.get(name);
  };
  find.reset = () => { scripts = undefined; };
  return find;
}

function register(context, assets) {
  const { languages, CompletionItem, CompletionItemKind, SnippetString } = require('vscode');
  const find = scriptIndex(assets);

  context.subscriptions.push(languages.registerCompletionItemProvider('csharp', {
    provideCompletionItems(document, position) {
      return suggest(document.getText(), document.offsetAt(position), find).map(m => {
        const item = new CompletionItem({ label: m.name, detail: m.signature.slice(m.name.length), description: `${m.root} message` }, CompletionItemKind.Method);
        item.insertText = new SnippetString(m.insert);
        item.sortText = ' ' + m.name; // above Roslyn's own entries for the same typed text
        return item;
      });
    },
  }));
  return find.reset;
}

module.exports = { register, suggest, enclosingBase, unityRoot, scriptIndex, messages };
