import { lexCSharp } from './lex-cs.js';
import { compareVersions, parseVersion } from './version.js';

const BUILTIN = new Set('void bool byte sbyte short ushort int uint long ulong float double decimal char string object dynamic nint nuint'.split(' '));
const KEYWORDS = new Set('abstract as async await base break case catch checked class const continue default delegate do else enum event explicit extern false finally fixed for foreach goto if implicit in interface internal is lock namespace new null operator out override params private protected public readonly ref return sealed sizeof stackalloc static struct switch this throw true try typeof unchecked unsafe using virtual volatile while yield when where'.split(' '));
const MODIFIERS = new Set('public protected internal private static extern unsafe virtual override abstract sealed readonly const new partial async volatile event required file'.split(' '));
const ASSIGN = /^(=|\+=|-=|\*=|\/=|%=|&=|\|=|\^=|<<=|>>=|\?\?=)$/;
const LISTS = /^(List|IList|IEnumerable|ICollection|IReadOnlyList|IReadOnlyCollection|HashSet|Queue|Stack|LinkedList|NativeArray|Span|ReadOnlySpan)$/;
const isP = (token, v) => token?.t === 'p' && token.v === v;
const isId = (token, v) => token?.t === 'id' && (v === undefined || token.v === v);

/**
 * Drops the code that Unity would not compile on `target`, going by `#if UNITY_2023_1_OR_NEWER` and the like.
 * Conditions on anything else are unknown, and code under them stays in.
 */
export function activeTokens(tokens, target) {
  const out = [];
  const stack = [];
  const directives = [];
  for (const token of tokens) {
    if (token.t !== 'dir') {
      if (stack.every((s) => s.now !== false)) out.push(token);
      continue;
    }
    const [, word, condition = ''] = /^#\s*(\w+)\s*(.*)$/.exec(token.v) ?? [];
    const outer = stack.every((s) => s.now !== false);
    if (word === 'if') {
      const value = evaluate(condition, target);
      stack.push({ now: value, taken: value });
      if (outer) directives.push({ token, condition });
    } else if (word === 'elif' && stack.length) {
      const top = stack.at(-1);
      const value = evaluate(condition, target);
      top.now = top.taken === true ? false : value;
      top.taken = top.taken === true || value === true ? true : top.taken === false && value === false ? false : null;
      directives.push({ token, condition });
    } else if (word === 'else' && stack.length) {
      const top = stack.at(-1);
      top.now = top.taken === true ? false : top.taken === false ? true : null;
    } else if (word === 'endif') stack.pop();
  }
  return { tokens: out, directives };
}

/** true, false, or null when it depends on something other than the Unity version */
export function evaluate(condition, target) {
  const parts = condition.match(/\w+|&&|\|\||!|\(|\)|==|!=/g) ?? [];
  let i = 0;
  const symbol = (name) => {
    if (name === 'true' || name === 'false') return name === 'true';
    const newer = /^UNITY_(\d+)_(\d+)(?:_\d+)?_OR_NEWER$/.exec(name);
    if (newer) return compareVersions(target, `${newer[1]}.${newer[2]}`) >= 0;
    const exact = /^UNITY_(\d+)(?:_(\d+))?(?:_\d+)?$/.exec(name);
    if (exact && name !== 'UNITY_64') {
      const [major, minor] = parseVersion(target);
      return Number(exact[1]) === major && (exact[2] === undefined || Number(exact[2]) === minor);
    }
    return null;
  };
  const unary = () => {
    if (parts[i] === '!') {
      i++;
      const v = unary();
      return v === null ? null : !v;
    }
    if (parts[i] === '(') {
      i++;
      const v = or();
      i++;
      return v;
    }
    return symbol(parts[i++] ?? '');
  };
  const and = () => {
    let v = unary();
    while (parts[i] === '&&') {
      i++;
      const w = unary();
      v = v === false || w === false ? false : v === null || w === null ? null : true;
    }
    return v;
  };
  const or = () => {
    let v = and();
    while (parts[i] === '||') {
      i++;
      const w = and();
      v = v === true || w === true ? true : v === null || w === null ? null : false;
    }
    return v;
  };
  return or();
}

