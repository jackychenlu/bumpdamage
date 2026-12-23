/**
 * A GDScript tokenizer.
 *
 * Token kinds: `id`, `num`, `str`, `node` ($Path or %Name), `p` (punctuation) and `nl`, which ends
 * a statement and carries the indentation of the next one. Line breaks inside brackets do not count.
 */
const PUNCTUATION = ['**=', '<<=', '>>=', ':=', '->', '==', '!=', '<=', '>=', '&&', '||', '**', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '..'];

export function lexGDScript(text) {
  const tokens = [];
  let line = 1;
  let lineStart = 0;
  let depth = 0;
  let i = 0;
  const push = (t, v, at) => tokens.push({ t, v, line, col: at - lineStart + 1 });
  const indentAt = (at) => {
    let width = 0;
    for (; text[at] === ' ' || text[at] === '\t'; at++) width += text[at] === '\t' ? 4 : 1;
    return { width, blank: at >= text.length || /[\r\n#]/.test(text[at]) };
  };
  const string = (at) => {
    const quote = text[i];
    const triple = text.startsWith(quote.repeat(3), i);
    const close = triple ? quote.repeat(3) : quote;
    i += close.length;
    const start = i;
    const [atLine, atStart] = [line, lineStart];
    while (i < text.length && !text.startsWith(close, i)) {
      if (text[i] === '\\') i++;
      if (text[i] === '\n') {
        line++;
        lineStart = i + 1;
      }
      i++;
    }
    tokens.push({ t: 'str', v: text.slice(start, i), line: atLine, col: at - atStart + 1 });
    i += close.length;
  };

  push('nl', indentAt(0).width, 0);
  while (i < text.length) {
    const c = text[i];
    if (c === '\n') {
      line++;
      lineStart = i + 1;
      i++;
      const { width, blank } = indentAt(i);
      if (!depth && !blank) push('nl', width, i);
    } else if (/\s/.test(c)) i++;
    else if (c === '\\') {
      // A backslash joins the next line to this one.
      while (i < text.length && text[i] !== '\n') i++;
      line++;
      lineStart = ++i;
    } else if (c === '#') while (i < text.length && text[i] !== '\n') i++;
    else if (c === '"' || c === "'") string(i);
    else if (/[r&^]/.test(c) && /["']/.test(text[i + 1] ?? '')) string(i++);
    else if (/[\p{L}_]/u.test(c)) {
      const at = i;
      while (i < text.length && /[\p{L}\p{N}_]/u.test(text[i])) i++;
      push('id', text.slice(at, i), at);
    } else if (/\d/.test(c) || (c === '.' && /\d/.test(text[i + 1] ?? ''))) {
      const at = i;
      while (i < text.length && (/\w/.test(text[i]) || (text[i] === '.' && text[i + 1] !== '.') || (/[+-]/.test(text[i]) && /^\d.*[eE]$/.test(text.slice(at, i))))) i++;
      push('num', text.slice(at, i), at);
    } else if (c === '$' || (c === '%' && !endsValue(tokens.at(-1)) && /[\p{L}_"']/u.test(text[i + 1] ?? ''))) {
      const at = i++;
      let value;
      if (/["']/.test(text[i])) {
        const stop = text.indexOf(text[i], i + 1);
        value = text.slice(i + 1, stop);
        i = stop + 1;
      } else {
        const m = /^%?[\p{L}\p{N}_]+(?:\/%?[\p{L}\p{N}_]+)*|^\/root[\p{L}\p{N}_/]*/u.exec(text.slice(i));
        value = m?.[0] ?? '';
        i += value.length;
      }
      push('node', (c === '%' ? '%' : '') + value, at);
    } else {
      const sign = PUNCTUATION.find((s) => text.startsWith(s, i)) ?? c;
      if ('([{'.includes(sign)) depth++;
      if (')]}'.includes(sign)) depth = Math.max(0, depth - 1);
      push('p', sign, i);
      i += sign.length;
    }
  }
  push('nl', 0, i);
  return tokens;
}

/** After a value `%` is the remainder operator, elsewhere it starts a unique node name. */
const endsValue = (token) => token && (token.t === 'num' || token.t === 'str' || token.t === 'node' || (token.t === 'id' && !/^(return|in|and|or|not|if|elif|else|while|match|await)$/.test(token.v)) || (token.t === 'p' && /^[)\]}]$/.test(token.v)));
