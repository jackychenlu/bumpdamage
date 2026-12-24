import { lexGDScript } from './lex-gd.js';

const KEYWORDS = new Set('if elif else for while match when break continue pass return in not and or is as await func class class_name extends signal static const enum var breakpoint assert void true false null PI TAU INF NAN'.split(' '));
const ASSIGN = /^(=|\+=|-=|\*=|\/=|%=|\*\*=|&=|\|=|\^=|<<=|>>=)$/;
const isP = (token, v) => token?.t === 'p' && token.v === v;

/** `Foo?` is the type of something that starts out as a Foo but was never declared as one. */
const plain = (type) => type?.replace(/\?$/, '') ?? null;
const unsure = (type) => (type && !type.endsWith('?') ? `${type}?` : type);

function closing(s, open) {
  for (let i = open, depth = 0; i < s.length; i++) {
    if (s[i].t !== 'p') continue;
    if ('([{'.includes(s[i].v)) depth++;
    else if (')]}'.includes(s[i].v) && --depth === 0) return i;
  }
  return s.length;
}

/** Splits a file into statements and collects what other files need to know about its classes. */
export function outlineGDScript(text, path) {
  const statements = [];
  let current = null;
  for (const token of lexGDScript(text)) {
    if (token.t === 'nl') statements.push((current = { indent: token.v, s: [] }));
    else if (isP(token, ';')) statements.push((current = { indent: current.indent, s: [] }));
    else current.s.push(token);
  }
  const main = { key: path, name: null, base: 'RefCounted', members: new Map(), aliases: new Map(), indent: -1 };
  const classes = [main];
  const stack = [main];
  let pending = [];
  /** Remembers what a class declares and where, to compare it with the names of the engine. */
  const declare = (cls, kind, token, more) => token?.t === 'id' && (cls.declared ??= []).push({ kind, name: token.v, line: token.line, column: token.col, ...more });
  for (const st of statements.filter((x) => x.s.length)) {
    let { s } = st;
    while (stack.length > 1 && st.indent <= stack.at(-1).indent) stack.pop();
    st.owner = stack.at(-1);
    let i = 0;
    const notes = pending;
    while (isP(s[i], '@')) {
      if (s[i + 1]?.v === 'warning_ignore') notes.push(...s.slice(i + 2, closing(s, i + 2)).filter((t) => t.t === 'str').map((t) => t.v));
      i += 2;
      if (isP(s[i], '(')) i = closing(s, i) + 1;
    }
    pending = i >= s.length ? notes : [];
    const isStatic = s[i]?.v === 'static';
    if (isStatic) i++;
    const owner = stack.at(-1);
    const word = s[i]?.t === 'id' ? s[i].v : null;
    const name = s[i + 1]?.v;
    if (owner.func && !['class'].includes(word)) continue;
    if (word === 'class_name') {
      main.name = name;
      declare(main, 'class_name', s[i + 1]);
      if (s[i + 2]?.v === 'extends') main.base = extendsOf(s, i + 3);
    } else if (word === 'extends') owner.base = extendsOf(s, i + 1);
    else if (word === 'class') {
      const inner = { key: `${path}::${name}`, name, inner: true, base: s[i + 2]?.v === 'extends' ? extendsOf(s, i + 3) : 'RefCounted', members: new Map(), aliases: main.aliases, indent: st.indent };
      main.aliases.set(name, inner.key);
      declare(owner, 'class', s[i + 1]);
      classes.push(inner);
      stack.push(inner);
    } else if (word === 'func') {
      const close = closing(s, i + 2);
      declare(owner, 'func', s[i + 1], { ...countParams(s, i + 2, close), isStatic, ignores: notes });
      owner.members.set(name, isP(s[close + 1], '->') ? readType(s, close + 2).type : null);
      stack.push({ func: true, indent: st.indent, cls: owner });
    } else if (word === 'var' || word === 'const') {
      const file = s.slice(i).some((t) => t.v === 'preload') ? s.find((t) => t.t === 'str')?.v : null;
      if (word === 'const' && file?.endsWith('.gd')) main.aliases.set(name, file);
      const type = isP(s[i + 2], ':') ? readType(s, i + 3).type : null;
      owner.members.set(name, type);
      declare(owner, word, s[i + 1], { ignores: notes });
      if (!type) (owner.initial ??= []).push({ name, st, at: s.findIndex((t, k) => k > i && t.t === 'p' && (t.v === '=' || t.v === ':=')), sure: s.some((t) => isP(t, ':=')) || word === 'const' });
    } else if (word === 'signal' || word === 'enum') {
      if (s[i + 1]?.t === 'id') owner.members.set(name, null);
      declare(owner, word, s[i + 1]);
      if (word === 'enum' && isP(s[i + 1], '{')) for (let k = i + 2; k < s.length; k++) if (isP(s[k - 1], '{') || isP(s[k - 1], ',')) declare(owner, 'value', s[k]);
      if (word === 'enum') for (const t of s.slice(i + 1)) if (t.t === 'id') owner.members.set(t.v, null);
    }
  }
  return { path, text, statements, classes, main };
}

