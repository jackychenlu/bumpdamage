import fs from 'node:fs';
import path from 'node:path';
import { parseResource } from './godot-resource.js';
import { parseVersion } from './version.js';

const SKIP = new Set(['.git', '.godot', '.import', 'node_modules', 'Library', 'Temp', 'Logs', 'obj', 'Obj', 'Build', 'Builds', '.vs', '.idea']);

/** Finds the engine projects at or below a folder. A folder inside a project is not searched again. */
export function findProjects(root, depth = 4) {
  const found = [];
  const visit = (dir, left) => {
    if (fs.existsSync(path.join(dir, 'project.godot'))) return void found.push({ engine: 'godot', root: dir });
    if (fs.existsSync(path.join(dir, 'ProjectSettings', 'ProjectVersion.txt'))) return void found.push({ engine: 'unity', root: dir });
    if (!left) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) if (entry.isDirectory() && !SKIP.has(entry.name) && !entry.name.startsWith('.')) visit(path.join(dir, entry.name), left - 1);
  };
  visit(path.resolve(root), depth);
  return found;
}

/** Reads the version a project was last opened with. */
export function projectVersion(project) {
  if (project.engine === 'unity') return /m_EditorVersion:\s*(\S+)/.exec(fs.readFileSync(path.join(project.root, 'ProjectSettings', 'ProjectVersion.txt'), 'utf8'))?.[1] ?? null;
  const text = fs.readFileSync(path.join(project.root, 'project.godot'), 'utf8').replace(/\r/g, '');
  const listed = /config\/features\s*=\s*PackedStringArray\(([^)]*)\)/.exec(text)?.[1] ?? '';
  const version = [...listed.matchAll(/"(\d+\.\d+)"/g)].map((m) => m[1])[0];
  if (version) return version;
  // Godot 3 wrote config_version=4 and no engine version.
  return Number(/config_version\s*=\s*(\d+)/.exec(text)?.[1] ?? 0) === 4 ? '3.x' : null;
}

/** All files of a project that a rule can look at, as paths relative to the project. */
export function projectFiles(project) {
  const out = [];
  const visit = (dir) => {
    const entries = fs.readdirSync(path.join(project.root, dir), { withFileTypes: true });
    if (project.engine === 'godot' && entries.some((e) => e.name === '.gdignore')) return;
    for (const entry of entries) {
      const file = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (SKIP.has(entry.name) || entry.name.startsWith('.') || (project.engine === 'unity' && entry.name.endsWith('~'))) continue;
        // Unity only compiles these two folders.
        if (project.engine === 'unity' && !dir && !['Assets', 'Packages', 'ProjectSettings'].includes(entry.name)) continue;
        // Another project inside this one has its own version.
        if (dir && fs.existsSync(path.join(project.root, file, 'project.godot'))) continue;
        visit(file);
      } else out.push(file);
    }
  };
  visit('');
  return out.sort();
}

/** Settings of project.godot as `section/key`, the same names that the editor shows. */
export function godotSettings(text) {
  const settings = new Map();
  for (const section of parseResource(`[_]\n${text}`).sections) {
    for (const [name, { value, line }] of section.props) settings.set(section.tag === '_' ? name : `${section.tag}/${name}`, { value, line: line - 1 });
  }
  return settings;
}

/** Top level values of ProjectSettings.asset, and one level below for entries such as `iPhone: 1`. */
export function unitySettings(text) {
  const settings = new Map();
  let parent = '';
  text.split('\n').forEach((line, i) => {
    const m = /^( {4}| {2})(\w[\w ]*):\s*(.*?)\s*$/.exec(line);
    if (!m) return;
    if (m[1].length === 2) parent = m[2];
    settings.set(m[1].length === 2 ? m[2] : `${parent}/${m[2]}`, { value: m[3], line: i + 1 });
  });
  return settings;
}

/** Packages from Packages/manifest.json with the line they stand on. */
export function unityPackages(text) {
  const packages = new Map();
  text.split('\n').forEach((line, i) => {
    const m = /^\s*"(com\.[\w.-]+)"\s*:\s*"([^"]+)"/.exec(line);
    if (m) packages.set(m[1], { value: m[2], line: i + 1, version: parseVersion(m[2]) });
  });
  return packages;
}
