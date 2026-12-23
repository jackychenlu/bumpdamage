import { compareVersions, parseVersion } from './version.js';

const list = (value) => (Array.isArray(value) ? value : value === undefined ? [] : [value]);

/**
 * What a rule means for the way from one version to another.
 *
 *   removed:    first version without it, or where it no longer compiles  -> 'breaks'
 *   changed:    same code, other result                                   -> 'changes'
 *   deprecated: still works, on its way out                               -> 'deprecated'
 *
 * `until` is the version that brought the old behavior back.
 */
export function stageBetween(rule, from, to) {
  const crossed = (v) => v !== undefined && compareVersions(from, v) < 0 && compareVersions(to, v) >= 0;
  if (rule.until && compareVersions(to, rule.until) >= 0) return null;
  if (crossed(rule.removed)) return { stage: 'breaks', since: rule.removed };
  const changed = list(rule.changed).find(crossed);
  if (changed) return { stage: 'changes', since: changed };
  if (crossed(rule.deprecated)) return { stage: 'deprecated', since: rule.deprecated, removed: rule.removed };
  return null;
}

function argumentsMatch(args, wanted) {
  return wanted.every((want) => {
    const arg = args[want.index];
    if (!arg) return Boolean(want.absent);
    return !want.absent && (!want.kind || list(want.kind).includes(arg.kind)) && (!want.matches || new RegExp(want.matches).test(arg.value));
  });
}

/** @returns {'sure' | 'likely' | null} */
export function matchFact(matcher, fact, types) {
  switch (fact.kind) {
    case 'member': {
      if (matcher.member === undefined || !list(matcher.member).includes(fact.name)) return null;
      if (matcher.called !== undefined && matcher.called !== Boolean(fact.args)) return null;
      if (matcher.written && !fact.write) return null;
      if (matcher.args && !(fact.args && argumentsMatch(fact.args, matcher.args))) return null;
      if (matcher.after && !new RegExp(matcher.after).test(fact.after)) return null;
      if (!fact.owner) return matcher.loose ? 'likely' : null;
      if (!list(matcher.on).some((t) => types.isA(fact.owner, t))) return matcher.loose && types.isOpen(fact.owner) ? 'likely' : null;
      if (matcher.notOn?.some((t) => types.isA(fact.owner, t))) return null;
      return fact.sure ? 'sure' : 'likely';
    }
    case 'define':
      return matcher.define !== undefined && list(matcher.define).includes(fact.name) && list(matcher.on).some((t) => types.isA(fact.owner, t)) && (matcher.returns === undefined || matcher.returns === fact.returns) ? 'sure' : null;
    case 'type':
    case 'extends':
      return matcher.type !== undefined && list(matcher.type).includes(fact.name) && !types.isProject(fact.name) && (matcher.generic === undefined || matcher.generic === Boolean(fact.generic)) && (!matcher.madeFrom || new RegExp(matcher.madeFrom).test(fact.madeFrom ?? '')) ? 'sure' : null;
    case 'using':
      return matcher.using !== undefined && list(matcher.using).some((n) => fact.name === n || fact.name.startsWith(`${n}.`)) ? 'sure' : null;
    case 'symbol':
      return matcher.symbol !== undefined && list(matcher.symbol).includes(fact.name) ? 'sure' : null;
    case 'attribute':
      return matcher.attribute !== undefined && list(matcher.attribute).includes(fact.name) && (!matcher.target || list(matcher.target).includes(fact.target)) ? 'sure' : null;
    case 'text':
      return matcher.text !== undefined && new RegExp(matcher.text).test(fact.text) ? 'sure' : null;
    case 'file':
      return matcher.file !== undefined && new RegExp(matcher.file).test(fact.name) && (!matcher.content || new RegExp(matcher.content).test(fact.content())) ? 'sure' : null;
    case 'package': {
      if (matcher.package === undefined || matcher.package !== fact.name) return null;
      return !matcher.below || (fact.version && compareVersions(fact.version.join('.'), matcher.below) < 0) ? 'sure' : null;
    }
    case 'object': {
      if (matcher.object === undefined || !fact.type || !list(matcher.object).some((t) => types.isA(fact.type, t))) return null;
      // A rule that only asks for the class is about where the object is made, not about every scene that uses it.
      if (fact.partial && !matcher.has && !matcher.lacks) return null;
      const value = (name) => fact.props.get(name)?.value;
      if (Object.entries(matcher.has ?? {}).some(([name, want]) => value(name) === undefined || (want !== true && !new RegExp(want).test(value(name))))) return null;
      // An instance of another scene only stores what differs, so a missing value says nothing.
      if (matcher.lacks && (fact.partial || list(matcher.lacks).some((name) => value(name) !== undefined))) return null;
      if (matcher.parent && !types.isA(fact.parentType ?? '', matcher.parent)) return null;
      if (matcher.parentOf && !fact.childTypes?.some((t) => types.isA(t, matcher.parentOf))) return null;
      return 'sure';
    }
    default:
      return null;
  }
}

/** Settings are asked for by name, not found one by one, because a missing one can matter too. `input/*` means any of them. */
export function matchSetting(matcher, settings) {
  if (matcher.setting.endsWith('*')) {
    const prefix = matcher.setting.slice(0, -1);
    for (const name of settings.keys()) {
      const entry = name.startsWith(prefix) && matchSetting({ ...matcher, setting: name }, settings);
      if (entry) return entry;
    }
    return null;
  }
  const entry = settings.get(matcher.setting);
  if (!entry) return null;
  if (matcher.matches && !new RegExp(matcher.matches).test(entry.value)) return null;
  if (matcher.below) {
    const version = parseVersion(entry.value);
    if (!version || version[0] === 0 || compareVersions(entry.value, matcher.below) >= 0) return null;
  }
  return entry;
}