/** How many arguments a function can take, and how many it needs. */
function countParams(s, open, close) {
  let total = 0;
  let optional = 0;
  for (let i = open + 1, depth = 0, empty = true, hasDefault = false; i <= close; i++) {
    if (i === close || (depth === 0 && isP(s[i], ','))) {
      if (!empty) total++;
      if (hasDefault) optional++;
      empty = true;
      hasDefault = false;
      continue;
    }
    empty = false;
    if (depth === 0 && (isP(s[i], '=') || isP(s[i], ':='))) hasDefault = true;
    if (s[i].t === 'p' && '([{'.includes(s[i].v)) depth++;
    else if (s[i].t === 'p' && ')]}'.includes(s[i].v)) depth--;
  }
  return { total, required: total - optional };
}

function extendsOf(s, i) {
  if (s[i]?.t === 'str') return s[i].v;
  return s[i]?.v ?? 'RefCounted';
}

function readType(s, i) {
  if (s[i]?.t !== 'id') return { type: null, next: i };
  let name = s[i].v;
  let next = i + 1;
  if (name === 'Array' && isP(s[next], '[')) return { type: s[next + 1]?.t === 'id' ? `${s[next + 1].v}[]` : null, next: closing(s, next) + 1 };
  while (isP(s[next], '.') && s[next + 1]?.t === 'id') {
    name = s[next + 1].v;
    next += 2;
  }
  return { type: name === 'void' ? null : name, next };
}

/**
 * Finds every use of a member, class or function name in one file.
 * @param outline from outlineGDScript
 * @param world `{ types, names, nodeType }`: known classes, global names, and types of nodes in scenes
 */
