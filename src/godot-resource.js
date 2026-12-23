/** Reads the text format of Godot scenes (.tscn) and resources (.tres). */

/**
 * @returns {{sections: {tag: string, attrs: Record<string, string>, props: Map<string, {value: string, line: number}>, line: number}[]}}
 */
export function parseResource(text) {
  const lines = text.split('\n');
  const sections = [];
  let current = null;
  for (let i = 0; i < lines.length; i++) {
    const head = /^\[([\w.-]+)(.*)$/.exec(lines[i]);
    if (head) {
      let rest = head[2];
      const line = i + 1;
      while (!closed(`[${rest}`) && i + 1 < lines.length) rest += `\n${lines[++i]}`;
      current = { tag: head[1], attrs: attributes(rest), props: new Map(), line };
      sections.push(current);
      continue;
    }
    const prop = /^([^\s=;][^=]*?)\s*=\s*(.*)$/.exec(lines[i]);
    if (!prop || !current) continue;
    const line = i + 1;
    let value = prop[2];
    while (!closed(value) && i + 1 < lines.length) value += `\n${lines[++i]}`;
    current.props.set(prop[1].replace(/^"|"$/g, ''), { value: value.trim(), line });
  }
  return { sections };
}

/** True when all strings and brackets that were opened are closed again. */
function closed(value) {
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
  }
  return !quoted && depth <= 0;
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
