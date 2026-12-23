// Checks every version number in the rules against the engine's own source, one release before and one after.
//   npm run verify-rules            all rules
//   npm run verify-rules -- glow    rules whose name contains "glow"
//
// Evidence in a rule:
//   Godot  { class, gone | added | default | params | param | deprecated }   the class reference of both releases
//          { file, old, new }                                                patterns in a C++ or C# file
//   Unity  { api, params }        what [Obsolete] says about a type or member
//          { exists }             a name that the fix recommends is there
//          { namespace }          a namespace with public types
//          { file, anywhere, new } a pattern in the C# reference
//          { urp, member }        the same as api, in the render pipeline repository
//   "docs"                        only the official guide says so, nothing to compare
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { loadRules } from '../src/index.js';
import { compareVersions } from '../src/version.js';
import { godotApi, readDeclarations, unityApi } from './engine-api.mjs';
import { CACHE, RELEASES, release, walk } from './sources.mjs';

const filter = process.argv[2] ?? '';
const memo = new Map();
const once = (key, make) => (memo.has(key) ? memo : memo.set(key, make())).get(key);
const godot = (v) => once(`g${v}`, () => godotApi(v));
const unity = (v) => once(`u${v}`, () => unityApi(v));

const neighbours = (engine, at) => {
  const all = Object.keys(RELEASES[engine]);
  return [all.filter((v) => compareVersions(v, at) < 0).at(-1), all.find((v) => compareVersions(v, at) >= 0)];
};

