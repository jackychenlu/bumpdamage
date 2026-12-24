// Turns the engine sources into plain tables: which public members exist, and which are marked obsolete.
import fs from 'node:fs';
import path from 'node:path';
import { lexCSharp } from '../src/lex-cs.js';
import { CACHE, release, walk } from './sources.mjs';

function cached(name, build) {
  const file = path.join(CACHE, `${name}.json`);
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(build()));
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/**
 * Godot: class -> { base, members: name -> { kind, type, params, default, deprecated, class } }.
 * Theme items are listed as `theme/<kind>/<name>`.
 */
export const godotApi = (version) =>
  cached(`godot-api-${version}`, () => {
    const classes = {};
    for (const file of walk(release('godot', version), '.xml')) {
      const xml = fs.readFileSync(file, 'utf8');
      const head = /<class name="([^"]+)"([^>]*)>/.exec(xml);
      if (!head) continue;
      const attr = (text, name) => new RegExp(`\\b${name}="([^"]*)"`).exec(text)?.[1] ?? null;
      const members = {};
      const add = (name, entry) => (members[name] = Object.fromEntries(Object.entries(entry).filter(([, v]) => v !== null && v !== undefined)));
      for (const m of xml.matchAll(/<(member|signal|constant|theme_item) name="([^"]+)"([^>]*)>/g)) {
        const kind = { member: 'property', theme_item: 'theme' }[m[1]] ?? m[1];
        const name = kind === 'theme' ? `theme/${attr(m[3], 'data_type')}/${m[2]}` : m[2];
        add(name, { kind, type: attr(m[3], 'type'), default: attr(m[3], 'default'), deprecated: attr(m[3], 'deprecated'), getter: attr(m[3], 'getter'), setter: attr(m[3], 'setter'), overrides: attr(m[3], 'overrides') });
      }
      for (const m of xml.matchAll(/<method name="([^"]+)"([^>]*)>([\s\S]*?)<\/method>/g)) {
        const params = [...m[3].matchAll(/<param index="\d+" name="([^"]+)" type="([^"]+)"([^>]*)>/g)].map((p) => [p[1], p[2], ...(/\bdefault="/.test(p[3]) ? ['optional'] : [])]);
        add(m[1], { kind: 'method', type: /<return type="([^"]+)"/.exec(m[3])?.[1], params, virtual: /virtual/.test(attr(m[2], 'qualifiers') ?? '') || undefined, vararg: /vararg/.test(attr(m[2], 'qualifiers') ?? '') || undefined, deprecated: attr(m[2], 'deprecated') });
      }
      classes[head[1]] = { base: attr(head[2], 'inherits'), members };
    }
    return classes;
  });

const MODIFIERS = new Set('public protected internal private static extern unsafe virtual override abstract sealed readonly const new partial async volatile event ref'.split(' '));

/**
 * Unity: `Type` or `Type.member` -> list of declarations.
 * Each has `kind`, `type`, `params`, `base`, `ns` and `obsolete`: undefined, 'warning' or 'error'.
 * `fixed` says that Unity's own script updater rewrites the call.
 */
