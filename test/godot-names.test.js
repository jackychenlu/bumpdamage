import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { checkProject, loadRules } from '../src/index.js';
import { godotNames } from '../src/godot-names.js';
import { godot } from './helpers.js';

// What Godot does in each of these cases was tried with the real engine, 4.0 to 4.8.
const script = (base, line) => ({ 'a.gd': `extends ${base}\n${line}\n` });
const hits = (base, line, options) => godot(script(base, line), options);

test('the table covers the releases that the rules cover', () => {
  const pack = loadRules('godot');
  assert.equal(godotNames().releases[0], pack.oldest);
  assert.equal(godotNames().releases.at(-1), pack.latest);
});

test('a name that Godot now uses for a class', () => {
  const taken = ['name-of-new-class a.gd:2'];
  assert.deepEqual(hits('Node', 'class_name Logger'), taken);
  assert.deepEqual(hits('Node', "const Logger = preload('res://b.gd')"), taken);
  assert.deepEqual(hits('Node', 'static var Logger := 1'), taken);
  assert.deepEqual(hits('Node', 'enum Logger { A }'), taken);
  assert.deepEqual(hits('Node', 'class Logger:\n\tvar x = 1'), taken);
  assert.deepEqual(hits('Node', 'func Logger(): pass'), []);
  assert.deepEqual(hits('Node', 'func f():\n\tvar Logger = 1'), []);
  assert.deepEqual(hits('Node', 'class_name Logger', { to: '4.4' }), []);
  assert.deepEqual(hits('Node', 'class_name Logger', { from: '4.5' }), []);
  assert.deepEqual(godot({ 'project.godot': 'config_version=5\n\n[autoload]\n\nLogger="*res://log.gd"\n' }), ['name-of-new-class project.godot:5']);
});

test('variables, constants, signals and enums clash with new properties, signals and constants', () => {
  const taken = ['name-of-new-member a.gd:2'];
  for (const line of ['var accessibility_name := ""', 'const accessibility_name = 1', 'signal accessibility_name', 'enum accessibility_name { A }']) assert.deepEqual(hits('Button', line), taken, line);
  assert.deepEqual(hits('Node', 'signal replacing_by'), taken);
  assert.deepEqual(hits('Node', 'enum { DUPLICATE_INTERNAL_STATE }'), taken);
  assert.deepEqual(hits('Node', 'enum Mode { DUPLICATE_INTERNAL_STATE }'), []);
  assert.deepEqual(hits('Node', 'var get_node_rpc_config = 1'), []);
  assert.deepEqual(hits('Node', 'var accessibility_name = 1'), [], 'only controls have it');
  assert.deepEqual(hits('Control', 'func accessibility_name(): pass'), []);
});

test('functions clash with new functions, also with those behind a property', () => {
  const taken = ['name-of-new-member a.gd:2'];
  assert.deepEqual(hits('CharacterBody2D', 'func get_gravity() -> float: return 9.8', { from: '4.2' }), taken);
  assert.deepEqual(hits('Control', 'func set_accessibility_name(x): pass'), taken);
  assert.deepEqual(hits('Node', 'static func is_node_ready() -> bool: return true'), taken);
});

test('a function that Godot accepts in place of its own', () => {
  const same = 'func is_node_ready() -> bool: return true';
  const other = 'func is_node_ready(x) -> bool: return x';
  const ignore = '@warning_ignore("native_method_override")\n';
  assert.deepEqual(hits('Node', ignore + same), []);
  assert.deepEqual(hits('Node', ignore + other), ['name-of-new-member a.gd:3']);
  assert.deepEqual(hits('Node', `@warning_ignore("native_method_override") ${same}`), []);
  assert.deepEqual(godot({ 'addons/x/a.gd': `extends Node\n${same}\n` }), []);
  assert.deepEqual(godot({ 'addons/x/a.gd': `extends Node\n${other}\n` }), ['name-of-new-member addons/x/a.gd:2']);
  const relaxed = { 'project.godot': 'config_version=5\n\n[debug]\n\ngdscript/warnings/native_method_override=1\n' };
  assert.deepEqual(godot({ ...relaxed, ...script('Node', same) }), []);
});

