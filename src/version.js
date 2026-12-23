/** Engine versions: `4.3`, `4.3.1`, `2022.3.76f1`, `6000.0.87f1`. */

/** @returns {[number, number, number] | null} */
export function parseVersion(text) {
  const m = /^\s*v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(String(text ?? ''));
  if (!m) return null;
  let [major, minor, patch] = [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)];
  // People say Unity 6.3, the editor says 6000.3.
  if (major === 6 && m[2] !== undefined) major = 6000;
  return [major, minor, patch];
}

/** Compares major and minor only. Rules are written per release line. */
export function compareVersions(a, b) {
  const [x, y] = [parseVersion(a), parseVersion(b)];
  if (!x || !y) throw new Error(`Not a version: ${x ? b : a}`);
  return x[0] - y[0] || x[1] - y[1];
}

export const line = (version) => parseVersion(version).slice(0, 2).join('.');
