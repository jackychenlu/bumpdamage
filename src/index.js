import fs from 'node:fs';
import path from 'node:path';
import { checkGodotNames } from './godot-names.js';
import { parseResource, sceneNodes } from './godot-resource.js';
import { matchFact, matchSetting, stageBetween } from './match.js';
import { godotSettings, projectFiles, projectVersion, unityPackages, unitySettings } from './project.js';
import { outlineCSharp, scanCSharp } from './scan-cs.js';
import { outlineGDScript, scanGDScript } from './scan-gd.js';
import { Types } from './types.js';
import { compareVersions, parseVersion } from './version.js';

export { findProjects, projectVersion } from './project.js';

const IGNORE = /bumpdamage-ignore(-next-line)?(?:[ \t:]+([\w-]+(?:[ ,]+[\w-]+)*))?/;

export function loadRules(engine) {
  return JSON.parse(fs.readFileSync(new URL(`../rules/${engine}.json`, import.meta.url), 'utf8'));
}

/**
 * Lists what an upgrade does to one project.
 * @param {{engine: 'godot' | 'unity', root: string}} project
 * @param {{from?: string, to?: string, pack?: object, files?: Map<string, string>}} [options] `files` replaces the disk, for tests
 */
export function checkProject(project, { from, to, pack = loadRules(project.engine), files } = {}) {
  const read = (file) => (files ? files.get(file) : fs.readFileSync(path.join(project.root, file), 'utf8')).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const names = files ? [...files.keys()] : projectFiles(project);
  from ??= projectVersion(project);
  to ??= pack.latest;
  const report = { engine: project.engine, root: project.root, from, to, oldest: pack.oldest, latest: pack.latest, findings: [], unread: [], files: 0 };
  if (!from || !parseVersion(from)) return { ...report, problem: 'no-version' };
  if (project.engine === 'godot' && compareVersions(from, pack.oldest) < 0) return { ...report, problem: 'too-old' };
  if (compareVersions(from, to) >= 0) return { ...report, problem: 'nothing-to-do' };

  const active = pack.rules.map((rule) => ({ rule, ...stageBetween(rule, from, to) })).filter((r) => r.stage);
  const { byFile, settings, types, scripts } = (project.engine === 'godot' ? collectGodot : collectUnity)(names, read, to, report, pack.types);

  const hit = (matcher, file, facts) => facts.map((fact) => ({ fact, file, confidence: matchFact(matcher, fact, types) })).filter((h) => h.confidence);
  const anywhere = (matcher) => {
    if (matcher.setting) return Object.values(settings).some((s) => matchSetting(matcher, s.values));
    return [...byFile].some(([file, { facts }]) => hit(matcher, file, facts).length > 0);
  };
  for (const { rule, stage, since, removed } of active) {
    if (rule.when && !rule.when.every(anywhere)) continue;
    if (rule.unless?.some(anywhere)) continue;
    const push = (file, place, confidence) => {
      if (report.findings.some((f) => f.rule === rule.id && f.file === file && f.line === place.line)) return;
      report.findings.push({ rule: rule.id, stage, since, removed, title: rule.title, fix: rule.fix, automatic: rule.automatic ?? false, source: rule.sources[0].url, file, line: place.line, column: place.column ?? 1, text: place.text ?? '', confidence });
    };
    for (const matcher of rule.match) {
      if (matcher.setting) {
        for (const { file, values, lines } of Object.values(settings)) {
          const entry = matchSetting(matcher, values);
          if (entry) push(file, { line: entry.line, text: lines[entry.line - 1].trim().slice(0, 120) }, 'sure');
        }
        continue;
      }
      for (const [file, { facts, ignored }] of byFile) {
        if (rule.whenFile && !rule.whenFile.every((m) => hit(m, file, facts).length)) continue;
        if (rule.unlessFile?.some((m) => hit(m, file, facts).length)) continue;
        for (const { fact, confidence } of hit(matcher, file, facts)) if (!ignored?.(fact.line, rule.id)) push(file, fact, confidence);
      }
    }
  }
  if (project.engine === 'godot' && pack.names) {
    // Where a rule already explains the place, its advice is the better one.
    const known = new Set(report.findings.map((f) => `${f.file}:${f.line}`));
    report.findings.push(...checkGodotNames({ from, to, types, settings, scripts, byFile }).filter((f) => !known.has(`${f.file}:${f.line}`)));
  }
  report.files = byFile.size;
  const order = { breaks: 0, changes: 1, deprecated: 2 };
  report.findings.sort((a, b) => order[a.stage] - order[b.stage] || compareVersions(a.since, b.since) || (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0) || (a.title < b.title ? -1 : a.title > b.title ? 1 : 0) || (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
  return report;
}

/** `# bumpdamage-ignore` at the end of a line, or `bumpdamage-ignore-next-line` above it, with optional rule names. */
function ignoresIn(text) {
  if (!text.includes('bumpdamage-ignore')) return null;
  const lines = new Map();
  text.split('\n').forEach((line, i) => {
    const m = IGNORE.exec(line);
    if (m) lines.set(i + 1 + (m[1] ? 1 : 0), m[2]?.split(/[ ,]+/) ?? null);
  });
  return (line, rule) => lines.has(line) && (lines.get(line)?.includes(rule) ?? true);
}

function collectGodot(names, read) {
  const types = new Types('godot');
  const byFile = new Map();
  const main = names.includes('project.godot') ? read('project.godot') : '';
  const settings = { project: { file: 'project.godot', values: godotSettings(main), lines: main.split('\n') } };
  const res = (file) => `res://${file}`;

  const scripts = new Map();
  for (const file of names.filter((f) => f.endsWith('.gd'))) scripts.set(res(file), { file, ...outlineGDScript(read(file), res(file)) });
  const resources = new Map();
  for (const file of names.filter((f) => /\.(tscn|tres)$/.test(f))) resources.set(res(file), { file, ...parseResource(read(file)) });

  // Names that work in every script: class_name and autoloads.
  const global = new Map();
  const autoloads = new Set();
  for (const s of scripts.values()) if (s.main.name) global.set(s.main.name, s.path);
  for (const [name, { value }] of settings.project.values) {
    const m = /^autoload\/(\w+)$/.exec(name);
    if (!m) continue;
    autoloads.add(m[1]);
    const file = /res:\/\/[^"]+/.exec(value)?.[0];
    if (file && scripts.has(file)) global.set(m[1], file);
  }
  for (const s of scripts.values()) {
    for (const cls of s.classes) {
      let base = cls.base;
      if (base && !base.startsWith('res://') && /\.gd$/.test(base)) base = path.posix.join(path.posix.dirname(s.path), base).replace(/^res:\/(?!\/)/, 'res://');
      types.add(cls.key, s.main.aliases.get(base) ?? global.get(base) ?? base, cls.members);
    }
  }

  // Which nodes a script sees: every scene that attaches it, and where.
  const scenes = new Map();
  const attached = new Map();
  for (const [key, resource] of resources) {
    if (!key.endsWith('.tscn')) continue;
    const nodes = sceneNodes(resource);
    scenes.set(key, nodes);
    for (const node of nodes) if (node.script) attached.set(node.script, [...(attached.get(node.script) ?? []), { nodes, at: node.path }]);
  }
  const typeOf = (node, depth = 0) => {
    if (!node || depth > 8) return null;
    if (node.script && scripts.has(node.script)) return node.script;
    return node.type ?? typeOf(scenes.get(node.instance)?.[0], depth + 1);
  };
  const engineType = (node, depth = 0) => (!node || depth > 8 ? null : node.type ?? engineType(scenes.get(node.instance)?.[0], depth + 1));
  const lookup = (nodes, at, wanted) => {
    let current = at === '.' ? [] : at.split('/');
    for (const part of wanted.split('/')) {
      if (part === '..') current.pop();
      else if (part.startsWith('%')) current = nodes.find((n) => n.unique && n.name === part.slice(1))?.path.split('/') ?? ['?'];
      else if (part !== '.') current.push(part);
    }
    return nodes.find((n) => n.path === (current.join('/') || '.'));
  };
  const nodeType = (script, wanted) => {
    const found = (attached.get(script) ?? []).map(({ nodes, at }) => typeOf(lookup(nodes, at, wanted)));
    return found.length && found.every((t) => t === found[0]) ? found[0] : null;
  };

  const world = { types, names: global, autoloads, nodeType };
  for (const s of scripts.values()) byFile.set(s.file, { facts: scanGDScript(s, world), ignored: ignoresIn(s.text) });

  for (const [key, resource] of resources) {
    const facts = [];
    const nodes = scenes.get(key) ?? [];
    const children = new Map();
    for (const { section } of nodes) {
      const parent = section.attrs.parent !== undefined && lookup(nodes, '.', section.attrs.parent);
      if (parent) children.set(parent.section, [...(children.get(parent.section) ?? []), engineType(nodes.find((n) => n.section === section))]);
    }
    for (const section of resource.sections) {
      let type = null;
      let partial = false;
      let parentType = null;
      if (section.tag === 'sub_resource') type = section.attrs.type;
      else if (section.tag === 'resource') type = resource.sections[0].attrs.type;
      else if (section.tag === 'node') {
        const node = nodes.find((n) => n.section === section);
        type = engineType(node);
        partial = !node.type;
        if (section.attrs.parent !== undefined) parentType = engineType(lookup(nodes, '.', section.attrs.parent));
      }
      if (!type) continue;
      facts.push({ kind: 'object', type, partial, parentType, childTypes: children.get(section), props: section.props, line: section.line, text: `${section.tag === 'node' ? section.attrs.name : (section.attrs.id ?? 'resource')} (${type})` });
      const code = type === 'Shader' && section.props.get('code');
      if (code) code.value.split('\n').forEach((text, i) => facts.push({ kind: 'text', text: text.trim(), line: code.line + i }));
    }
    byFile.set(resource.file, { facts });
  }
  for (const file of names) {
    if (/\.(gdshader|gdshaderinc)$/.test(file)) {
      const text = read(file);
      const facts = text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).split('\n').map((l, i) => ({ kind: 'text', text: l.replace(/\/\/.*$/, '').trim(), line: i + 1 }));
      byFile.set(file, { facts, ignored: ignoresIn(text) });
    } else if (/\.csproj$/.test(file)) byFile.set(file, { facts: [{ kind: 'file', name: file, content: () => read(file), line: 1, text: file }] });
  }
  return { byFile, settings, types, scripts: [...scripts.values()] };
}

function collectUnity(names, read, to, report, extraTypes) {
  const types = new Types('unity', extraTypes);
  const byFile = new Map();
  const outlines = [];
  for (const file of names.filter((f) => f.endsWith('.cs') && /^(Assets|Packages)\//.test(f))) {
    try {
      outlines.push([file, outlineCSharp(read(file), to, (name) => types.namespacesOf(name))]);
    } catch (error) {
      report.unread.push({ file, message: error.message });
    }
  }
  // `class MonoBehaviour : UnityEngine.MonoBehaviour` stands in for the original, so the original stays.
  for (const [, outline] of outlines) for (const cls of outline.classes) if (cls.base !== cls.name) types.add(cls.name, cls.base, cls.members);
  for (const [file, outline] of outlines) byFile.set(file, { facts: scanCSharp(outline, types), ignored: ignoresIn(outline.text) });
  for (const file of names) if (!byFile.has(file) && !/\.meta$/.test(file)) byFile.set(file, { facts: [{ kind: 'file', name: file, content: () => read(file), line: 1, text: file }] });

  const settings = {};
  const asset = 'ProjectSettings/ProjectSettings.asset';
  if (names.includes(asset)) {
    const text = read(asset);
    settings.project = { file: asset, values: unitySettings(text), lines: text.split('\n') };
  }
  const manifest = 'Packages/manifest.json';
  if (names.includes(manifest)) {
    const text = read(manifest);
    const lines = text.split('\n');
    byFile.set(manifest, { facts: [...unityPackages(text)].map(([name, p]) => ({ kind: 'package', name, version: p.version, line: p.line, text: lines[p.line - 1].trim() })) });
  }
  return { byFile, settings, types };
}
