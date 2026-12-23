// Fetches the public engine sources that the rules are checked against. Nothing is run.
//
// Godot:  the class reference (XML) of each release, from github.com/godotengine/godot
// Unity:  the C# reference source of each release, from github.com/Unity-Technologies/UnityCsReference
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const CACHE = process.env.BUMPDAMAGE_CACHE ?? fileURLToPath(new URL('../.cache/', import.meta.url));

export const RELEASES = {
  godot: Object.fromEntries(['4.0', '4.1', '4.2', '4.3', '4.4', '4.5', '4.6', '4.7', '4.8'].map((v) => [v, `${v}-stable`])),
  unity: Object.fromEntries(
    ['2020.3.49f1', '2021.1.29f1', '2021.2.20f1', '2021.3.58f1', '2022.1.25f1', '2022.2.23f1', '2022.3.76f1', '2023.1.22f1', '2023.2.22f1', '6000.0.87f1', '6000.1.17f1', '6000.2.15f1', '6000.3.31f1', '6000.4.12f1', '6000.5.11f1', '6000.6.12f1', '6000.7.1f1'].map((v) => [v.split('.').slice(0, 2).join('.'), v]),
  ),
};
const REPOS = { godot: 'https://github.com/godotengine/godot', unity: 'https://github.com/Unity-Technologies/UnityCsReference' };
const WANTED = { godot: ['doc/classes', 'modules'], unity: ['.'] };
const PATTERN = { godot: '*.xml', unity: '*.cs' };

/** Folder with the files of one release. Downloads them on the first call. */
export function release(engine, version) {
  const tag = RELEASES[engine][version];
  const dir = path.join(CACHE, `${engine}-${version}`);
  if (fs.existsSync(dir)) return dir;
  const repo = path.join(CACHE, `${engine}.git`);
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1 << 30 });
  if (!fs.existsSync(repo)) {
    fs.mkdirSync(repo, { recursive: true });
    git('init', '-q', '--bare');
    git('remote', 'add', 'origin', REPOS[engine]);
    // Godot's repository is large and only its XML files are needed.
    if (engine === 'godot') {
      git('config', 'remote.origin.promisor', 'true');
      git('config', 'remote.origin.partialclonefilter', 'blob:none');
    }
  }
  git('fetch', '-q', '--depth', '1', ...(engine === 'godot' ? ['--filter=blob:none'] : []), 'origin', `refs/tags/${tag}:refs/tags/${tag}`);
  const temp = `${dir}.part`;
  fs.rmSync(temp, { recursive: true, force: true });
  fs.mkdirSync(temp, { recursive: true });
  const archive = path.join(temp, '.tar');
  git('archive', '-o', archive, tag, ...WANTED[engine]);
  execFileSync('tar', ['-xf', archive, '-C', temp, '--wildcards', PATTERN[engine]]);
  fs.rmSync(archive);
  fs.renameSync(temp, dir);
  return dir;
}

export function walk(dir, extension, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, extension, out);
    else if (entry.name.endsWith(extension)) out.push(full);
  }
  return out;
}
