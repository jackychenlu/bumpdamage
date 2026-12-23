import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluate } from '../src/scan-cs.js';
import { unity } from './helpers.js';

const inClass = (body, using = '') => `using UnityEngine;\n${using}\nclass A : MonoBehaviour {\n${body}\n}\n`;
const rules = (code, options) => [...new Set(unity(code, options).map((f) => f.split(' ')[0]))];

test('comments and strings are not code', () => {
  assert.deepEqual(unity(inClass('/* int a = GetInstanceID(); */ string s = "GetInstanceID()"; string t = @"\\"; // GetInstanceID()\n')), []);
});

test('code inside $"..." is code', () => {
  assert.deepEqual(rules(inClass('string F() { return $"id {GetInstanceID()} {{GetInstanceID()}}"; }')), ['instance-id']);
});

test('code that the new version skips is not reported', () => {
  const guarded = (condition) => inClass(`void F() {\n#if ${condition}\n int i = GetInstanceID();\n#endif\n}`);
  assert.deepEqual(unity(guarded('!UNITY_6000_4_OR_NEWER')), []);
  assert.deepEqual(rules(guarded('UNITY_EDITOR')), ['instance-id']);
  assert.deepEqual(rules(guarded('UNITY_2021_3_OR_NEWER')), ['instance-id']);
});

test('#else and #elif belong to the same condition', () => {
  const code = inClass('void F() {\n#if UNITY_6000_4_OR_NEWER\n var e = GetEntityId();\n#elif UNITY_2020_1_OR_NEWER\n int a = GetInstanceID();\n#else\n int b = GetInstanceID();\n#endif\n}');
  assert.deepEqual(unity(code), []);
  assert.deepEqual(unity(code.replace('UNITY_6000_4_OR_NEWER', 'MY_OWN')), ['instance-id Assets/A.cs:8']);
});

test('conditions with unknown symbols stay undecided', () => {
  assert.equal(evaluate('UNITY_6000_0_OR_NEWER', '6000.7'), true);
  assert.equal(evaluate('UNITY_6000_0_OR_NEWER && !UNITY_2021_1_OR_NEWER', '6000.7'), false);
  assert.equal(evaluate('MY_OWN', '6000.7'), null);
  assert.equal(evaluate('MY_OWN && false', '6000.7'), false);
  assert.equal(evaluate('MY_OWN || UNITY_2021_1_OR_NEWER', '6000.7'), true);
});

test('an own class with a method called GetInstanceID is not reported', () => {
  assert.deepEqual(unity('class Pool { public int GetInstanceID() => 1; int F(Pool p) => p.GetInstanceID() + GetInstanceID(); }'), []);
});

test('types go through own classes, lists, var and foreach', () => {
  const code = inClass('Crate crate;\nvoid F() {\n crate.lids[0].GetInstanceID();\n var first = crate.lids[0];\n first.GetInstanceID();\n foreach (var lid in crate.lids) lid.GetInstanceID();\n}', 'using System.Collections.Generic;') + 'class Crate { public List<Transform> lids; }';
  assert.deepEqual(unity(code), ['instance-id Assets/A.cs:6', 'instance-id Assets/A.cs:8', 'instance-id Assets/A.cs:9']);
});

test('the TreeView of UI Toolkit is not the one that goes away', () => {
  assert.deepEqual(rules('using UnityEditor.IMGUI.Controls;\nclass T : TreeView { }'), ['imgui-tree-view']);
  assert.deepEqual(rules('using UnityEngine.UIElements;\nclass T { TreeView view; }'), []);
});

test('an alias stands for the class behind it', () => {
  const code = (alias) => `using UnityEditor.IMGUI.Controls;\n${alias}\nclass T : TreeView { }`;
  assert.deepEqual(rules(code('using TreeView = UnityEditor.IMGUI.Controls.TreeView<int>;')), []);
  assert.deepEqual(rules(code('#if UNITY_6000_2_OR_NEWER\nusing TreeView = UnityEditor.IMGUI.Controls.TreeView<int>;\n#endif')), []);
});

test('a nested type takes the name of an engine class in its own file only', () => {
  const files = { 'Assets/RuleTile.cs': 'class RuleTile { public enum Transform { Fixed } }', 'Assets/A.cs': inClass('void F(GameObject o) {\n var transform = o.transform;\n transform.GetInstanceID();\n}') };
  assert.deepEqual(unity(files), ['instance-id Assets/A.cs:6']);
});

test('class MonoBehaviour : UnityEngine.MonoBehaviour does not hide the original', () => {
  const files = { 'Assets/M.cs': 'namespace Mine { class MonoBehaviour : UnityEngine.MonoBehaviour { } }', 'Assets/A.cs': inClass('int F() => GetInstanceID();') };
  assert.deepEqual(rules(files), ['instance-id']);
});

test('old packages are found in the manifest', () => {
  const manifest = (v) => ({ 'Packages/manifest.json': `{ "dependencies": {\n "com.unity.cinemachine": "${v}"\n} }` });
  assert.deepEqual(unity(manifest('2.10.3')), ['cinemachine-3 Packages/manifest.json:2']);
  assert.deepEqual(unity(manifest('3.1.4')), []);
});

test('broken files do not stop the run', () => {
  assert.deepEqual(rules({ 'Assets/B.cs': 'class { ( [ "', 'Assets/C.cs': '#if (\nclass C {', 'Assets/A.cs': inClass('int F() => GetInstanceID();') }), ['instance-id']);
});
