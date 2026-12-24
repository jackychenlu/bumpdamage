import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { NAME_CHECKS } from './godot-names.js';
import { checkProject, findProjects, loadRules } from './index.js';
import { compareVersions, line, parseVersion } from './version.js';

const HELP = `bumpdamage: lists what breaks and what silently changes before you upgrade a Godot or Unity project

Usage: bumpdamage [project folder] [options]

  --to version     the version you want to go to (default: the newest one the rules cover)
  --from version   the version to start from (default: the one in the project)
  --all            show every place, and also what the engine updates by itself
  --json           output for other programs
  --rules          list all rules
  --strict         silent changes also fail the run
  -h, --help       show this text
  -v, --version    show the version of bumpdamage

Nothing in your project is changed or run, and the engine does not have to be installed.
Exit code: 0 nothing breaks, 1 something breaks, 2 something could not be checked.`;

const OPTIONS = {
  to: { type: 'string' },
  from: { type: 'string' },
  all: { type: 'boolean' },
  json: { type: 'boolean' },
  rules: { type: 'boolean' },
  strict: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
};
const ENGINE = { godot: 'Godot', unity: 'Unity' };
const HEADINGS = {
  breaks: 'BREAKS',
  changes: 'CHANGES WITHOUT AN ERROR',
  deprecated: 'STILL WORKS, BUT IS ON ITS WAY OUT',
};
const SHOWN = 5;

class UsageError extends Error {}

/** Unity calls 6000.3 "6.3" everywhere except in the project file. */
function label(engine, version) {
  const text = line(version);
  return engine === 'unity' ? text.replace(/^6000\./, '6.') : text;
}

function groupByRule(findings) {
  const groups = new Map();
  for (const f of findings) {
    const key = `${f.rule} ${f.title}`;
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  return [...groups.values()];
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function printReport(report, name, all, write) {
  const { engine } = report;
  const at = (version) => label(engine, version);
  write(`${name}: ${ENGINE[engine]} ${parseVersion(report.from) ? at(report.from) : (report.from ?? '?')} -> ${at(report.to)}`);
  if (report.problem === 'no-version') return write('  Not checked: the project does not say which version it uses. Pass --from.');
  if (report.problem === 'too-old') return write('  Not checked: going from Godot 3 to 4 is a conversion, and Godot has a tool for it: godot --validate-conversion-3to4');
  if (report.problem === 'nothing-to-do') return write('  Nothing to do: the project is already on this version or a newer one.');

  const shown = all ? report.findings : report.findings.filter((f) => !f.automatic);
  for (const stage of Object.keys(HEADINGS)) {
    const groups = groupByRule(shown.filter((f) => f.stage === stage));
    if (!groups.length) continue;
    write(`\n${HEADINGS[stage]}`);
    for (const group of groups) {
      const [first] = group;
      const guess = group.some((f) => f.confidence === 'sure') ? '' : ' (likely, the type is a guess)';
      const gone = stage === 'deprecated' && first.removed ? `, gone in ${at(first.removed)}` : '';
      write(`\n  ${first.title}  [since ${at(first.since)}${gone}]${guess}`);
      write(`    ${first.fix}`);
      for (const f of all ? group : group.slice(0, SHOWN)) write(`      ${f.file}:${f.line}  ${f.text}`);
      if (!all && group.length > SHOWN) write(`      and ${group.length - SHOWN} more, --all shows them`);
      write(`    ${first.rule}  ${first.source}`);
    }
  }
  const hidden = report.findings.length - shown.length;
  if (hidden) write(`\n${ENGINE[engine]} rewrites ${plural(hidden, 'more place')} by itself when you open the project. --all shows them.`);
  for (const u of report.unread) write(`\nNot checked: ${u.file} could not be read (${u.message})`);
  const count = (stage) => shown.filter((f) => f.stage === stage).length;
  write(`\n${plural(report.files, 'file')} checked. Places that break: ${count('breaks')}, that silently change: ${count('changes')}, on the way out: ${count('deprecated')}.`);
  if (compareVersions(report.from, report.oldest) < 0) write(`Changes before ${ENGINE[engine]} ${at(report.oldest)} are not covered.`);
  if (compareVersions(report.to, report.latest) > 0) write(`Changes after ${ENGINE[engine]} ${at(report.latest)} are not covered yet.`);
}

function printRules(write) {
  for (const engine of ['godot', 'unity']) {
    for (const r of loadRules(engine).rules) {
      const spans = ['deprecated', 'changed', 'removed'].filter((k) => r[k]).map((k) => `${k} ${[r[k]].flat().map((v) => label(engine, v)).join(', ')}`);
      write(`${engine}/${r.id}  [${spans.join('; ')}]  ${r.title}`);
    }
    if (loadRules(engine).names) for (const [id, title] of Object.entries(NAME_CHECKS)) write(`${engine}/${id}  [every release]  ${title}`);
  }
}

/** Runs the command line and returns the exit code. */
export function run(argv, { write = console.log, writeError = console.error, cwd = process.cwd() } = {}) {
  try {
    let parsed;
    try {
      parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
    } catch (error) {
      throw new UsageError(error.message);
    }
    const { values, positionals } = parsed;
    if (values.help) return write(HELP), 0;
    if (values.version) return write(JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version), 0;
    if (values.rules) return printRules(write), 0;
    if (positionals.length > 1) throw new UsageError('One project folder at a time, please.');
    for (const key of ['from', 'to']) if (values[key] !== undefined && !parseVersion(values[key])) throw new UsageError(`--${key} ${values[key]} is not a version. Write for example --${key} 4.8 or --${key} 6000.3.`);
    const root = path.resolve(cwd, positionals[0] ?? '.');
    if (!fs.existsSync(root)) throw new UsageError(`No such folder: ${positionals[0]}`);
    const projects = fs.statSync(root).isDirectory() ? findProjects(root) : [];
    if (!projects.length) throw new UsageError(`No Godot or Unity project found in ${positionals[0] ?? 'this folder'}. A project has a project.godot file or a ProjectSettings folder.`);

    const reports = projects.map((p) => checkProject(p, { from: values.from, to: values.to }));
    for (const r of reports) r.root = path.relative(cwd, r.root) || '.';
    if (values.json) write(JSON.stringify(reports, null, 2));
    else {
      reports.forEach((r, i) => {
        if (i) write('');
        printReport(r, r.root === '.' ? path.basename(cwd) : r.root, values.all, write);
      });
    }
    if (reports.some((r) => r.findings.some((f) => (f.stage === 'breaks' && !f.automatic) || (values.strict && f.stage === 'changes')))) return 1;
    return reports.some((r) => r.unread.length || ['no-version', 'too-old'].includes(r.problem)) ? 2 : 0;
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    writeError(`bumpdamage: ${error.message}`);
    return 2;
  }
}
