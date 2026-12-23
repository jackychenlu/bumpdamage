import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { run } from '../src/cli.js';
import { findProjects, projectVersion } from '../src/index.js';
import { compareVersions, parseVersion } from '../src/version.js';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bumpdamage-'));
after(() => fs.rmSync(temp, { recursive: true }));
let count = 0;
function project(files) {
  const root = path.join(temp, `p${count++}`);
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  return root;
}
const godot = (version, files = {}) => project({ 'project.godot': `config_version=5\n[application]\nconfig/features=PackedStringArray("${version}", "Mobile")\n`, ...files });
const unity = (version, files = {}) => project({ 'ProjectSettings/ProjectVersion.txt': `m_EditorVersion: ${version}\n`, ...files });
function cli(...args) {
  const out = [];
  const err = [];
  const code = run(args, { write: (t) => out.push(t), writeError: (t) => err.push(t), cwd: temp });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const BREAKS = { 'a.gd': 'extends Node\nfunc f():\n\tget_rpc_config()\n' };
const CHANGES = { 'a.tscn': '[gd_scene format=3]\n\n[node name="Sun" type="DirectionalLight3D"]\n' };

test('exit code 0 when nothing breaks, 1 when something does', () => {
  assert.equal(cli(godot('4.3')).code, 0);
  const broken = cli(godot('4.3', BREAKS));
  assert.equal(broken.code, 1);
  assert.match(broken.out, /BREAKS[\s\S]*get_node_rpc_config[\s\S]*a\.gd:3 {2}get_rpc_config\(\)/);
});

test('silent changes fail the run only with --strict', () => {
  const root = godot('4.3', CHANGES);
  assert.equal(cli(root).code, 0);
  assert.equal(cli(root, '--strict').code, 1);
});

test('what Unity rewrites by itself is counted, not listed, and does not fail the run', () => {
  const root = unity('2022.3.1f1', { 'Assets/A.cs': 'using UnityEngine;\nclass A { PhysicMaterial ice; }' });
  const { code, out } = cli(root);
  assert.equal(code, 0);
  assert.match(out, /Unity rewrites 1 more place by itself/);
  assert.match(cli(root, '--all').out, /A\.cs:2/);
});

test('exit code 2 when it could not check', () => {
  assert.equal(cli(project({ 'project.godot': 'config_version=5\n' })).code, 2);
  const old = cli(project({ 'project.godot': 'config_version=4\n' }));
  assert.equal(old.code, 2);
  assert.match(old.out, /validate-conversion-3to4/);
  assert.equal(cli(project({ 'readme.txt': '' })).code, 2);
  assert.equal(cli('nowhere').code, 2);
  assert.equal(cli('--to', 'newest').code, 2);
  assert.equal(cli('--what').code, 2);
});

test('it says when versions are outside of what the rules cover', () => {
  assert.match(cli(godot('4.3'), '--to', '4.99').out, /Changes after Godot 4\.8 are not covered yet/);
  assert.match(cli(unity('2019.4.1f1')).out, /Changes before Unity 2020\.3 are not covered/);
  assert.match(cli(godot('4.8')).out, /Nothing to do/);
});

test('long lists are cut, --all shows everything', () => {
  const root = godot('4.3', { 'a.gd': `extends Node\nfunc f():\n${'\tget_rpc_config()\n'.repeat(8)}` });
  assert.match(cli(root).out, /and 3 more, --all shows them/);
  assert.equal(cli(root, '--all').out.match(/a\.gd:/g).length, 8);
});

test('--json is JSON and has every finding', () => {
  const [report] = JSON.parse(cli(godot('4.3', { ...BREAKS, ...CHANGES }), '--json').out);
  assert.deepEqual([report.engine, report.from, report.to, report.findings.map((f) => f.rule)], ['godot', '4.3', '4.8', ['node-get-rpc-config', 'directional-light-specular']]);
});

test('--rules lists rules of both engines, --version and --help work', () => {
  const { out } = cli('--rules');
  assert.match(out, /godot\/glow-defaults {2}\[changed 4\.6\]/);
  assert.match(out, /unity\/instance-id {2}\[deprecated 6\.4; removed 6\.5\]/);
  assert.match(cli('-v').out, /^\d+\.\d+\.\d+$/);
  assert.match(cli('-h').out, /Usage: bumpdamage/);
});

test('projects below a folder are found, build folders are not', () => {
  const root = project({ 'game/project.godot': '', 'tools/map/ProjectSettings/ProjectVersion.txt': '', 'node_modules/x/project.godot': '' });
  assert.deepEqual(findProjects(root).map((p) => [p.engine, path.relative(root, p.root)]), [['godot', 'game'], ['unity', path.join('tools', 'map')]]);
});

test('versions', () => {
  assert.equal(projectVersion({ engine: 'godot', root: godot('4.5') }), '4.5');
  assert.equal(projectVersion({ engine: 'unity', root: unity('6000.3.1f1') }), '6000.3.1f1');
  assert.deepEqual(parseVersion('6.3'), [6000, 3, 0]);
  assert.deepEqual(parseVersion('6000.3.1f1'), [6000, 3, 1]);
  assert.equal(parseVersion('new'), null);
  assert.ok(compareVersions('2023.2', '6000.0') < 0);
  assert.equal(compareVersions('4.5', '4.5.1'), 0);
});

test('the examples find something in both engines', () => {
  const root = new URL('../examples', import.meta.url);
  const { code, out } = cli(path.relative(temp, decodeURIComponent(root.pathname)));
  assert.equal(code, 1);
  assert.match(out, /Godot 4\.3 -> [\s\S]*Unity 2022\.3 -> /);
});
