// A guided demo: one step at a time, a soft spotlight on the part of the screen
// being explained and a short note beside it. Used by the phone app and the shop screen.
//
//   startTour([{ target, text, action?: { label, run }, waitFor?, before? }, ...], { labels, onEnd? })
//     onEnd    optional; runs once when the tour closes (last step done, Skip or Esc)
//     target   CSS selector (or a function returning an element) to point at
//     text     what to say about it
//     action   an optional button that does the thing for the viewer ("say it for me")
//     waitFor  optional () => boolean; when it turns true the tour moves on by itself
//     before   optional () => void, run as the step opens (e.g. switch to the right section)
//     top      true: keep the note at the top of the screen (when the target fills the bottom)
// The page keeps working underneath: taps go through to the real app.

const CSS = `
.tour-ring { position: fixed; z-index: 60; border-radius: 14px; pointer-events: none;
  box-shadow: 0 0 0 3px #7f1d1d, 0 0 0 9999px rgba(24, 24, 27, 0.45);
  transition: top 260ms cubic-bezier(0.22, 1, 0.36, 1), left 260ms cubic-bezier(0.22, 1, 0.36, 1), width 260ms cubic-bezier(0.22, 1, 0.36, 1), height 260ms cubic-bezier(0.22, 1, 0.36, 1); }
.tour-note { position: fixed; z-index: 61; width: min(340px, calc(100vw - 24px)); padding: 14px 16px 12px; border-radius: 14px;
  background: #fff; color: #18181b; box-shadow: 0 12px 32px rgba(24, 24, 27, 0.22); font: inherit; font-size: 15px; line-height: 1.5;
  transition: top 260ms cubic-bezier(0.22, 1, 0.36, 1), left 260ms cubic-bezier(0.22, 1, 0.36, 1); animation: tour-in 220ms cubic-bezier(0.22, 1, 0.36, 1); }
@keyframes tour-in { from { opacity: 0; transform: translateY(6px); } }
.tour-note p { margin: 0 0 12px; }
.tour-note .tour-step { display: block; font-size: 12px; color: #64748b; margin-bottom: 4px; }
.tour-note .tour-buttons { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.tour-note button { min-height: 40px; padding: 0 14px; border-radius: 10px; font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; }
.tour-note .tour-next { border: 0; background: #18181b; color: #fff; }
.tour-note .tour-act { border: 0; background: #7f1d1d; color: #fff; }
.tour-note .tour-skip { border: 0; background: none; color: #64748b; font-weight: 500; margin-left: auto; padding: 0 4px; }
@media (prefers-reduced-motion: reduce) { .tour-ring, .tour-note { transition: none; animation: none; } }
`;

const DEFAULT_LABELS = { next: 'आगे', done: 'समाप्त', skip: 'छोड़ें', of: (a, b) => `${a} / ${b}` };
let active = null;

export function startTour(steps, { labels = DEFAULT_LABELS, onEnd = null } = {}) {
  if (active) active.onEnd = null; // a new tour replacing this one is not its end
  stopTour();
  if (!document.getElementById('tour-css')) {
    const style = document.createElement('style');
    style.id = 'tour-css';
    style.textContent = CSS;
    document.head.append(style);
  }
  const ring = Object.assign(document.createElement('div'), { className: 'tour-ring' });
  const note = Object.assign(document.createElement('div'), { className: 'tour-note' });
  note.setAttribute('role', 'dialog');
  note.setAttribute('aria-live', 'polite');
  document.body.append(ring, note);
  active = { steps, labels, i: -1, ring, note, timer: 0, onEnd };
  go(0);
  // Follow the target as the app redraws and the page scrolls; move on when a step's wait is met.
  active.timer = setInterval(() => {
    if (!active) return;
    const step = active.steps[active.i];
    if (step?.waitFor?.()) go(active.i + 1);
    else place();
  }, 250);
  addEventListener('resize', place);
  addEventListener('keydown', onKey);
}

export function stopTour() {
  if (!active) return;
  clearInterval(active.timer);
  active.ring.remove();
  active.note.remove();
  removeEventListener('resize', place);
  removeEventListener('keydown', onKey);
  const { onEnd } = active;
  active = null;
  onEnd?.();
}

function onKey(e) { if (e.key === 'Escape') stopTour(); }

function go(i) {
  if (!active) return;
  if (i >= active.steps.length) { stopTour(); return; }
  active.i = i;
  const step = active.steps[i];
  step.before?.();
  const { labels } = active;
  const last = i === active.steps.length - 1;
  active.note.innerHTML = `<span class="tour-step">${labels.of(i + 1, active.steps.length)}</span><p></p><div class="tour-buttons"></div>`;
  active.note.querySelector('p').textContent = step.text;
  const row = active.note.querySelector('.tour-buttons');
  if (step.action) row.append(button('tour-act', step.action.label, async () => { await step.action.run(); }));
  if (!step.waitFor) row.append(button('tour-next', last ? labels.done : labels.next, () => go(i + 1)));
  row.append(button('tour-skip', labels.skip, stopTour));
  setTimeout(() => {
    targetOf(step)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    place();
    active?.note.querySelector('button')?.focus({ preventScroll: true });
  }, 60);
}

function button(cls, label, run) {
  const b = Object.assign(document.createElement('button'), { type: 'button', className: cls, textContent: label });
  b.addEventListener('click', run);
  return b;
}

function targetOf(step) {
  const t = typeof step.target === 'function' ? step.target() : document.querySelector(step.target);
  return t && t.getClientRects().length ? t : null;
}

function place() {
  if (!active) return;
  const step = active.steps[active.i];
  const el = step && targetOf(step);
  const { ring, note } = active;
  const vw = innerWidth;
  const vh = innerHeight;
  if (!el) { // nothing to point at: a centred note, no spotlight hole
    Object.assign(ring.style, { top: `${vh / 2}px`, left: `${vw / 2}px`, width: '0px', height: '0px' });
    Object.assign(note.style, { top: `${Math.max(12, vh / 2 - note.offsetHeight / 2)}px`, left: `${Math.max(12, vw / 2 - note.offsetWidth / 2)}px` });
    return;
  }
  let r = el.getBoundingClientRect();
  // The app scrolled the target away (a new line came in): bring it back.
  if (r.bottom < 0 || r.top > vh) { el.scrollIntoView({ block: 'nearest' }); r = el.getBoundingClientRect(); }
  const pad = 6;
  const top = Math.max(4, r.top - pad);
  const height = Math.min(vh - 8, r.bottom + pad) - top;
  Object.assign(ring.style, { top: `${top}px`, left: `${Math.max(4, r.left - pad)}px`, width: `${Math.min(vw - 8, r.width + pad * 2)}px`, height: `${height}px` });
  // The note goes below the target if it fits, else above, else inside the bottom of the screen.
  const h = note.offsetHeight;
  const w = note.offsetWidth;
  let y = r.bottom + 14;
  if (y + h > vh - 8) y = r.top - h - 14;
  if (y < 8) y = vh - h - 12;
  if (step.top) y = 12;
  const x = Math.min(vw - w - 12, Math.max(12, r.left + r.width / 2 - w / 2));
  Object.assign(note.style, { top: `${y}px`, left: `${x}px` });
}
