import fs from 'node:fs';
import { compareVersions } from './version.js';

/**
 * The rules know what somebody wrote down. This table knows every class and member that is not the same in
 * all releases of Godot, so it also finds what no guide mentions: your names that Godot now uses itself.
 */
let table = null;

export const NAME_CHECKS = {
  'name-of-new-class': 'You have a class, variable, constant or autoload with the name of a new Godot class',
  'name-of-new-member': 'You declare something that a Godot class you build on now has itself',
  'removed-class': 'A class that is gone',
  'removed-member': 'A property, function, signal or constant that is gone',
  'other-arguments': 'A function that takes more or fewer arguments now',
};

export function godotNames() {
  if (table) return table;
  const data = JSON.parse(fs.readFileSync(new URL('../data/godot-names.json', import.meta.url), 'utf8'));
  const spans = (key) => key.split(',').map((part) => part.split('-').map((n, i) => (i && n === '' ? Infinity : Number(n))));
  const range = (text) => text.split('-').map((n, i) => (i && n === '' ? Infinity : Number(n)));
  const members = {};
  for (const [name, groups] of Object.entries(data.members)) {
    const own = (members[name] = new Map());
    for (const [key, list] of Object.entries(groups)) {
      for (const item of list.split(' ')) {
        const [, kind, member, args] = /^(\w):([^/]+)(?:\/(.+))?$/.exec(item);
        if (!own.has(member)) own.set(member, []);
        own.get(member).push({ kind, spans: spans(key), args: args ? range(args) : null });
      }
    }
  }
  const calls = Object.fromEntries(Object.entries(data.calls).map(([c, list]) => [c, new Map(Object.entries(list).map(([m, counts]) => [m, Object.entries(counts).map(([k, v]) => ({ args: range(k), spans: spans(v) }))]))]));
  const classes = new Map(Object.entries(data.classes).map(([k, v]) => [k, spans(v)]));
  return (table = { releases: data.releases, classes, members, calls });
}

const GLOBAL = ['@GDScript', '@GlobalScope'];

const inside = (spans, i) => spans.some(([a, b]) => i >= a && i < b);
const KIND = { p: 'property', m: 'function', v: 'function', s: 'signal', c: 'constant' };

/**
 * @param {{from: string, to: string, types: import('./types.js').Types, settings: object, scripts: object[], byFile: Map}} project
 * @returns {object[]} findings in the same shape as those of the rules
 */
