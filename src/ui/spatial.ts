// Arrow-key focus movement so every control works with a TV remote's D-pad.

export type Direction = 'up' | 'down' | 'left' | 'right';

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

export function focusables(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => {
    if (el.closest('[hidden], [inert]')) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  });
}

/** Picks the nearest focusable element in a direction. Pure so it can be unit-tested. */
export function pickNext(from: DOMRect, candidates: { rect: DOMRect }[], dir: Direction): number {
  const fx = from.left + from.width / 2, fy = from.top + from.height / 2;
  let best = -1, bestScore = Infinity;
  candidates.forEach(({ rect }, i) => {
    const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
    const dx = cx - fx, dy = cy - fy;
    let primary: number, secondary: number;
    switch (dir) {
      case 'right': if (rect.left < from.right - 4 && dx <= 4) return; primary = dx; secondary = Math.abs(dy); break;
      case 'left': if (rect.right > from.left + 4 && dx >= -4) return; primary = -dx; secondary = Math.abs(dy); break;
      case 'down': if (rect.top < from.bottom - 4 && dy <= 4) return; primary = dy; secondary = Math.abs(dx); break;
      case 'up': if (rect.bottom > from.top + 4 && dy >= -4) return; primary = -dy; secondary = Math.abs(dx); break;
    }
    if (primary <= 0) return;
    const score = primary + secondary * 2.5;
    if (score < bestScore) { bestScore = score; best = i; }
  });
  return best;
}

/** Moves focus within `root`. Returns true when focus moved (or was placed for the first time). */
export function moveFocus(root: ParentNode, dir: Direction): boolean {
  const all = focusables(root);
  if (!all.length) return false;
  const current = document.activeElement as HTMLElement | null;
  if (!current || !all.includes(current)) {
    all[0].focus();
    return true;
  }
  const others = all.filter((el) => el !== current).map((el) => ({ el, rect: el.getBoundingClientRect() }));
  const i = pickNext(current.getBoundingClientRect(), others, dir);
  if (i < 0) return false;
  others[i].el.focus();
  others[i].el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  return true;
}

export function keyToDirection(e: KeyboardEvent): Direction | null {
  switch (e.key) {
    case 'ArrowUp': return 'up';
    case 'ArrowDown': return 'down';
    case 'ArrowLeft': return 'left';
    case 'ArrowRight': return 'right';
    default: return null;
  }
}

/** Back/return buttons on TV remotes (Tizen 10009, webOS 461) and browsers. */
export function isBackKey(e: KeyboardEvent): boolean {
  return e.key === 'Escape' || e.key === 'GoBack' || e.key === 'BrowserBack' || e.keyCode === 10009 || e.keyCode === 461;
}

export function isTyping(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLInputElement) return !['range', 'checkbox', 'radio', 'button', 'color'].includes(el.type);
  return el instanceof HTMLTextAreaElement || (el as HTMLElement).isContentEditable;
}