const OPEN = '([{';
const CLOSE = ')]}';
function closing(s, open) {
  for (let i = open, depth = 0; i < s.length; i++) {
    if (s[i].t !== 'p') continue;
    if (OPEN.includes(s[i].v)) depth++;
    else if (CLOSE.includes(s[i].v) && --depth === 0) return i;
  }
  return s.length;
}

/** End of a generic argument list, or -1 when `<` is a comparison. */
function closeAngle(s, at) {
  for (let i = at, depth = 0; i < s.length; i++) {
    const { t, v } = s[i];
    if (t === 'p') {
      if (v === '<') depth++;
      else if (v === '>') {
        if (--depth === 0) return i;
      } else if (!/^[,.?[\]()]$/.test(v) && v !== '::') return -1;
    } else if (t !== 'id') return -1;
  }
  return -1;
}

/** Reads a type at `i`. Lists of any kind come back as `T[]`. */
function readType(s, i) {
  if (!isId(s[i]) || (KEYWORDS.has(s[i].v) && !BUILTIN.has(s[i].v))) return null;
  let name = s[i].v;
  let next = i + 1;
  let parameter = null;
  for (;;) {
    if (isP(s[next], '<')) {
      const end = closeAngle(s, next);
      if (end < 0) return null;
      parameter = readType(s, next + 1);
      next = end + 1;
    } else if ((isP(s[next], '.') || isP(s[next], '::')) && isId(s[next + 1])) {
      name = s[next + 1].v;
      parameter = null;
      next += 2;
    } else break;
  }
  let type = parameter && LISTS.test(name) ? `${parameter.type}[]` : name;
  if (isP(s[next], '?')) next++;
  while (isP(s[next], '[') && (isP(s[next + 1], ']') || isP(s[next + 1], ','))) {
    type += '[]';
    next = closing(s, next) + 1;
  }
  return { type, next };
}

/** Types declared inside another type. `enum Transform` in a RuleTile takes the name in that file and nowhere else. */
function nestedTypes(s) {
  const names = new Set();
  const braces = [];
  let opens = false;
  s.forEach((token, i) => {
    if (/^(class|struct|interface|enum)$/.test(token.v) && token.t === 'id' && isId(s[i + 1]) && !isP(s[i - 1], ':') && !isP(s[i - 1], ',')) {
      // class UxmlFactory : UxmlFactory<Dial> means the original by the second name.
      if (braces.includes(true) && !(isP(s[i + 2], ':') && isId(s[i + 3], s[i + 1].v))) names.add(s[i + 1].v);
      opens = true;
    } else if (isP(token, ';')) opens = false;
    else if (isP(token, '{')) {
      braces.push(opens);
      opens = false;
    } else if (isP(token, '}')) braces.pop();
  });
  return names;
}

/**
 * `Image` is a UI Toolkit class only where its namespace is in reach. Elsewhere it is somebody else's class,
 * for example the one of uGUI, so it gets another name and matches nothing.
 */