export const unityApi = (version) =>
  cached(`unity-api-${version}`, () => {
    const api = {};
    const dir = release('unity', version);
    for (const file of walk(dir, '.cs')) {
      if (!/\/Tests?\//.test(file.slice(dir.length))) readDeclarations(fs.readFileSync(file, 'utf8'), api);
    }
    return api;
  });

export function readDeclarations(text, api = {}) {
  const t = lexCSharp(text).filter((x) => x.t !== 'dir');
  const is = (v, at = i) => t[at]?.t === 'p' && t[at].v === v;
  let i = 0;
  let fileNamespace = '';
  const add = (name, entry) => (api[name] ??= []).push(entry);
  const skip = (open, close) => {
    for (let depth = 0; i < t.length; i++) {
      if (is(open)) depth++;
      else if (is(close) && --depth === 0) return void i++;
    }
  };
  /** Reads `[...]` blocks and returns what an Obsolete attribute in them says. */
  const attributes = () => {
    const start = i;
    while (is('[')) skip('[', ']');
    const at = t.findIndex((x, k) => k >= start && k < i && x.t === 'id' && /^Obsolete(Attribute)?$/.test(x.v));
    if (at < 0) return {};
    const message = t.slice(at, i).filter((x) => x.t === 'str').map((x) => x.v).join(' ');
    let error = false;
    for (let k = at + 1, depth = 0; k < i; k++) {
      if (is('(', k)) depth++;
      else if (is(')', k) && --depth === 0) break;
      else if (t[k].v === 'true' && t[k].t === 'id') error = true;
      if (!depth) break;
    }
    return { obsolete: error ? 'error' : 'warning', fixed: /UnityUpgradable/.test(message) || undefined, message: message.slice(0, 240) };
  };
  function body(owner, isEnum, isInterface, ns) {
    while (i < t.length) {
      if (is('}')) return void i++;
      const note = attributes();
      if (!isEnum) {
        const at = i;
        declaration(owner, note, isInterface, ns);
        if (i === at) i++;
        continue;
      }
      if (t[i]?.t === 'id') add(`${owner}.${t[i].v}`, { kind: 'enum', ...note });
      for (let depth = 0; i < t.length && !(depth === 0 && (is(',') || is('}'))); i++) depth += is('(') ? 1 : is(')') ? -1 : 0;
      if (is(',')) i++;
    }
  }
  function declaration(owner, note, inInterface, ns) {
    const modifiers = new Set();
    while (t[i]?.t === 'id' && MODIFIERS.has(t[i].v)) modifiers.add(t[i++].v);
    const visible = modifiers.has('public') || modifiers.has('protected') || inInterface;
    const word = t[i]?.t === 'id' ? t[i].v : null;
    if (word === 'using') {
      while (i < t.length && !is(';')) i++;
      return void i++;
    }
    if (word === 'namespace') {
      let name = '';
      for (i++; t[i] && !is('{') && !is(';'); i++) name += t[i].v;
      if (is(';')) fileNamespace = name;
      i++;
      if (fileNamespace === name) return;
      while (i < t.length && !is('}')) {
        const at = i;
        declaration(null, attributes(), false, name);
        if (i === at) i++;
      }
      return void i++;
    }
    if (['class', 'struct', 'interface', 'enum', 'record'].includes(word)) {
      const name = (owner ? `${owner}.` : '') + t[++i].v;
      let base = null;
      for (i++; i < t.length && !is('{') && !is(';'); i++) if (base === null && is(':')) {
        let k = i + 1;
        while (t[k + 1]?.v === '.' && t[k + 2]?.t === 'id') k += 2;
        base = t[k]?.v;
      }
      if (visible) add(name, { kind: word, base, ns, ...note });
      if (is(';')) return void i++;
      i++;
      return body(name, word === 'enum', word === 'interface', ns);
    }
    const start = i;
    let name = null;
    for (; i < t.length && !['(', ';', '{', '=', '=>', ',', '}'].some((p) => is(p)); i++) {
      if (is('<')) i = closeAngle(t, i);
      else if (is('[') && t[i - 1]?.v === 'this') {
        name = 'this';
        break;
      } else if (is('[')) {
        skip('[', ']');
        i--;
      }
    }
    if (i >= t.length || is('}')) return;
    let type = '';
    if (name === null) {
      let k = i - 1;
      if (is('>', k)) {
        for (let depth = 0; k > start; k--) {
          if (is('>', k)) depth++;
          else if (is('<', k) && --depth === 0) break;
        }
        k--;
      }
      name = t[k]?.v;
      type = t.slice(start, k).map((x) => x.v).join('');
    }
    let kind = 'field';
    let params;
    if (is('(')) {
      const at = i + 1;
      skip('(', ')');
      kind = 'method';
      params = t.slice(at, i - 1).map((x) => x.v).join(' ');
    }
    while (i < t.length && !['{', '=>', '=', ';'].some((p) => is(p))) i++;
    if (kind === 'field' && (is('{') || is('=>'))) kind = 'property';
    if (is('{')) {
      skip('{', '}');
      if (is('=')) while (i < t.length && !is(';')) is('{') ? skip('{', '}') : i++;
      if (is(';')) i++;
    } else {
      for (let depth = 0; i < t.length && !(is(';') && depth <= 0); i++) depth += ['(', '[', '{'].some((p) => is(p)) ? 1 : [')', ']', '}'].some((p) => is(p)) ? -1 : 0;
      i++;
    }
    if (owner && name && visible) add(`${owner}.${name}`, { kind, type, params, static: modifiers.has('static') || undefined, ...note });
  }
  while (i < t.length) {
    const at = i;
    declaration(null, attributes(), false, fileNamespace);
    if (i === at) i++;
  }
  return api;
}

/** Index of the `>` that closes the `<` at `at`, or `at` itself when it is a comparison. */
function closeAngle(t, at) {
  for (let k = at, depth = 0; k < t.length; k++) {
    if (t[k].t !== 'p') continue;
    if (t[k].v === '<') depth++;
    else if (t[k].v === '>' && --depth === 0) return k;
    else if (/^[;{}()]$/.test(t[k].v)) return at;
  }
  return at;
}
