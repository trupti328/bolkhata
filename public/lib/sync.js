// Two copies of one khata (this phone and Google Drive) made into one. Pure, tested in Node.
//
// It works because the khata is append-only: entries are never edited or deleted (a
// correction is a new entry), so the union of both copies' entries loses nothing.
// Customers and items can change (a new price, a phone number): for those, the copy
// saved later wins. Each linked device makes ids with its own tag (ledger.js nextId),
// so entries added on two phones at the same time never collide.

export function newIdTag() {
  return Math.random().toString(36).slice(2, 5).replace(/[^a-z0-9]/g, 'x').padEnd(3, 'x');
}

const savedAt = (s) => (s?.savedAt ? Date.parse(s.savedAt) || 0 : 0);
const byAt = (a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function unionById(mine, theirs, theirsWins) {
  const out = new Map(mine.map((x) => [x.id, x]));
  for (const x of theirs) if (!out.has(x.id) || theirsWins) out.set(x.id, x);
  return [...out.values()];
}

// local: this device's khata. remote: the copy on Drive (or null).
// -> { state, changed } where changed means the local khata gained something.
export function mergeKhata(local, remote) {
  if (!remote || !Array.isArray(remote.entries)) return { state: local, changed: false };
  const theirsNewer = savedAt(remote) > savedAt(local);
  const entries = unionById(local.entries, remote.entries, false).sort(byAt);
  const state = {
    ...local,
    seq: Math.max(local.seq || 0, remote.seq || 0),
    customers: unionById(local.customers, remote.customers, theirsNewer),
    items: unionById(local.items, remote.items, theirsNewer),
    entries,
    savedAt: new Date(Math.max(savedAt(local), savedAt(remote))).toISOString(),
  };
  const changed = entries.length !== local.entries.length
    || JSON.stringify(state.customers) !== JSON.stringify(local.customers)
    || JSON.stringify(state.items) !== JSON.stringify(local.items);
  return { state: changed ? state : local, changed };
}

// Does the Drive copy have anything this one lacks? (Then it must be uploaded again.)
export function remoteIsBehind(merged, remote) {
  if (!remote) return true;
  const have = new Set(remote.entries.map((e) => e.id));
  return merged.entries.some((e) => !have.has(e.id))
    || JSON.stringify(merged.customers) !== JSON.stringify(remote.customers)
    || JSON.stringify(merged.items) !== JSON.stringify(remote.items);
}
