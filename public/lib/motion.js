// Motion helpers shared by the phone app and the shop screen.
// Every effect answers something that happened (a sale saved, money arrived);
// with "reduce motion" on, values change at once and nothing moves.

export const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// Money figures roll from the old value to the new one. The page re-renders often,
// so the current value lives here, keyed by name, and each frame finds the element again.
const shown = new Map();
const frames = new Map();
const settle = new Map();

export function countUp(root, format) {
  root.querySelectorAll('[data-count]').forEach((el) => {
    const key = el.dataset.count;
    const to = Number(el.dataset.value) || 0;
    const from = shown.has(key) ? shown.get(key) : to; // first sight: no roll
    cancelAnimationFrame(frames.get(key));
    clearTimeout(settle.get(key));
    // A page in the background gets no animation frames: show the real figure at once.
    if (from === to || reduced() || document.hidden) { shown.set(key, to); el.textContent = format(to); return; }
    el.textContent = format(from);
    const start = performance.now();
    const ms = 350;
    const step = (now) => {
      const p = Math.min(1, (now - start) / ms);
      const eased = 1 - (1 - p) ** 3;
      // Whole rupees while rolling; the exact paise only at the end.
      const v = p < 1 ? Math.round((from + (to - from) * eased) / 100) * 100 : to;
      shown.set(key, v);
      const node = root.querySelector(`[data-count="${key}"]`);
      if (node) node.textContent = format(v);
      if (p < 1) frames.set(key, requestAnimationFrame(step));
      else frames.delete(key);
    };
    frames.set(key, requestAnimationFrame(step));
    // If frames stop (the app went to the background mid-roll), the figure still lands on the truth.
    settle.set(key, setTimeout(() => {
      cancelAnimationFrame(frames.get(key));
      shown.set(key, to);
      const node = root.querySelector(`[data-count="${key}"]`);
      if (node) node.textContent = format(to);
    }, ms + 200));
  });
}

// New entries: remember when each id first appeared, so an entry keeps its
// arrival animation even if the list is redrawn half-way through it.
export function freshness(windowMs = 2200) {
  let known = null;
  const born = new Map();
  return {
    // Call once per render with every current id.
    // Returns the ids that are new since the last call.
    see(ids) {
      const now = Date.now();
      const added = [];
      if (known) for (const id of ids) if (!known.has(id) && !born.has(id)) { born.set(id, now); added.push(id); }
      known = new Set(ids);
      for (const [id, at] of born) if (now - at > windowMs) born.delete(id);
      return added;
    },
    // '' for old entries; otherwise a class and a style that continue the animation.
    attrs(id) {
      if (!born.has(id) || reduced()) return { cls: '', style: '' };
      return { cls: ' fresh', style: ` style="--age:${Date.now() - born.get(id)}ms"` };
    },
  };
}

// Swap a view with the browser's view transition where it exists (Chrome, Android WebView).
export function swap(update, direction = 0) {
  if (!document.startViewTransition || reduced()) { update(); return; }
  document.documentElement.dataset.dir = direction > 0 ? 'fwd' : direction < 0 ? 'back' : 'none';
  const t = document.startViewTransition(update);
  // A newer transition (a quick second tap) skips this one: expected, not an error.
  t.ready?.catch(() => {});
  t.finished?.catch(() => {});
}