function hideForeignNames(s, namespacesOf) {
  const reachable = new Set(['']);
  s.forEach((token, i) => {
    if (!isId(token, 'using') && !isId(token, 'namespace')) return;
    let name = '';
    for (let k = isId(s[i + 1], 'static') ? i + 2 : i + 1; isId(s[k]) || isP(s[k], '.'); k++) name += s[k].v;
    reachable.add(name);
    // Code inside `namespace A.B` also sees A.
    if (token.v === 'namespace') while (name.includes('.')) reachable.add((name = name.slice(0, name.lastIndexOf('.'))));
  });
  // using Item = UnityEditor.IMGUI.Controls.TreeViewItem<int>;
  const aliases = new Map();
  s.forEach((token, i) => {
    if (!isId(token, 'using') || !isId(s[i + 1]) || !isP(s[i + 2], '=')) return;
    let k = i + 3;
    while (isP(s[k + 1], '.') || isP(s[k + 1], '::')) k += 2;
    if (isId(s[k]) && !aliases.has(s[i + 1].v)) aliases.set(s[i + 1].v, { target: isP(s[k + 1], '<') ? `~${s[k].v}` : s[k].v, from: k });
  });
  const nested = nestedTypes(s);
  s.forEach((token, i) => {
    if (token.t !== 'id') return;
    if (nested.has(token.v) && !isP(s[i - 1], '.') && namespacesOf(token.v)) return void (token.v = `~${token.v}`);
    const alias = !isP(s[i - 1], '.') && !isId(s[i - 1], 'using') && aliases.get(token.v);
    if (alias && i > alias.from) return void (token.v = alias.target);
    const homes = namespacesOf(token.v);
    if (!homes) return;
    let qualifier = '';
    for (let k = i - 1; isP(s[k], '.') && isId(s[k - 1]); k -= 2) qualifier = s[k - 1].v + (qualifier && `.${qualifier}`);
    const hidden = /^(UnityEngine|UnityEditor|Unity|TMPro)\b/.test(qualifier) ? !homes.includes(qualifier) : !qualifier && !homes.some((n) => reachable.has(n));
    if (hidden) token.v = `~${token.v}`;
  });
}