export function scanGDScript(outline, world) {
  const { types } = world;
  const lines = outline.text.split('\n');
  const facts = [];
  const emit = (token, fact) => facts.push({ ...fact, line: token.line, column: token.col, text: (lines[token.line - 1] ?? '').trim().slice(0, 120) });

  /** Turns a written type into a class key: aliases, inner classes and class_name all lead to the same place. */
  const key = (type) => {
    if (!type) return null;
    const list = type.endsWith('[]') ? '[]' : '';
    const name = list ? type.slice(0, -2) : type;
    const found = outline.main.aliases.get(name) ?? world.names.get(name) ?? name;
    return (types.project.has(found) || types.isEngine(found) ? found : name) + list;
  };
  const isClass = (name) => outline.main.aliases.has(name) || (!world.autoloads.has(name) && world.names.has(name)) || types.isEngine(name);

  /** Follows `a.b(c)[d].e` from token `i` and returns the type of the whole. */
  function chain(s, i, scope, report) {
    const first = s[i];
    let type = null;
    let next = i + 1;
    const args = () => (isP(s[next], '(') ? splitArgs(s, next, scope) : null);
    const skipCall = () => {
      if (isP(s[next], '(')) next = closing(s, next) + 1;
    };
    const member = (token, owner, implicit) => {
      const known = owner && types.member(plain(owner), token.v);
      const given = report || /^get_node/.test(token.v) ? args() : null;
      if (report) {
        const after = given ? closing(s, next) + 1 : next;
        const tail = s[after];
        const fact = { kind: 'member', name: token.v, owner: plain(owner), sure: Boolean(owner) && !owner.endsWith('?'), args: given, write: tail?.t === 'p' && ASSIGN.test(tail.v), after: s.slice(after, after + 2).map((t) => t.v).join(' '), implicit };
        if (!known?.project && !plain(owner)?.endsWith('[]')) emit(token, fact);
      }
      let result = known ? known.type : null;
      if (token.v === 'get_node' || token.v === 'get_node_or_null') result = given?.[0]?.kind === 'str' && implicit ? world.nodeType(scope.cls.key, given[0].value) : null;
      if (result && owner?.endsWith('?')) result = unsure(result);
      skipCall();
      return key2(result);
    };
    const key2 = (t) => (t ? (t.endsWith('?') ? unsure(key(plain(t))) : key(t)) : null);

    if (first.t === 'node') type = key2(world.nodeType(scope.cls.key, first.v));
    else if (isP(first, '(')) {
      const close = closing(s, i);
      next = close + 1;
      if (s[close - 2]?.v === 'as') type = key(s[close - 1].v);
      else if (s[i + 1] && startsValue(s, i + 1)) {
        const inner = chain(s, i + 1, scope, false);
        if (inner.next === close) type = inner.type;
      }
    } else if (first.t === 'id') {
      const name = first.v;
      if (name === 'self') type = scope.cls.key;
      else if (name === 'super') type = scope.cls.base ? key(scope.cls.base) : null;
      else if (name === 'preload' || name === 'load') {
        const file = s[next + 1]?.t === 'str' ? s[next + 1].v : '';
        type = file.endsWith('.gd') ? file : null;
        skipCall();
      } else if (scope.locals.has(name)) {
        type = key2(scope.locals.get(name));
        skipCall();
      } else {
        const own = types.member(scope.cls.key, name);
        if (own?.project) {
          type = key2(own.type);
          skipCall();
        } else if (world.autoloads.has(name)) type = world.names.get(name);
        else if (isClass(name) && !isP(s[next], '(')) {
          type = key(name);
          if (report) emit(first, { kind: 'type', name });
        } else type = member(first, scope.cls.key, true);
      }
    }
    while (next < s.length) {
      if (isP(s[next], '.') && s[next + 1]?.t === 'id') {
        const token = s[next + 1];
        next += 2;
        if (token.v === 'new' && isP(s[next], '(')) skipCall();
        else type = member(token, type, false);
      } else if (isP(s[next], '[')) {
        next = closing(s, next) + 1;
        type = type?.replace(/\?$/, '').endsWith('[]') ? plain(type).slice(0, -2) : null;
      } else if (s[next].v === 'as' && s[next].t === 'id') {
        const cast = readType(s, next + 1);
        type = key(cast.type);
        next = cast.next;
      } else break;
    }
    return { type, next };
  }

  function splitArgs(s, open, scope) {
    const end = closing(s, open);
    const out = [];
    for (let i = open + 1, start = i, depth = 0; i <= end && end < s.length; i++) {
      if (i < end && s[i].t === 'p' && '([{'.includes(s[i].v)) depth++;
      if (i < end && s[i].t === 'p' && ')]}'.includes(s[i].v)) depth--;
      if (i === end || (depth === 0 && isP(s[i], ','))) {
        const part = s.slice(start, i);
        start = i + 1;
        if (!part.length) continue;
        const only = part.length === 1 ? part[0] : null;
        const kind = !only ? 'expr' : only.t === 'id' ? (/^(true|false)$/.test(only.v) ? 'bool' : 'name') : only.t;
        out.push({ kind, value: part.map((t) => t.v).join(''), type: startsValue(part, 0) ? plain(chain(part, 0, scope, false).type) : null });
      }
    }
    return out;
  }

  const startsValue = (s, i) => {
    const t = s[i];
    const before = s[i - 1];
    if (isP(before, '.')) return false;
    if (t.t === 'node') return true;
    if (t.t === 'id') return !KEYWORDS.has(t.v) || t.v === 'super';
    return isP(t, '(') && !(before && ((before.t === 'id' && !KEYWORDS.has(before.v)) || (before.t === 'p' && /^[)\]]$/.test(before.v))));
  };

  // Members without a written type take the type of their first value.
  for (const cls of outline.classes) {
    for (const { name, st, at, sure } of cls.initial ?? []) {
      if (at < 0 || !st.s[at + 1] || !startsValue(st.s, at + 1)) continue;
      const { type } = chain(st.s, at + 1, { cls, locals: new Map() }, false);
      if (type && types.project.get(cls.key)?.members.get(name) === null) types.project.get(cls.key).members.set(name, sure ? type : unsure(type));
    }
  }

  let func = null;
  for (const st of outline.statements) {
    const { s } = st;
    if (!s.length) continue;
    const cls = st.owner.func ? st.owner.cls : st.owner;
    if (!st.owner.func) func = null;
    const scope = { cls, locals: func?.locals ?? new Map() };
    let from = 0;
    while (isP(s[from], '@')) {
      from += 2;
      if (isP(s[from], '(')) from = closing(s, from) + 1;
    }
    if (s[from]?.v === 'static') from++;
    const word = s[from]?.t === 'id' ? s[from].v : null;
    if (['signal', 'enum', 'class_name', 'extends', 'class'].includes(word)) {
      const at = s.findIndex((t) => t.v === 'extends');
      if (at >= 0 && s[at + 1]?.t === 'id') emit(s[at + 1], { kind: 'type', name: s[at + 1].v });
      continue;
    }
    const skip = new Set();
    const declare = (at, base = null) => {
      // name [: Type] [= value]
      skip.add(at);
      let type = base;
      if (isP(s[at + 1], ':')) type = readType(s, at + 2).type ?? type;
      else {
        const sign = s[at + 1];
        if ((isP(sign, '=') || isP(sign, ':=')) && s[at + 2] && startsValue(s, at + 2)) {
          const value = chain(s, at + 2, scope, false).type;
          type = isP(sign, ':=') ? value : unsure(value);
        }
      }
      scope.locals.set(s[at].v, type);
    };
    if (word === 'func') {
      func = { locals: new Map() };
      scope.locals = func.locals;
      const open = s.findIndex((t) => isP(t, '('));
      if (open < 0) continue;
      if (s[from + 1]?.t === 'id') {
        skip.add(from + 1);
        emit(s[from + 1], { kind: 'define', name: s[from + 1].v, owner: cls.key, returns: isP(s[closing(s, open) + 1], '->') });
      }
      const known = types.callback(cls.key, s[from + 1]?.v);
      let index = 0;
      for (let i = open + 1, end = closing(s, open), depth = 0, expect = true; i < end; i++) {
        if (expect && s[i].t === 'id') {
          declare(i, known?.[index++] || null);
          expect = false;
        }
        if (s[i].t === 'p' && '([{'.includes(s[i].v)) depth++;
        if (s[i].t === 'p' && ')]}'.includes(s[i].v)) depth--;
        if (depth === 0 && isP(s[i], ',')) expect = true;
      }
    } else if (word === 'var' || word === 'const') {
      if (st.owner.func) declare(from + 1);
      else skip.add(from + 1);
    } else if (word === 'for') {
      const at = s.findIndex((t) => t.v === 'in' && t.t === 'id');
      let type = isP(s[from + 2], ':') ? readType(s, from + 3).type : null;
      if (!type && at > 0 && s[at + 1] && startsValue(s, at + 1)) {
        const list = plain(chain(s, at + 1, scope, false).type);
        type = list?.endsWith('[]') ? list.slice(0, -2) : null;
      }
      skip.add(from + 1);
      scope.locals.set(s[from + 1]?.v, type);
    }
    for (let i = from; i < s.length; i++) {
      if (skip.has(i) || !startsValue(s, i)) continue;
      // { key = value } and func(name): ... inside an expression name things, they do not use them.
      if (s[i].t === 'id' && isP(s[i + 1], '=') && (isP(s[i - 1], '{') || (isP(s[i - 1], ',') && i > 1 && insideBraces(s, i)))) continue;
      if (s[i - 1]?.v === 'func') {
        for (let k = i; k < closing(s, i); k++) if (s[k].t === 'id' && (isP(s[k - 1], '(') || isP(s[k - 1], ','))) scope.locals.set(s[k].v, isP(s[k + 1], ':') ? readType(s, k + 2).type : null);
        continue;
      }
      chain(s, i, scope, true);
    }
  }
  return facts;
}

function insideBraces(s, at) {
  for (let i = at, depth = 0; i >= 0; i--) {
    if (s[i].t !== 'p') continue;
    if (')]}'.includes(s[i].v)) depth++;
    else if ('([{'.includes(s[i].v)) {
      if (depth === 0) return s[i].v === '{';
      depth--;
    }
  }
  return false;
}
