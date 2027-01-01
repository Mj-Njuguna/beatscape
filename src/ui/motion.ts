import { h } from './dom';

/** Pointer-driven effects only make sense with a mouse and motion allowed. */
function richMotion(): boolean {
  return matchMedia('(pointer: fine)').matches && !matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * A label that rolls on hover or focus: the word slides up and out while its twin slides in from
 * below. The twin is hidden from assistive tech, so the accessible name stays the plain text.
 */
export function roll(text: string): HTMLSpanElement {
  return h('span', { class: 'roll' }, h('span', {}, text), h('span', { 'aria-hidden': 'true' }, text));
}

export function setRoll(el: Element | null, text: string): void {
  el?.querySelectorAll(':scope > span').forEach((s) => (s.textContent = text));
}

/** Changes a rolling label with motion: the old word exits upward, the new one rises in from below. */
export function rollTo(el: Element | null, text: string): void {
  const spans = el?.querySelectorAll<HTMLElement>(':scope > span');
  const a = spans?.[0];
  if (!a || a.textContent === text) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { setRoll(el!, text); return; }
  const out = a.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-105%)' }], { duration: 180, easing: 'cubic-bezier(0.55, 0, 1, 0.45)', fill: 'forwards' });
  out.onfinish = () => {
    setRoll(el!, text);
    a.animate([{ transform: 'translateY(105%)' }, { transform: 'translateY(0)' }], { duration: 480, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
    out.cancel();
  };
}

interface Pull { el: HTMLElement; strength: number; reach: number; on: boolean }
const pulls = new Set<Pull>();

/**
 * Makes an element lean toward a nearby pointer and spring back when it leaves. The resting
 * position comes from layout offsets (which ignore `translate`), so the pull never feeds back on
 * itself. Only with a fine pointer and motion allowed.
 */
export function magnetic(el: HTMLElement, strength = 0.3, reach = 28): void {
  if (!richMotion()) return;
  if (!pulls.size) window.addEventListener('pointermove', onPointer, { passive: true });
  pulls.add({ el, strength, reach, on: false });
}

function onPointer(e: PointerEvent): void {
  for (const p of pulls) {
    const parent = p.el.offsetParent as HTMLElement | null;
    if (!parent) { release(p); continue; }
    const box = parent.getBoundingClientRect();
    const left = box.left + parent.clientLeft + p.el.offsetLeft - parent.scrollLeft;
    const top = box.top + parent.clientTop + p.el.offsetTop - parent.scrollTop;
    const w = p.el.offsetWidth;
    const hgt = p.el.offsetHeight;
    const near = w > 0 && e.clientX > left - p.reach && e.clientX < left + w + p.reach && e.clientY > top - p.reach && e.clientY < top + hgt + p.reach;
    if (!near) { release(p); continue; }
    p.on = true;
    p.el.style.setProperty('--mag-d', '350ms');
    p.el.style.setProperty('--mag-e', 'var(--ease-out-expo)');
    p.el.style.translate = `${((e.clientX - (left + w / 2)) * p.strength).toFixed(1)}px ${((e.clientY - (top + hgt / 2)) * p.strength).toFixed(1)}px`;
  }
}

function release(p: Pull): void {
  if (!p.on) return;
  p.on = false;
  p.el.style.removeProperty('--mag-d');
  p.el.style.removeProperty('--mag-e');
  p.el.style.translate = '';
}

const COUNT = ['One', 'Two', 'Three', 'Four'];
/** Milliseconds: the first count lingers, the rest land on the beat, a short hold, then the lift. */
export const COUNT_IN = { first: 560, step: 250, hold: 160, exit: 900 } as const;
const COUNTED_KEY = 'beatscape.counted';

/**
 * A drummer's count-in on a slate panel, once per browser session, which then lifts away on a
 * curved edge. Decorative: hidden from assistive tech, lets clicks through, and skipped under
 * reduced motion. Returns when (ms from now) the lift starts, or 0 when it was skipped.
 */
export function countIn(): number {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return 0;
  try {
    if (sessionStorage.getItem(COUNTED_KEY)) return 0;
    sessionStorage.setItem(COUNTED_KEY, '1');
  } catch { /* storage blocked: count in every time */ }

  const word = h('span', {}, COUNT[0]);
  const panel = h('div', { class: 'preloader', 'aria-hidden': 'true' }, h('p', {}, h('span', { class: 'dot' }), word));
  document.body.append(panel);
  const beat = (i: number) => {
    word.textContent = COUNT[i];
    const dot = panel.querySelector('.dot');
    dot?.replaceWith(h('span', { class: 'dot' })); // restarts the tick
  };
  COUNT.slice(1).forEach((_, i) => window.setTimeout(() => beat(i + 1), COUNT_IN.first + COUNT_IN.step * i));
  const lift = COUNT_IN.first + COUNT_IN.step * (COUNT.length - 1) + COUNT_IN.hold;
  window.setTimeout(() => panel.classList.add('lift'), lift);
  window.setTimeout(() => panel.remove(), lift + COUNT_IN.exit + 100);
  return lift;
}