/** Collects the classes of one file with the types of their members. */
export function outlineCSharp(text, target, namespacesOf = () => null) {
  const { tokens: s, directives } = activeTokens(lexCSharp(text), target);
  hideForeignNames(s, namespacesOf);
  const classes = [];
  const bodies = [];
  const usings = [];

  function members(cls, i, end) {
    while (i < end) {
      const start = i;
      const attributes = [];
      while (isP(s[i], '[')) {
        const close = closing(s, i);
        // [field: SerializeField] speaks about something else than the declaration below it.
        if (!isP(s[i + 2], ':')) for (let k = i + 1, depth = 0; k < close; k++) {
          if (depth === 0 && isId(s[k]) && (k === i + 1 || isP(s[k - 1], ','))) attributes.push(s[k]);
          if (s[k].t === 'p') depth += OPEN.includes(s[k].v) ? 1 : CLOSE.includes(s[k].v) ? -1 : 0;
        }
        i = close + 1;
      }
      const modifiers = new Set();
      while (isId(s[i]) && MODIFIERS.has(s[i].v)) modifiers.add(s[i++].v);
      const word = isId(s[i]) ? s[i].v : null;
      if (word === 'namespace') {
        while (i < end && !isP(s[i], '{') && !isP(s[i], ';')) i++;
        i++;
        continue;
      }
      if (word === 'using' && !isP(s[i + 1], '(')) {
        const at = i;
        while (i < end && !isP(s[i], ';')) i++;
        usings.push({ token: s[at], name: s.slice(at + 1, i).filter((t) => t.v !== 'static').map((t) => t.v).join('') });
        i++;
        continue;
      }
      if (['class', 'struct', 'interface', 'record', 'enum'].includes(word) && isId(s[i + 1])) {
        if (isId(s[i + 1], 'struct') || isId(s[i + 1], 'class')) i++;
        const name = s[i + 1].v;
        let k = i + 2;
        const bases = [];
        let after = false;
        for (; k < end && !isP(s[k], '{') && !isP(s[k], ';'); k++) {
          if (isId(s[k], 'where')) after = false;
          else if (isP(s[k], ':') && !bases.length) {
            after = true;
            const type = readType(s, k + 1);
            if (type) bases.push({ name: type.type, generic: isP(s[type.next - 1], '>') });
          } else if (after && isP(s[k], ',')) {
            const type = readType(s, k + 1);
            if (type) bases.push({ name: type.type, generic: isP(s[type.next - 1], '>') });
          }
        }
        if (isP(s[k], ';')) {
          i = k + 1;
          continue;
        }
        const close = closing(s, k);
        const inner = { name, token: s[i + 1], base: word === 'enum' ? null : (bases[0]?.name ?? null), bases, members: new Map(), attributes };
        classes.push(inner);
        if (word !== 'enum') members(inner, k + 1, close);
        i = close + 1;
        continue;
      }
      if (cls && isId(s[i], cls.name) && isP(s[i + 1], '(')) i = method(cls, i, i + 1, end, null, attributes, modifiers);
      else {
        const type = readType(s, i);
        const at = type?.next;
        if (cls && type && isId(s[at])) {
          let name = at;
          // void IInterface.Method()
          while (isP(s[name + 1], '.') && isId(s[name + 2])) name += 2;
          let open = name + 1;
          if (isP(s[open], '<')) open = closeAngle(s, open) + 1;
          if (isP(s[open], '(')) i = method(cls, name, open, end, type.type, attributes, modifiers);
          else {
            const property = isP(s[open], '{') || isP(s[open], '=>');
            cls.members.set(s[name].v, modifiers.has('const') ? null : type.type);
            for (const a of attributes) bodies.push({ attribute: a, target: property ? 'property' : 'field' });
            // int a = 1, b = 2;
            let k = open;
            for (; k < end && !isP(s[k], ';') && !isP(s[k], '{'); k++) {
              if (isP(s[k], ',') && isId(s[k + 1]) && /^[=,;]$/.test(s[k + 2]?.v)) cls.members.set(s[k + 1].v, type.type);
              else if (s[k].t === 'p' && OPEN.includes(s[k].v)) k = closing(s, k);
              else if (isP(s[k], '=>') || isP(s[k], '=')) {
                while (k < end && !isP(s[k], ';') && !(isP(s[k], ',') && isId(s[k + 1]) && /^[=,;]$/.test(s[k + 2]?.v))) k = s[k].t === 'p' && OPEN.includes(s[k].v) ? closing(s, k) + 1 : k + 1;
                k--;
              }
            }
            if (isP(s[k], '{')) {
              k = closing(s, k);
              if (isP(s[k + 1], '=')) while (k < end && !isP(s[k], ';')) k++;
            }
            bodies.push({ cls, from: start, to: Math.min(k + 1, end), locals: [], name: s[name].v });
            i = k + 1;
          }
        } else {
          // Operators, indexers, events and destructors: skip to the end of the declaration.
          while (i < end && !isP(s[i], ';') && !isP(s[i], '{') && !isP(s[i], '}')) i = isP(s[i], '(') || isP(s[i], '[') ? closing(s, i) + 1 : i + 1;
          const close = isP(s[i], '{') ? closing(s, i) : i;
          if (cls) bodies.push({ cls, from: start, to: close, locals: [] });
          else if (isP(s[i], '{') && !cls) {
            i++;
            continue;
          }
          i = close + 1;
        }
      }
      if (i <= start) i = start + 1;
    }
  }

  function method(cls, name, open, end, returns, attributes, modifiers) {
    const close = closing(s, open);
    if (returns !== null) cls.members.set(s[name].v, returns);
    for (const a of attributes) bodies.push({ attribute: a, target: 'method' });
    const locals = [];
    for (let i = open + 1; i < close; i++) {
      if (i !== open + 1 && !isP(s[i - 1], ',')) continue;
      let at = i;
      while (isP(s[at], '[')) at = closing(s, at) + 1;
      while (isId(s[at]) && /^(this|ref|out|in|params|scoped)$/.test(s[at].v)) at++;
      const type = readType(s, at);
      if (type && isId(s[type.next])) locals.push([s[type.next].v, type.type]);
    }
    let k = close + 1;
    while (k < end && !isP(s[k], '{') && !isP(s[k], ';') && !isP(s[k], '=>')) k++;
    if (isP(s[k], '{')) k = closing(s, k);
    else if (isP(s[k], '=>')) while (k < end && !isP(s[k], ';')) k = s[k].t === 'p' && OPEN.includes(s[k].v) ? closing(s, k) + 1 : k + 1;
    bodies.push({ cls, from: open, to: Math.min(k + 1, end), locals, define: { token: s[name], modifiers } });
    return k + 1;
  }
  members(null, 0, s.length);
  return { text, s, classes, bodies, usings, directives };
}

