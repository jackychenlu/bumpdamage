// Every rule has code that must be reported and code that must not.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { checkProject, loadRules } from '../src/index.js';
import { RELEASES } from '../scripts/sources.mjs';
import { compareVersions } from '../src/version.js';

const DEFAULT = {
  godot: (code) => ({ 'main.gd': code }),
  unity: (code) => ({ 'Assets/Main.cs': code }),
};

for (const engine of ['godot', 'unity']) {
  const pack = loadRules(engine);
  const releases = Object.keys(RELEASES[engine]);
  const run = (example, from, to) => {
    const files = new Map(Object.entries(typeof example === 'string' ? DEFAULT[engine](example) : example));
    return checkProject({ engine, root: '/' }, { from, to, files, pack }).findings;
  };
  describe(engine, () => {
    for (const rule of pack.rules) {
      for (const stage of ['removed', 'changed', 'deprecated']) {
        for (const at of [rule[stage]].flat().filter(Boolean)) {
          test(`${rule.id} ${stage} in ${at}`, () => {
            const before = releases.filter((v) => compareVersions(v, at) < 0).at(-1);
            assert.ok(rule.tests.hit.length && rule.tests.miss.length, 'needs examples for both');
            for (const code of rule.tests.hit) {
              assert.ok(run(code, before, at).some((f) => f.rule === rule.id), `not found in ${JSON.stringify(code)}`);
              if (at !== releases.at(-1) && ![rule.removed, rule.changed].flat().some((v) => v && compareVersions(v, at) > 0)) assert.ok(!run(code, at, releases.at(-1)).some((f) => f.rule === rule.id), 'reported although the project is already past it');
            }
            for (const code of rule.tests.miss) assert.ok(!run(code, before, at).some((f) => f.rule === rule.id), `wrongly found in ${JSON.stringify(code)}`);
          });
        }
      }
    }
  });
}
