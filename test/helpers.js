import { checkProject } from '../src/index.js';

/** Runs the checker on files that only exist in the test, and returns `rule file:line`. */
export function check(engine, files, { from, to } = {}) {
  const defaults = engine === 'godot' ? ['4.0', '4.8'] : ['2020.3', '6000.7'];
  const report = checkProject({ engine, root: '/' }, { from: from ?? defaults[0], to: to ?? defaults[1], files: new Map(Object.entries(files)) });
  return report.findings.map((f) => `${f.rule} ${f.file}:${f.line}`);
}
export const godot = (files, options) => check('godot', files, options);
export const unity = (code, options) => check('unity', typeof code === 'string' ? { 'Assets/A.cs': code } : code, options);
