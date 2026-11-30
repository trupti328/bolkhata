// Reading the khata saved on the phone. Pure: no browser code, so every case is tested in Node.
//
// The rule: never overwrite a khata we cannot read. The old code replaced anything
// unreadable with the sample shop, which would have wiped every shop the day the
// data format changed.

export const STATE_VERSION = 1;

// raw: the saved text, or null if nothing is saved.
//   { kind: 'empty' }               first open on this phone
//   { kind: 'ok', state }           a khata this version understands
//   { kind: 'newer', version }      saved by a newer BolKhata (an old offline copy is running)
//   { kind: 'damaged' }             not a khata we can read
export function readSaved(raw, version = STATE_VERSION) {
  if (raw === null || raw === undefined) return { kind: 'empty' };
  let saved;
  try {
    saved = JSON.parse(raw);
  } catch {
    return { kind: 'damaged' };
  }
  if (!saved || typeof saved !== 'object' || !Array.isArray(saved.entries)) return { kind: 'damaged' };
  if (saved.version === version) return { kind: 'ok', state: saved };
  if (Number.isInteger(saved.version) && saved.version > version) return { kind: 'newer', version: saved.version };
  // There are no older versions yet. When version 2 comes, upgrade version 1 here instead.
  return { kind: 'damaged' };
}