function godotFile(version, file) {
  release('godot', version);
  try {
    return execFileSync('git', ['-C', path.join(CACHE, 'godot.git'), 'show', `${RELEASES.godot[version]}:${file}`], { maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  } catch {
    return '';
  }
}

function checkGodot(e, before, after) {
  if (e.file) {
    const [a, b] = [godotFile(before, e.file), godotFile(after, e.file)];
    if (!b) return `${e.file} not found in ${after}`;
    if (e.old && !(new RegExp(e.old).test(a) && !new RegExp(e.old).test(b))) return `/${e.old}/ did not go away`;
    if (e.new && !(!new RegExp(e.new).test(a) && new RegExp(e.new).test(b))) return `/${e.new}/ did not appear`;
    return null;
  }
  const member = (v, name) => {
    for (let c = e.class; c; c = godot(v)[c]?.base) if (godot(v)[c]?.members[name]) return godot(v)[c].members[name];
    return null;
  };
  for (const name of e.gone ?? []) {
    if (!member(before, name)) return `${name} was not in ${before}`;
    if (member(after, name)) return `${name} is still in ${after}`;
  }
  for (const name of e.added ?? []) if (member(before, name) || !member(after, name)) return `${name} was not added in ${after}`;
  if (e.default) {
    const [name, old, now] = e.default;
    const [a, b] = [member(before, name)?.default, member(after, name)?.default];
    if (a?.replace(/&quot;/g, '"') !== old || b?.replace(/&quot;/g, '"') !== now) return `${name}: ${a} -> ${b}, expected ${old} -> ${now}`;
  }
  if (e.params) {
    const [name, old, now] = e.params;
    const [a, b] = [member(before, name)?.params.length, member(after, name)?.params.length];
    if (a !== old || b !== now) return `${name}: ${a} -> ${b} parameters`;
  }
  if (e.param) {
    const [name, index, old, now] = e.param;
    const [a, b] = [member(before, name)?.params[index]?.[0], member(after, name)?.params[index]?.[0]];
    if (a !== old || b !== now) return `${name}: ${a} -> ${b}`;
  }
  if (e.deprecated) {
    const xml = (v) => fs.readFileSync(path.join(release('godot', v), `doc/classes/${e.class}.xml`), 'utf8');
    const marked = (v) => /<class [^>]*deprecated=/.test(xml(v));
    if (marked(before) || !marked(after)) return 'the class is not marked deprecated';
  }
  return null;
}

const URP = 'https://github.com/Unity-Technologies/Graphics';
function urpApi(version, file) {
  return once(`urp${version}${file}`, () => {
    const repo = path.join(CACHE, 'graphics.git');
    const git = (...args) => execFileSync('git', ['-C', repo, ...args], { maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
    if (!fs.existsSync(repo)) {
      fs.mkdirSync(repo, { recursive: true });
      git('init', '-q', '--bare');
      git('remote', 'add', 'origin', URP);
      git('config', 'remote.origin.promisor', 'true');
      git('config', 'remote.origin.partialclonefilter', 'blob:none');
    }
    const ref = `refs/heads/${version}`;
    try {
      git('rev-parse', '--verify', ref);
    } catch {
      git('fetch', '-q', '--depth', '1', '--filter=blob:none', 'origin', `refs/heads/${version}/staging:${ref}`);
    }
    return readDeclarations(git('show', `${ref}:Packages/com.unity.render-pipelines.universal/Runtime/${file}`));
  });
}

/** 'ok', 'warning', 'error' or 'gone' */
function state(api, name, params) {
  const found = (api[name] ?? []).filter((d) => !params || new RegExp(params).test(d.params ?? ''));
  if (!found.length) return 'gone';
  const marks = found.map((d) => d.obsolete ?? 'ok');
  return marks.includes('error') ? 'error' : marks.includes('warning') ? 'warning' : 'ok';
}

function checkUnity(e, before, after, stage) {
  if (e.exists) return unity(after)[e.exists] && state(unity(after), e.exists) === 'ok' ? null : `${e.exists} is ${state(unity(after), e.exists)} in ${after}`;
  if (e.namespace) {
    const has = (v) => Object.values(unity(v)).some((list) => list.some((d) => d.ns === e.namespace));
    return has(before) && !has(after) ? null : `${e.namespace}: ${has(before)} -> ${has(after)}`;
  }
  if (e.file) {
    const text = (v) => walk(release('unity', v), '.cs').filter((f) => path.basename(f) === path.basename(e.file)).map((f) => fs.readFileSync(f, 'utf8')).filter((t) => t.includes(e.anywhere)).join('\n');
    return !new RegExp(e.new).test(text(before)) && new RegExp(e.new).test(text(after)) ? null : `/${e.new}/ did not appear`;
  }
  const read = e.urp ? (v) => state(urpApi(v, e.urp), `${path.basename(e.urp, '.cs')}.${e.member}`) : (v) => state(unity(v), e.api, e.params);
  const [a, b] = [read(before), read(after)];
  const dead = (s) => s === 'error' || s === 'gone';
  const right = stage === 'removed' ? !dead(a) && dead(b) : a === 'ok' && b === 'warning';
  return right ? null : `${e.api ?? e.member}: ${a} in ${before}, ${b} in ${after}`;
}

const total = { checked: 0, docs: 0, wrong: 0, versions: 0 };
for (const engine of ['godot', 'unity']) {
  for (const rule of loadRules(engine).rules.filter((r) => r.id.includes(filter))) {
    for (const stage of ['removed', 'changed', 'deprecated']) {
      for (const at of [rule[stage]].flat().filter(Boolean)) {
        total.versions++;
        const only = rule.docsOnly?.includes(stage) || rule.evidence === 'docs';
        if (only) {
          total.docs++;
          console.log(`docs   ${engine}/${rule.id}  ${stage} ${at}`);
          continue;
        }
        const [before, after] = neighbours(engine, at);
        const problems = rule.evidence.map((e) => (engine === 'godot' ? checkGodot(e, before, after) : checkUnity(e, before, after, stage))).filter(Boolean);
        total[problems.length ? 'wrong' : 'checked']++;
        console.log(`${problems.length ? 'WRONG ' : 'ok    '} ${engine}/${rule.id}  ${stage} ${at}  (${before} -> ${after})${problems.map((p) => `\n         ${p}`).join('')}`);
      }
    }
  }
}
console.log(`\n${total.versions} version numbers: ${total.checked} confirmed in the source, ${total.docs} only in the documentation, ${total.wrong} wrong`);
process.exitCode = total.wrong ? 1 : 0;