export function checkGodotNames({ from, to, types, settings, scripts, byFile }) {
  const { releases, classes, members, calls } = godotNames();
  const at = (version) => releases.findLastIndex((r) => compareVersions(r, version) <= 0);
  const [f, t] = [at(from), at(to)];
  if (f < 0 || t <= f) return [];
  const findings = [];
  const page = (name) => `https://docs.godotengine.org/en/${releases[t]}/classes/class_${name.toLowerCase()}.html`;
  const ancestors = (type) => [...types.chain(type)].filter((c) => !c.own && c.found).map((c) => c.name);
  /** The entry for a member in one release, from the class itself or from what it builds on. */
  const find = (chain, name, i) => {
    for (const owner of chain) {
      const entry = members[owner]?.get(name)?.find((e) => inside(e.spans, i));
      if (entry) return { ...entry, owner };
    }
    return null;
  };
  const newClass = (name) => classes.has(name) && inside(classes.get(name), t) && !inside(classes.get(name), f);
  const since = (spans) => releases[spans.map(([a]) => a).findLast((a) => a > f && a <= t) ?? t];
  const until = (spans) => releases[spans.map(([, b]) => b).find((b) => b > f && b <= t) ?? t];
  const add = (rule, stage, file, place, more) => findings.push({ rule, stage, automatic: false, file, line: place.line, column: place.column ?? 1, text: place.text ?? '', confidence: 'sure', ...more });

  // The project can switch off the check that turns an overridden engine function into an error.
  const setting = (name) => settings.project?.values.get(`debug/gdscript/warnings/${name}`)?.value;
  const strict = setting('enable') !== 'false' && !/^[01]$/.test(setting('native_method_override') ?? '');
  const hides = setting('enable') !== 'false' && setting('shadowed_global_identifier') === '2';

  for (const script of scripts) {
    const lines = script.text.split('\n');
    const ignored = byFile.get(script.file)?.ignored;
    const report = (rule, stage, d, more) => !ignored?.(d.line, rule) && add(rule, stage, script.file, { ...d, text: lines[d.line - 1].trim().slice(0, 120) }, more);
    for (const cls of script.classes) {
      const chain = ancestors(cls.key);
      for (const d of cls.declared ?? []) {
        if (d.kind !== 'func' && newClass(d.name)) {
          report('name-of-new-class', 'breaks', d, { since: since(classes.get(d.name)), title: `${d.name} is a class of Godot now`, fix: 'Rename yours everywhere you use it. Scripts with a class, variable or constant of this name no longer load.', source: page(d.name) });
          continue;
        }
        // Hiding a built-in function is only a warning, unless the project made that warning an error.
        const builtIn = hides && ['var', 'const'].includes(d.kind) && !find(GLOBAL, d.name, f) && find(GLOBAL, d.name, t);
        if (builtIn?.kind === 'm' && !d.ignores.includes('shadowed_global_identifier') && !script.file.startsWith('addons/')) {
          report('name-of-new-member', 'breaks', d, { since: since(builtIn.spans), title: `${d.name}() is a function of Godot now`, fix: 'Rename yours. Your project treats a hidden built-in function as an error.', source: page(builtIn.owner) });
          continue;
        }
        if (d.kind === 'class_name' || d.kind === 'class') continue;
        const now = find(chain, d.name, t);
        if (!now || find(chain, d.name, f)) continue;
        const isFunction = now.kind === 'm' || now.kind === 'v';
        if (isFunction !== (d.kind === 'func')) continue;
        const more = { since: since(now.spans), title: `${now.owner} has a ${KIND[now.kind]} called ${d.name} now`, source: page(now.owner) };
        if (!isFunction) {
          report('name-of-new-member', 'breaks', d, { ...more, fix: 'Rename yours. A script that declares it again no longer loads.' });
          continue;
        }
        // The engine accepts a function that takes the place of its own only if it can be called the same way.
        const fits = !d.isStatic && (!now.args || (d.total >= now.args[1] && d.required <= now.args[0]));
        const allowed = !strict || d.ignores.includes('native_method_override') || script.file.startsWith('addons/');
        // One that fits a new callback was most likely written for it.
        if (!fits || (now.kind === 'm' && !allowed)) report('name-of-new-member', 'breaks', d, { ...more, fix: 'Rename yours. A script that replaces it no longer loads.' });
      }
    }
  }

  for (const [name, { line }] of settings.project?.values ?? []) {
    const autoload = /^autoload\/(\w+)$/.exec(name)?.[1];
    if (autoload && newClass(autoload)) add('name-of-new-class', 'breaks', settings.project.file, { line, text: settings.project.lines[line - 1].trim() }, { since: since(classes.get(autoload)), title: `${autoload} is a class of Godot now`, fix: 'Rename your autoload. Scripts that use the name now get the class instead.', source: page(autoload) });
  }

  for (const [file, { facts, ignored }] of byFile) {
    for (const fact of facts) {
      const push = (rule, more) => !ignored?.(fact.line, rule) && add(rule, 'breaks', file, fact, more);
      if ((fact.kind === 'type' || fact.kind === 'extends' || (fact.kind === 'object' && !fact.partial)) && classes.has(fact.name ?? fact.type)) {
        const name = fact.name ?? fact.type;
        const spans = classes.get(name);
        if (!types.isProject(name) && inside(spans, f) && !inside(spans, t)) push('removed-class', { since: until(spans), title: `The class ${name} is gone`, fix: 'Look for its replacement in the upgrade guide.', source: 'https://docs.godotengine.org/en/stable/tutorials/migrating/index.html' });
      }
      if (fact.kind !== 'member' || !fact.owner || !fact.sure) continue;
      const chain = ancestors(fact.owner);
      const before = find(chain, fact.name, f);
      if (before && !find(chain, fact.name, t) && chain.some((c) => !classes.has(c) || inside(classes.get(c), t))) {
        push('removed-member', { since: until(before.spans), title: `${before.owner}.${fact.name} is gone`, fix: 'Look for its replacement in the class reference.', source: page(before.owner) });
        continue;
      }
      if (!fact.args) continue;
      const owner = chain.find((c) => calls[c]?.has(fact.name));
      const counts = owner && calls[owner].get(fact.name);
      const takes = (i) => counts.find((c) => inside(c.spans, i));
      const [old, now] = owner ? [takes(f), takes(t)] : [];
      const n = fact.args.length;
      const accepts = (c) => c && n >= c.args[0] && n <= c.args[1];
      if (now && accepts(old) && !accepts(now)) push('other-arguments', { since: since(now.spans), title: `${owner}.${fact.name}() takes other arguments`, fix: `It is called with ${n} here. Now it takes ${now.args[0] === now.args[1] ? now.args[0] : `${now.args[0]} to ${now.args[1]}`}.`, source: page(owner) });
    }
  }
  return findings;
}