test('a hidden built-in function breaks only where the project says so', () => {
  const strict = { 'project.godot': 'config_version=5\n\n[debug]\n\ngdscript/warnings/shadowed_global_identifier=2\n' };
  assert.deepEqual(hits('Node', 'var ord = 1'), []);
  assert.deepEqual(godot({ ...strict, ...script('Node', 'var ord = 1') }), ['name-of-new-member a.gd:2']);
  for (const line of ['func ord(): pass', 'signal ord', 'enum { ord }', '@warning_ignore("shadowed_global_identifier")\nvar ord = 1']) assert.deepEqual(godot({ ...strict, ...script('Node', line) }), [], line);
  assert.deepEqual(godot({ ...strict, ...script('Node', 'var UINT8_MAX = 1') }), []);
});

test('new functions that Godot calls: only the wrong shape breaks', () => {
  assert.deepEqual(hits('TileMapLayer', 'func _update_cells(): pass', { from: '4.3' }), ['name-of-new-member a.gd:2']);
  assert.deepEqual(hits('TileMapLayer', 'func _update_cells(coords, forced): pass', { from: '4.3' }), []);
  assert.deepEqual(hits('Resource', 'func _validate_property(property): pass'), []);
});

test('clashes are found through other scripts and in inner classes', () => {
  const files = { 'panel.gd': 'class_name MyPanel\nextends PanelContainer\n', 'shop.gd': 'extends MyPanel\nvar accessibility_name = 1\nclass Row extends HBoxContainer:\n\tvar focus_behavior_recursive = 2\n' };
  assert.deepEqual(godot(files), ['name-of-new-member shop.gd:2', 'name-of-new-member shop.gd:4']);
});

test('calls with a number of arguments that is no longer right', () => {
  const call = (args) => hits('Node', `func f(file: FileAccess):\n\treturn file.get_as_text(${args})`);
  assert.deepEqual(call('true'), ['other-arguments a.gd:3']);
  assert.deepEqual(call(''), []);
});

test('members that only moved to a new parent class are not gone', () => {
  assert.deepEqual(hits('AnimationPlayer', 'func f():\n\tadvance(0.1)\n\tget_animation_list()'), []);
  assert.deepEqual(hits('StreamPeerTCP', 'func f():\n\tpoll()\n\tdisconnect_from_host()'), []);
  assert.deepEqual(hits('Node', 'func f(d: EditorFileDialog):\n\td.current_dir = ""\n\td.file_mode = EditorFileDialog.FILE_MODE_OPEN_FILE'), []);
});

test('a removed member that no rule mentions is still reported, and rules come first', () => {
  assert.deepEqual(hits('BoneAttachment3D', 'func f():\n\ton_bone_pose_update(1)'), ['removed-member a.gd:3']);
  assert.deepEqual(hits('Node', 'func f():\n\tget_rpc_config()'), ['node-get-rpc-config a.gd:3']);
});

test('comments switch the name checks off too', () => {
  assert.deepEqual(hits('Node', 'class_name Logger # bumpdamage-ignore name-of-new-class'), []);
  const report = checkProject({ engine: 'godot', root: '/' }, { from: '4.4', to: '4.5', files: new Map(Object.entries(script('Node', 'class_name Logger'))) });
  assert.equal(report.findings[0].since, '4.5');
});

test('the number of required and possible arguments is read from the source', () => {
  // draw_circle(position, radius, color) got three optional arguments in 4.3.
  assert.deepEqual(hits('Node2D', 'func f():\n\tdraw_circle(Vector2(1, 2), 3.0, Color(1, 1, 1))'), []);
  const names = JSON.parse(fs.readFileSync(new URL('../data/godot-names.json', import.meta.url), 'utf8'));
  assert.deepEqual(names.calls.CanvasItem.draw_circle, { '3-3': '0-3', '3-6': '3-' });
});
