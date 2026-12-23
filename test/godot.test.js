import assert from 'node:assert/strict';
import { test } from 'node:test';
import { godot } from './helpers.js';

const scene = (...nodes) => `[gd_scene format=3]\n\n${nodes.join('\n\n')}\n`;
const rpc = (call) => `extends Node\nfunc f():\n\t${call}\n`;

test('comments and strings are not code', () => {
  assert.deepEqual(godot({ 'a.gd': rpc('pass # get_rpc_config()\n\tprint("get_rpc_config()")\n\tprint("""\nget_rpc_config()\n""")') }), []);
});

test('an own function with the name of an engine function is not reported', () => {
  assert.deepEqual(godot({ 'a.gd': 'extends Node\nfunc get_rpc_config():\n\treturn 1\nfunc f():\n\tget_rpc_config()\n' }), []);
});

test('the same name on something else than a node is not reported', () => {
  assert.deepEqual(godot({ 'a.gd': 'extends Node\nfunc f(d: Dictionary, t):\n\td.get_rpc_config()\n\tt.get_rpc_config()\n\treturn d.duplicate(true)\n' }), []);
});

test('types go through class_name into another file', () => {
  const files = { 'ghost.gd': 'class_name Ghost\nextends Node\nvar lamp: Node\n', 'house.gd': 'extends Node2D\nvar ghost := Ghost.new()\nfunc f():\n\tghost.lamp.get_rpc_config()\n' };
  assert.deepEqual(godot(files), ['node-get-rpc-config house.gd:4']);
});

test('types go through autoloads', () => {
  const files = { 'project.godot': 'config_version=5\n[autoload]\nBell="*res://bell.gd"\n', 'bell.gd': 'extends Node\n', 'a.gd': 'extends Resource\nfunc f():\n\tBell.get_rpc_config()\n' };
  assert.deepEqual(godot(files), ['node-get-rpc-config a.gd:3']);
});

test('$Node gets its type from the scene the script is attached to', () => {
  const files = {
    'fan.tscn': scene('[ext_resource type="Script" path="res://fan.gd" id="1"]', '[node name="Fan" type="Node3D"]\nscript = ExtResource("1")', '[node name="Blade" type="Node2D" parent="."]'),
    'fan.gd': 'extends Node3D\nfunc f():\n\t$Blade.draw_line(Vector2.ZERO, Vector2.ONE, Color.RED, 2.0, true)\n',
  };
  assert.deepEqual(godot(files), ['antialiased-line-width fan.gd:3']);
});

test('a property that is missing from a scene means the engine default', () => {
  const sun = '[node name="Sun" type="DirectionalLight3D"]';
  assert.deepEqual(godot({ 'a.tscn': scene(sun) }), ['directional-light-specular a.tscn:3']);
  assert.deepEqual(godot({ 'a.tscn': scene(`${sun}\nlight_specular = 0.5`) }), []);
});

test('an instance of a scene does not say which defaults it has', () => {
  const files = {
    'sun.tscn': scene('[node name="Sun" type="DirectionalLight3D"]\nlight_specular = 0.5'),
    'world.tscn': scene('[ext_resource type="PackedScene" path="res://sun.tscn" id="1"]', '[node name="World" type="Node3D"]', '[node name="Sun" parent="." instance=ExtResource("1")]'),
  };
  assert.deepEqual(godot(files), []);
});

test('a TileMap is reported where it is made, not in every scene that uses it', () => {
  const files = {
    'map.tscn': scene('[node name="Map" type="TileMap"]'),
    'level.tscn': scene('[ext_resource type="PackedScene" path="res://map.tscn" id="1"]', '[node name="Level" type="Node2D"]', '[node name="Map" parent="." instance=ExtResource("1")]'),
  };
  assert.deepEqual(godot(files), ['tilemap-node map.tscn:3']);
});

test('glow and reflections depend on the renderer', () => {
  const env = '[gd_resource type="Environment" format=3]\n\n[resource]\nglow_enabled = true\nssr_enabled = true\n';
  const on = (method) => godot({ 'project.godot': `config_version=5\n[rendering]\nrenderer/rendering_method="${method}"\n`, 'env.tres': env }).map((f) => f.split(' ')[0]);
  assert.deepEqual(on('forward_plus'), ['glow-defaults', 'ssr-depth-tolerance']);
  assert.deepEqual(on('mobile'), ['glow-defaults']);
  assert.deepEqual(on('gl_compatibility'), ['glow-intensity-compatibility']);
});

test('Windows line endings and a byte order mark change nothing', () => {
  const code = '\uFEFF' + rpc('get_rpc_config()').replaceAll('\n', '\r\n');
  assert.deepEqual(godot({ 'a.gd': code }), ['node-get-rpc-config a.gd:3']);
});

test('ignore comments, for all rules or for one', () => {
  assert.deepEqual(godot({ 'a.gd': rpc('get_rpc_config() # bumpdamage-ignore') }), []);
  assert.deepEqual(godot({ 'a.gd': rpc('get_rpc_config() # bumpdamage-ignore node-get-rpc-config') }), []);
  assert.deepEqual(godot({ 'a.gd': rpc('# bumpdamage-ignore-next-line\n\tget_rpc_config()') }), []);
  assert.deepEqual(godot({ 'a.gd': rpc('get_rpc_config() # bumpdamage-ignore glow-defaults') }), ['node-get-rpc-config a.gd:3']);
});

test('only changes between the two versions count', () => {
  const files = { 'a.gd': rpc('get_rpc_config()') };
  assert.equal(godot(files, { from: '4.4', to: '4.5' }).length, 1);
  assert.equal(godot(files, { from: '4.5', to: '4.8' }).length, 0);
  assert.equal(godot(files, { from: '4.0', to: '4.4' }).length, 0);
});

test('broken files do not stop the run', () => {
  assert.deepEqual(godot({ 'a.gd': 'func (:\n\t"""', 'b.tscn': '[node name="x', 'c.tres': '', 'd.gd': rpc('get_rpc_config()') }), ['node-get-rpc-config d.gd:3']);
});
