// Changes the Android app makes to its own copy of the website (www), never to
// the bolkhata folder itself. refresh-web.mjs applies them after each copy.
//
// Each change names the exact text it replaces. If the website's code moves on
// and that text is no longer there exactly once, the refresh stops with a
// message instead of building an app with a half-applied change.

// The four changes this list used to hold (a question about a known customer is a
// balance question; "sold" and "mile" are never sound-alike items; UPI is kept on
// payments and on saved entries) are now in the website itself, so the copy needs none.
export const CHANGES = [];

// Applies every change to the copy in `dir`. Returns what was done; throws if
// a change no longer fits the website's code.
export async function applyChanges(dir, { readFile, writeFile }) {
  const done = [];
  for (const c of CHANGES) {
    const path = `${dir}/${c.file}`;
    const text = await readFile(path, 'utf8');
    const count = text.split(c.find).length - 1;
    if (count !== 1) {
      throw new Error(`${c.file}: expected the text to change once, found it ${count} times. `
        + `The website's code has changed; update android-changes.mjs. (${c.why})`);
    }
    await writeFile(path, text.replace(c.find, c.replace));
    done.push(`${c.file}: ${c.why}`);
  }
  return done;
}
