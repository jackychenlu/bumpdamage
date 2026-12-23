/** Reads the text format of Godot scenes (.tscn) and resources (.tres). */

/**
 * @returns {{sections: {tag: string, attrs: Record<string, string>, props: Map<string, {value: string, line: number}>, line: number}[]}}
 */
export function parseResource(text) {
  const lines = text.split('\n');
  const sections = [];
  let current = null;
  let i = 0;
  /** Joins lines from `start` on until all strings and brackets that were opened are closed again. */
  const whole = (start) => {
    const parts = [start];
    const state = { depth: 0, quoted: false };
    for (scan(start, state); (state.quoted || state.depth > 0) && i + 1 < lines.length; scan(parts.at(-1), state)) parts.push(lines[++i]);
    return parts.join('\n');
  };
  for (; i < lines.length; i++) {
    const line = i + 1;
    const head = /^\[([\w.-]+)/.exec(lines[i]);
    if (head) {
      current = { tag: head[1], attrs: attributes(whole(lines[i]).slice(head[0].length)), props: new Map(), line };
      sections.push(current);
      continue;
    }
    const prop = /^([^\s=;][^=]*?)\s*=\s*(.*)$/.exec(lines[i]);
    if (prop && current) current.props.set(prop[1].replace(/^"|"$/g, ''), { value: whole(prop[2]).trim(), line });
  }
  return { sections };
}

function scan(text, state) {
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (state.quoted) {
      if (c === '\\') i++;
      else if (c === '"') state.quoted = false;
    } else if (c === '"') state.quoted = true;
    else if (c === '(' || c === '[' || c === '{') state.depth++;
    else if (c === ')' || c === ']' || c === '}') state.depth--;
  }
}

function attributes(text) {
  const out = {};
  for (const m of text.matchAll(/([\w/]+)\s*=\s*("(?:[^"\\]|\\.)*"|ExtResource\(\s*"?[^)]*?"?\s*\)|\[[^\]]*\]|[^\s\]]+)/g)) out[m[1]] = m[2].replace(/^"([\s\S]*)"$/, '$1');
  return out;
}

/** Node types by path inside a scene, plus the script on each node. */
export function sceneNodes(resource) {
  const files = new Map(resource.sections.filter((s) => s.tag === 'ext_resource').map((s) => [s.attrs.id, s.attrs.path]));
  const ref = (value) => files.get(/ExtResource\(\s*"?([^")]+?)"?\s*\)/.exec(value ?? '')?.[1]) ?? null;
  const nodes = [];
  for (const s of resource.sections) {
    if (s.tag !== 'node') continue;
    const { name, type = null, parent } = s.attrs;
    const path = parent === undefined ? '.' : parent === '.' ? name : `${parent}/${name}`;
    nodes.push({ section: s, path, name, type, unique: s.attrs.unique_name_in_owner === 'true' || s.props.get('unique_name_in_owner')?.value === 'true', instance: ref(s.attrs.instance), script: ref(s.props.get('script')?.value) });
  }
  return nodes;
}
