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

const INTERACTIVE = 'a, button, input, label, select, [role="button"]';

/**
 * A small dot that trails the mouse and swells over anything clickable. It sits on top of the
 * native cursor (never replaces it) and hides with the rest of the chrome when idle.
 */
export function cursorDot(): void {
  if (!richMotion()) return;
  const dot = h('div', { class: 'cursor', 'aria-hidden': 'true' });
  document.body.append(dot);
  let tx = 0, ty = 0, x = 0, y = 0, raf = 0, last = 0;
  const step = (t: number) => {
    const dt = last ? Math.min(0.05, (t - last) / 1000) : 1 / 60;
    last = t;
    const k = 1 - Math.exp(-dt * 16);
    x += (tx - x) * k;
    y += (ty - y) * k;
    dot.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    if (Math.abs(tx - x) + Math.abs(ty - y) > 0.3) raf = requestAnimationFrame(step);
    else { raf = 0; last = 0; }
  };
  window.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    tx = e.clientX; ty = e.clientY;
    if (!dot.classList.contains('on')) { x = tx; y = ty; }
    dot.classList.add('on');
    const target = e.target instanceof Element ? e.target : null;
    dot.classList.toggle('hover', !!target?.closest(INTERACTIVE));
    if (!raf) raf = requestAnimationFrame(step);
  }, { passive: true });
  document.documentElement.addEventListener('pointerleave', () => dot.classList.remove('on'));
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
