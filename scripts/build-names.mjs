// Writes data/godot-names.json: every class and member of Godot that is not the same in all releases,
// and the releases it is in. Read from the class reference, which Godot generates from the engine itself.
import fs from 'node:fs';
import { godotApi } from './engine-api.mjs';
import { RELEASES } from './sources.mjs';

const releases = Object.keys(RELEASES.godot);
const apis = releases.map(godotApi);
const KIND = { property: 'p', method: 'm', signal: 's', constant: 'c' };

/** `[0, 1, 2, 5]` -> `0-3,5-`. The end is the first release without it. */
function spans(indexes) {
  const out = [];
  for (const i of indexes) {
    if (out.at(-1)?.[1] === i) out.at(-1)[1]++;
    else out.push([i, i + 1]);
  }
  return out.map(([a, b]) => `${a}-${b === releases.length ? '' : b}`).join(',');
}
const where = (test) => releases.map((_, i) => i).filter((i) => test(apis[i]));
const everywhere = '0-';
/** `1-3`: one argument is required, three are possible. */
const counted = (m) => `${m.params.filter((p) => !p[2]).length}-${m.vararg ? '' : m.params.length}`;

/** New classes that older ones now inherit from, such as AnimationMixer. Members may have moved there. */
const inserted = new Set();
apis.forEach((api, i) => {
  for (const name of Object.keys(apis[0])) for (let c = api[name]; c?.base; c = api[c.base]) if (i && !apis[0][c.base]) inserted.add(c.base);
});

/** Class -> every member that it has had itself. */
const used = new Map();
for (const api of apis) for (const [name, { members }] of Object.entries(api)) used.set(name, new Set([...(used.get(name) ?? []), ...Object.keys(members).filter((m) => !members[m].overrides), ...Object.values(members).flatMap((m) => [m.getter, m.setter]).filter(Boolean)]));

const classes = {};
const members = {};
const calls = {};
const names = [...new Set(apis.flatMap((a) => Object.keys(a)))].sort();
for (const name of names) {
  const when = where((a) => a[name]);
  if (spans(when) !== everywhere) classes[name] = spans(when);
  // `kind:name` -> releases. A property also brings the methods that read and write it.
  const found = new Map();
  for (const i of when) {
    const all = new Map();
    const entry = {};
    // What a class inherits counts as its own, otherwise a member that moves to a new parent would seem to be gone.
    for (let c = name; c; c = apis[i][c]?.base) for (const [member, m] of Object.entries(apis[i][c]?.members ?? {})) if (c === name || used.get(name).has(member)) entry[member] ??= m;
    for (const [member, m] of Object.entries(entry)) {
      // Godot has always called these. They were only missing from the documentation.
      if (name === 'Object' && m.virtual) continue;
      // `overrides` only gives another default to a property of a parent. Properties such as `_data` are for files.
      if (member.startsWith('theme/') || m.overrides || (m.kind === 'property' && !/^[a-z]\w*$/.test(member))) continue;
      all.set(`${m.virtual ? 'v' : KIND[m.kind]}:${member}`, m.kind === 'method' ? counted(m) : null);
      if (m.kind !== 'property') continue;
      // Several properties can share one method, which then also takes a number that says which one is meant.
      if (/^\w+$/.test(m.getter ?? '') && !entry[m.getter]) all.set(`m:${m.getter}`, all.has(`m:${m.getter}`) ? '' : '0-0');
      if (/^\w+$/.test(m.setter ?? '') && !entry[m.setter]) all.set(`m:${m.setter}`, all.has(`m:${m.setter}`) ? '' : '1-1');
    }
    for (const [key, count] of all) {
      if (!found.has(key)) found.set(key, { at: [], count });
      found.get(key).at.push(i);
      found.get(key).count = count;
    }
  }
  for (const [key, { at, count }] of [...found].sort(([a], [b]) => (a.slice(2) < b.slice(2) ? -1 : 1))) {
    const span = spans(at);
    // Members that come and go with their class say nothing new.
    if (span === everywhere || (span === classes[name] && !inserted.has(name))) continue;
    ((members[name] ??= {})[span] ??= []).push(count ? `${key}/${count}` : key);
  }
  for (const member of new Set(when.flatMap((i) => Object.keys(apis[i][name].members)))) {
    // How many arguments a call takes, where that changed.
    const counts = {};
    for (const i of when) {
      const m = apis[i][name].members[member];
      if (m?.kind !== 'method' || m.virtual) continue;
      (counts[counted(m)] ??= []).push(i);
    }
    if (Object.keys(counts).length > 1) (calls[name] ??= {})[member] = Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, spans(v)]));
  }
}
const lines = (o) => `{\n${Object.entries(o).map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`).join(',\n')}\n}`;
const joined = Object.fromEntries(Object.entries(members).map(([c, g]) => [c, Object.fromEntries(Object.entries(g).map(([k, v]) => [k, v.join(' ')]))]));
const file = new URL('../data/godot-names.json', import.meta.url);
fs.writeFileSync(file, `{"releases":${JSON.stringify(releases)},\n"classes":${lines(classes)},\n"members":${lines(joined)},\n"calls":${lines(calls)}}\n`);
const gone = (key) => key.split(',').some((p) => p.split('-')[1]);
const count = (test) => Object.values(members).flatMap((g) => Object.entries(g)).filter(([k]) => test(k)).reduce((n, [, v]) => n + v.length, 0);
console.log(`${names.length} classes. Gone at some point: ${Object.values(classes).filter(gone).length} classes, ${count(gone)} members. Added: ${Object.values(classes).filter((k) => !k.startsWith('0')).length} classes, ${count((k) => !k.startsWith('0'))} members. ${Object.values(calls).reduce((n, c) => n + Object.keys(c).length, 0)} methods take other arguments.`);
