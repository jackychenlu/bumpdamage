// Writes data/godot-types.json and data/unity-types.json: names of classes, what they inherit from and
// which class their properties and methods give back. The scanners need this to follow `a.b().c`.
import fs from 'node:fs';
import { godotApi, unityApi } from './engine-api.mjs';
import { RELEASES } from './sources.mjs';

const save = (name, data) => {
  const file = new URL(`../data/${name}.json`, import.meta.url);
  fs.writeFileSync(file, JSON.stringify(data, null, 0).replace(/\},"/g, '},\n"') + '\n');
  console.log(name, fs.statSync(file).size, 'bytes,', Object.keys(data.classes).length, 'classes');
};
const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));

function godot() {
  const classes = {};
  const versions = Object.keys(RELEASES.godot).map(godotApi);
  const known = new Set(versions.flatMap((api) => Object.keys(api)));
  // Plain values such as Vector2 have no members that a rule could care about.
  const value = new Set(['int', 'float', 'bool', 'String', 'StringName', 'NodePath', 'Variant', 'Array', 'Dictionary', 'Callable', 'Signal', 'RID', 'Color', '@GlobalScope', '@GDScript', '@C#']);
  const isValue = (t) => value.has(t) || /^(Packed|Vector|Rect2|Transform|Basis|Quaternion|Plane|AABB|Projection)/.test(t);
  for (const api of versions) {
    for (const [name, { base, members }] of Object.entries(api)) {
      if (isValue(name)) continue;
      const c = (classes[name] ??= {});
      if (base) c.base = base;
      for (const [member, m] of Object.entries(members)) {
        const type = m.type?.split(',')[0].replace(/\[\]$/, '[]');
        const element = type?.replace(/\[\]$/, '');
        if (type && known.has(element) && !isValue(element) && ['property', 'method'].includes(m.kind)) (c.members ??= {})[member] = type;
        if (m.virtual && m.params.some(([, t]) => known.has(t) && !isValue(t))) (c.callbacks ??= {})[member] = m.params.map(([, t]) => (known.has(t) && !isValue(t) ? t : ''));
      }
    }
  }
  const singletons = Object.keys(Object.assign({}, ...versions.map((api) => Object.fromEntries(Object.entries(api['@GlobalScope'].members).filter(([n, m]) => m.kind === 'property' && m.type === n)))));
  save('godot-types', { singletons: singletons.sort(), classes: sorted(classes) });
}

function unity() {
  const classes = {};
  // Several classes share a name with one in a package, such as Image and Button of uGUI.
  // The namespace tells them apart, so it is kept as an index into this list.
  const namespaces = [];
  for (const version of ['2021.3', '6000.0', '6000.7']) {
    const api = unityApi(version);
    const declared = (name) => api[name]?.find((d) => ['class', 'struct', 'interface'].includes(d.kind) && /^Unity/.test(d.ns ?? ''));
    const strip = (type) => type.replace(/^(?:\w+\.)+/, '');
    for (const key of Object.keys(api)) {
      if (key.includes('.')) continue;
      const d = declared(key);
      if (!d) continue;
      const c = (classes[key] ??= {});
      // A partial class may name its base in one file and only interfaces in the others.
      const bases = api[key].map((x) => x.base && strip(x.base)).filter((b) => b && b !== key && declared(b));
      const base = bases.find((b) => api[b].some((x) => x.kind === 'class')) ?? bases[0];
      if (base) c.base = base;
      for (const x of api[key]) {
        if (!/^Unity/.test(x.ns ?? '')) continue;
        if (!namespaces.includes(x.ns)) namespaces.push(x.ns);
        c.in = [...new Set([...(c.in ?? []), namespaces.indexOf(x.ns)])];
      }
    }
    for (const [key, list] of Object.entries(api)) {
      const [owner, member, more] = key.split('.');
      if (!member || more || !classes[owner] ) continue;
      const type = strip(list[0].type ?? '');
      const element = type.replace(/\[\]$/, '');
      if (member !== owner && declared(element) && !/^(Vector|Quaternion|Color|Matrix4x4|Rect|Bounds|Ray|GUIStyle|GUIContent|LayerMask)/.test(element)) (classes[owner].members ??= {})[member] = type;
    }
  }
  save('unity-types', { namespaces, classes: sorted(classes) });
}
godot();
unity();