/** Finds every use of a member, class, attribute, namespace or compile symbol in one file. */
export function scanCSharp(outline, types) {
  const { s, text } = outline;
  const lines = text.split('\n');
  const facts = [];
  const emit = (token, fact) => facts.push({ ...fact, line: token.line, column: token.col, text: (lines[token.line - 1] ?? '').trim().slice(0, 120) });

  for (const { token, name } of outline.usings) emit(token, { kind: 'using', name });
  for (const { token, condition } of outline.directives) for (const name of new Set(condition.match(/[A-Za-z_]\w*/g) ?? [])) emit(token, { kind: 'symbol', name });
  for (const cls of outline.classes) {
    for (const { name, generic } of cls.bases) emit(cls.token, { kind: 'extends', name, generic });
    for (const a of cls.attributes) emit(a, { kind: 'attribute', name: a.v.replace(/Attribute$/, ''), target: 'type' });
  }
  const known = (name) => types.isProject(name) || types.isEngine(name);

  for (const body of outline.bodies) {
    if (body.attribute) {
      emit(body.attribute, { kind: 'attribute', name: body.attribute.v.replace(/Attribute$/, ''), target: body.target });
      continue;
    }
    const { cls, from, to } = body;
    if (body.define) emit(body.define.token, { kind: 'define', name: body.define.token.v, owner: cls.name, override: body.define.modifiers.has('override') });
    const locals = new Map(body.locals);
    const names = new Set();
    for (let i = from; i < to; i++) {
      const token = s[i];
      const before = s[i - 1];
      if (token.t !== 'id' && !isP(token, '(')) continue;
      if (isP(before, '.') || isP(before, '?.') || isP(before, '::')) continue;
      // x => ... and (a, b) => ... name something new.
      if (isId(token) && isP(s[i + 1], '=>') && i > from && !KEYWORDS.has(token.v)) {
        locals.set(token.v, null);
        continue;
      }
      if (isP(token, '(')) {
        const close = closing(s, i);
        if (isP(s[close + 1], '=>') && body.define && i !== from) for (let k = i + 1; k < close; k++) if (isId(s[k]) && (isP(s[k + 1], ',') || k + 1 === close)) locals.set(s[k].v, isId(s[k - 1]) ? s[k - 1].v : null);
        if (!isCall(before) && (isP(s[close + 1], '.') || isP(s[close + 1], '?.'))) chain(i, true);
        continue;
      }
      if (KEYWORDS.has(token.v) && token.v !== 'this' && token.v !== 'base') continue;
      if (BUILTIN.has(token.v) && !readType(s, i)) continue;
      const declared = i === from && body.name ? null : declaration(i);
      if (declared) {
        locals.set(s[declared.at].v, declared.type);
        names.add(declared.at);
      }
      if (names.has(i) || BUILTIN.has(token.v)) continue;
      // new Foo { Name = value } and Call(name: value)
      if (isP(s[i + 1], ':') && !isP(s[i + 2], ':') && (isP(before, '(') || isP(before, ','))) continue;
      if (isP(s[i + 1], '=') && (isP(before, '{') || isP(before, ',')) && initializer(i)) {
        const type = initializer(i).type;
        if (type) report(token, type, i + 1, null, true);
        continue;
      }
      chain(i, true);
    }

    /** `Type name` followed by something that can only come after a declaration. */
    function declaration(i) {
      const before = s[i - 1];
      if (before?.t === 'id' && !/^(out|ref|in|is|const|using|await|case|params|readonly|and|or|not|this|scoped)$/.test(before.v) && !MODIFIERS.has(before.v)) return null;
      if (before?.t === 'p' && !/^[({[;},\])]$/.test(before.v)) return null;
      const type = readType(s, i);
      if (!type || !isId(s[type.next]) || KEYWORDS.has(s[type.next].v)) return null;
      const follow = s[type.next + 1];
      if (!(follow?.t === 'p' && /^([=;,):{]|=>|&&|\|\||\(|\?)$/.test(follow.v)) && !isId(follow, 'in') && !isId(follow, 'when')) return null;
      if (type.type !== 'var') return { at: type.next, type: type.type };
      const value = type.next + 2;
      if (isId(follow, 'in')) {
        const list = chain(value, false).type;
        return { at: type.next, type: list?.endsWith('[]') ? list.slice(0, -2) : null };
      }
      return { at: type.next, type: isP(follow, '=') ? valueType(value) : null };
    }

    function valueType(i) {
      if (isId(s[i], 'await')) return null;
      const { type, next } = chain(i, false);
      return isP(s[next], ';') || isP(s[next], ',') || isP(s[next], ')') ? type : isP(s[next], '??') ? type : null;
    }

    /** Type that `{ Name = value }` at `i` belongs to, or null when the braces are a block. */
    function initializer(i) {
      let k = i - 1;
      for (let depth = 0; k > from; k--) {
        if (s[k].t !== 'p') continue;
        if (CLOSE.includes(s[k].v)) depth++;
        else if (OPEN.includes(s[k].v) && depth-- === 0) break;
      }
      if (!isP(s[k], '{')) return null;
      let e = k - 1;
      if (isP(s[e], ')')) for (let depth = 0; e > from; e--) {
        if (isP(s[e], ')')) depth++;
        else if (isP(s[e], '(') && --depth === 0) {
          e--;
          break;
        }
      }
      if (isId(s[e], 'new')) return { type: null };
      let b = e;
      while (b > from && (isP(s[b - 1], '.') || isId(s[b - 1]) || isP(s[b], '.')) && !isId(s[b - 1], 'new')) b--;
      return isId(s[b - 1], 'new') ? { type: s[e].v } : null;
    }

    function report(token, owner, next, args, isStaticOrSure) {
      const own = owner && types.member(owner, token.v);
      if (own?.project || owner?.endsWith('[]')) return;
      const after = isP(s[next], '(') ? closing(s, next) + 1 : next;
      const tail = s[after];
      emit(token, { kind: 'member', name: token.v, owner: owner && known(owner) ? owner : null, sure: isStaticOrSure, args, write: tail?.t === 'p' && ASSIGN.test(tail.v), after: s.slice(after, after + 2).map((t) => t.v).join(' ') });
    }

    /** Follows `a.b<T>(c)[d].e` and returns the type of the whole. */
    function chain(i, tell) {
      const first = s[i];
      let next = i + 1;
      let type = null;
      const step = (token, owner) => {
        let generic = null;
        if (isP(s[next], '<')) {
          const end = closeAngle(s, next);
          if (end > 0 && isP(s[end + 1], '(')) {
            generic = readType(s, next + 1)?.type;
            next = end + 1;
          }
        }
        const args = isP(s[next], '(') && tell ? splitArgs(next) : isP(s[next], '(') ? [] : null;
        if (tell) report(token, owner, next, args, true);
        const member = owner ? types.member(owner, token.v) : null;
        let result = member?.type ?? null;
        if (generic) result = /s(InChildren|InParent|ByType|OfType)?$/.test(token.v) && !/Children$|Parent$/.test(token.v.replace(/^(Try)?GetComponents/, '')) ? `${generic}[]` : /^(GetComponent|AddComponent|Find|Instantiate|CreateInstance|Load|Q$|GetOrAdd|Get)/.test(token.v) ? generic : result;
        if (/^GetComponents/.test(token.v) && generic) result = `${generic}[]`;
        if (token.v === 'Instantiate' && args?.length === undefined) result = null;
        if (args) {
          if (token.v === 'Instantiate' && !generic) result = isId(s[next + 1]) ? chain(next + 1, false).type : null;
          next = closing(s, next) + 1;
        }
        return result;
      };
      if (isP(first, '(')) {
        const close = closing(s, i);
        next = close + 1;
        const cast = readType(s, i + 1);
        if (cast && cast.next === close && known(cast.type) && (isId(s[next]) || isP(s[next], '('))) {
          // (T)value: the cast covers the whole chain behind it.
          const inner = chain(next, false);
          return { type: cast.type, next: inner.next };
        }
        if (isId(s[close - 2], 'as')) type = s[close - 1].v;
        else if (isId(s[i + 1]) || isP(s[i + 1], '(')) {
          const inner = chain(i + 1, false);
          if (inner.next === close) type = inner.type;
        }
      } else if (isId(first, 'new')) {
        const made = readType(s, i + 1);
        if (!made) return { type: null, next };
        type = made.type;
        next = made.next;
        if (isP(s[next], '[')) {
          type += '[]';
          next = closing(s, next) + 1;
        }
        if (isP(s[next], '(')) next = closing(s, next) + 1;
        if (isP(s[next], '{')) next = closing(s, next) + 1;
      } else if (isId(first, 'this')) type = cls.name;
      else if (isId(first, 'base')) type = cls.base;
      else if (isId(first)) {
        const name = first.v;
        const own = types.member(cls.name, name);
        if (locals.has(name)) type = locals.get(name);
        else if (own?.project) {
          type = own.type;
          if (isP(s[next], '<') && closeAngle(s, next) > 0) next = closeAngle(s, next) + 1;
          if (isP(s[next], '(')) next = closing(s, next) + 1;
        } else {
          // UnityEngine.AI.NavMesh.SamplePosition: walk over the namespace to the class.
          let token = first;
          if (/^(UnityEngine|UnityEditor|Unity|TMPro)$/.test(name)) {
            while (isP(s[next], '.') && isId(s[next + 1]) && !known(token.v)) {
              token = s[next + 1];
              next += 2;
            }
          }
          if (known(token.v) && !isP(s[next], '(') || isId(s[i - 1], 'new') || typePosition(i)) {
            if (tell && !types.isProject(token.v)) {
              const value = isId(s[i - 1], 'new') && isP(s[next], '(') ? s[next + 1] : null;
              emit(token, { kind: 'type', name: token.v, generic: isP(s[next], '<'), madeFrom: value?.t === 'str' ? `"${value.v}` : (value?.v ?? '') });
            }
            type = known(token.v) ? token.v : null;
            if (isId(s[i - 1], 'new') && isP(s[next], '(')) next = closing(s, next) + 1;
          } else type = step(token, cls.name);
        }
      }
      while (next < to) {
        if (isP(s[next], '!') && (isP(s[next + 1], '.') || isP(s[next + 1], ';'))) next++;
        else if ((isP(s[next], '.') || isP(s[next], '?.')) && isId(s[next + 1])) {
          const token = s[next + 1];
          next += 2;
          const nested = type && types.isEngine(`${type}.${token.v}`);
          type = nested ? `${type}.${token.v}` : step(token, type);
        } else if (isP(s[next], '[')) {
          next = closing(s, next) + 1;
          type = type?.endsWith('[]') ? type.slice(0, -2) : null;
        } else if (isId(s[next], 'as')) {
          const cast = readType(s, next + 1);
          type = cast?.type ?? null;
          next = cast?.next ?? next + 1;
        } else break;
      }
      return { type, next };
    }

    function typePosition(i) {
      const type = readType(s, i);
      return Boolean(type && isId(s[type.next]) && !KEYWORDS.has(s[type.next].v));
    }

    function splitArgs(open) {
      const end = closing(s, open);
      const out = [];
      for (let i = open + 1, start = i, depth = 0; i <= end; i++) {
        if (i < end && s[i].t === 'p') depth += OPEN.includes(s[i].v) ? 1 : CLOSE.includes(s[i].v) ? -1 : 0;
        if (i !== end && !(depth === 0 && isP(s[i], ','))) continue;
        const part = s.slice(start, i);
        start = i + 1;
        if (!part.length) continue;
        const kind = part.length > 1 ? 'expr' : part[0].t === 'id' ? (/^(true|false)$/.test(part[0].v) ? 'bool' : 'name') : part[0].t;
        out.push({ kind, value: part.map((t) => t.v).join('') });
      }
      return out;
    }
  }
  return facts;
}

const isCall = (before) => (before?.t === 'id' && !KEYWORDS.has(before.v)) || (before?.t === 'p' && /^[)\]>]$/.test(before.v));
