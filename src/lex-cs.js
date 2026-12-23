/**
 * A C# tokenizer. It knows just enough to never mistake a comment or a string for code.
 *
 * Token kinds: `id`, `num`, `str`, `p` (punctuation) and `dir` (a whole # line).
 */
const ID_START = /[\p{L}_@]/u;
const ID_PART = /[\p{L}\p{N}_]/u;
const PUNCTUATION = ['>>=', '<<=', '??=', '...', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '->', '::'];

export function lexCSharp(text) {
  const tokens = [];
  let i = 0;
  let line = 1;
  let lineStart = 0;
  const end = text.length;
  const newline = (at) => {
    line++;
    lineStart = at + 1;
  };
  const push = (t, v, at, atLine = line, atStart = lineStart) => tokens.push({ t, v, line: atLine, col: at - atStart + 1 });

  /** Reads one string that starts at `i`. Code inside the holes of $"..." becomes tokens of its own. */
  function string() {
    const at = i;
    const [atLine, atStart] = [line, lineStart];
    let dollars = 0;
    let verbatim = false;
    while (text[i] === '$' || text[i] === '@') {
      if (text[i] === '$') dollars++;
      else verbatim = true;
      i++;
    }
    let quotes = 0;
    while (text[i + quotes] === '"') quotes++;
    const raw = quotes >= 3;
    if (!raw) quotes = 1;
    i += quotes;
    const start = i;
    const slot = tokens.length;
    push('str', '', at, atLine, atStart);
    while (i < end) {
      const c = text[i];
      if (c === '\n') {
        if (!raw && !verbatim) break;
        newline(i);
        i++;
      } else if (raw) {
        let n = 0;
        while (text[i + n] === '"') n++;
        if (n >= quotes) {
          tokens[slot].v = text.slice(start, i + n - quotes);
          i += n;
          return;
        }
        i += n || 1;
      } else if (c === '\\' && !verbatim) {
        i += 2;
      } else if (c === '"') {
        if (verbatim && text[i + 1] === '"') i += 2;
        else break;
      } else if (dollars && c === '{') {
        if (text[i + 1] === '{') i += 2;
        else {
          i++;
          code('}');
          i++;
        }
      } else i++;
    }
    tokens[slot].v = text.slice(start, i);
    if (text[i] === '"') i++;
  }

  function code(until) {
    let depth = 0;
    while (i < end) {
      const c = text[i];
      if (c === '\n') {
        newline(i);
        i++;
      } else if (c === ' ' || c === '\t' || c === '\r' || c === '\uFEFF') {
        i++;
      } else if (c === '/' && text[i + 1] === '/') {
        while (i < end && text[i] !== '\n') i++;
      } else if (c === '/' && text[i + 1] === '*') {
        i += 2;
        while (i < end && !(text[i] === '*' && text[i + 1] === '/')) {
          if (text[i] === '\n') newline(i);
          i++;
        }
        i += 2;
      } else if (c === '#' && /^\s*$/.test(text.slice(lineStart, i))) {
        let stop = text.indexOf('\n', i);
        if (stop < 0) stop = end;
        push('dir', text.slice(i, stop).replace(/\/\/.*$/, '').trim(), i);
        i = stop;
      } else if (c === '"' || (/[$@]/.test(c) && /^[$@]+"/.test(text.slice(i, i + 6)))) {
        string();
      } else if (c === "'") {
        const at = i++;
        while (i < end && text[i] !== "'" && text[i] !== '\n') i += text[i] === '\\' ? 2 : 1;
        push('str', text.slice(at + 1, i), at);
        i++;
      } else if (ID_START.test(c)) {
        const at = i++;
        while (i < end && ID_PART.test(text[i])) i++;
        push('id', text.slice(at, i).replace(/^@/, ''), at);
      } else if (/\d/.test(c)) {
        const at = i++;
        while (i < end && (/[\w]/.test(text[i]) || (text[i] === '.' && /\d/.test(text[i + 1] ?? '')))) i++;
        push('num', text.slice(at, i), at);
      } else {
        if (until) {
          if (c === until && depth === 0) return;
          if (c === '{' || c === '(' || c === '[') depth++;
          if (c === '}' || c === ')' || c === ']') depth--;
        }
        const sign = PUNCTUATION.find((s) => text.startsWith(s, i)) ?? c;
        push('p', sign, i);
        i += sign.length;
      }
    }
  }
  code(null);
  return tokens;
}
