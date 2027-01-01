import { smartQuotes } from '../audio/metadata';
import type { NowPlaying } from '../audio/spotify';
import { artTint } from './colour';
import { h } from './dom';
import { magnetic } from './motion';

const mmss = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

const RING = 2 * Math.PI * 22; // circumference of the card's progress ring (r = 22 in a 48 box)
const REVEAL_MS = 900;

function words(el: HTMLElement, text: string): void {
  el.replaceChildren(...text.split(/(\s+)/).filter(Boolean).map((w, i) => {
    if (/^\s+$/.test(w)) return w;
    const inner = h('span', {}, w);
    inner.style.setProperty('--i', String(i / 2));
    return h('span', { class: 'w' }, inner);
  }));
}

/**
 * Spotify's now playing, in two sizes. A compact card sits top right while the controls are showing;
 * clicking it grows the full view out of its cover: large art with the record peeking out, the song,
 * its progress and a clock whose colon ticks with the beat. Double-click the view, or press its
 * minimise button (or Back), to shrink it back.
 */
// a pushpin; pinned, it leans upright and fills with the cover's colour
const PIN_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path class="head" d="M9 3h6l-1 6 3 3v2H7v-2l3-3z"/><path d="M12 14v7"/></svg>';

// previous, play/pause (two shapes that swap) and next
const ICONS = {
  previous: '<svg viewBox="0 0 24 24"><path d="M6 5h2v14H6zM20 5v14L9.5 12z"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="M16 5h2v14h-2zM4 5v14l10.5-7z"/></svg>',
  toggle: '<svg viewBox="0 0 24 24"><path class="play" d="M7 4.5v15L19.5 12z"/><g class="pause"><path d="M6.5 5h4v14h-4zM13.5 5h4v14h-4z"/></g></svg>',
};
export type Transport = 'previous' | 'toggle' | 'next';

export class NowPlayingUI {
  /** a transport button was pressed */
  onControl: (action: Transport) => void = () => {};
  private toggles: HTMLButtonElement[] = [];
  /** the compact card: a button that opens the full view, and a pin that keeps the card on screen */
  readonly card: HTMLElement;
  /** called when the card is pinned or unpinned */
  onPin: (pinned: boolean) => void = () => {};
  private openBtn: HTMLButtonElement;
  private pinBtn: HTMLButtonElement;
  readonly stage: HTMLElement;
  /** called when the full view opens or closes */
  onToggle: (open: boolean) => void = () => {};

  private np: NowPlaying | null = null;
  private syncedAt = 0;
  private key = '';
  private cardCover = h('img', { class: 'np-cover', alt: '', decoding: 'async', crossOrigin: 'anonymous' });
  private cardTitle = h('span', { class: 'np-title' });
  private cardArtist = h('span', { class: 'np-artist' });
  private ring: SVGCircleElement;
  private bigArt = h('img', { class: 'np-art', alt: '', decoding: 'async', crossOrigin: 'anonymous' });
  private labelArt = h('img', { class: 'np-label', alt: '', decoding: 'async', crossOrigin: 'anonymous' });
  private state = h('span', {});
  private title = h('h2', { class: 'np-song' });
  private artist = h('p', { class: 'np-by' });
  private album = h('p', { class: 'np-album' });
  private fill = h('span', { class: 'np-fill' });
  private elapsed = h('span', { class: 'np-time' });
  private length = h('span', { class: 'np-time' });
  private hh = h('span', {});
  private mm = h('span', {});
  private period = h('span', { class: 'np-period' });
  private colon = h('span', { class: 'np-colon' }, ':');
  private date = h('p', { class: 'np-date' });
  private minBtn: HTMLButtonElement;
  private clockTimer = 0;
  private closeTimer = 0;
  private lastSecond = -1;
  private clockFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
  private dateFmt = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' });

  constructor() {
    const disc = h('span', { class: 'np-disc', 'aria-hidden': 'true' }, this.cardCover);
    disc.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 48 48"><circle class="ring-bg" cx="24" cy="24" r="22"/><circle class="bar" cx="24" cy="24" r="22"/></svg>');
    this.ring = disc.querySelector('circle.bar')!;
    this.ring.style.strokeDasharray = String(RING);
    this.openBtn = h('button', { class: 'np-open', on: { click: () => this.open() } },
      disc,
      h('span', { class: 'np-text' }, this.cardTitle, this.cardArtist));
    this.pinBtn = h('button', { class: 'np-pin', 'aria-pressed': 'false', 'aria-label': 'Pin to the screen', title: 'Pin: keep this on screen, even in full screen', on: { click: () => this.setPinned(!this.pinned, true) } });
    this.pinBtn.innerHTML = PIN_ICON; // static markup, no user data
    this.card = h('div', { class: 'np-card', hidden: true }, this.openBtn, this.transport('np-mini'), this.pinBtn);
    magnetic(this.card, 0.12, 16);

    this.minBtn = h('button', { class: 'round np-min', 'aria-label': 'Minimise now playing', on: { click: () => this.close() } },
      h('span', { class: 'disc', 'aria-hidden': 'true' }), h('span', { class: 'minus', 'aria-hidden': 'true' }, h('span', {}), h('span', {})));
    magnetic(this.minBtn, 0.35);
    this.stage = h('div', { class: 'np-stage', role: 'dialog', 'aria-label': 'Now playing', 'aria-hidden': 'true', inert: true, on: { dblclick: (e) => { if (!(e.target as Element).closest('button')) this.close(); } } },
      h('div', { class: 'np-wash', 'aria-hidden': 'true' }),
      h('div', { class: 'np-inner' },
        h('header', { class: 'np-top' },
          h('div', {},
            h('p', { class: 'np-clock' }, this.hh, this.colon, this.mm, this.period),
            this.date),
          this.minBtn),
        h('div', { class: 'np-feature' },
          h('div', { class: 'np-sleeve' }, h('span', { class: 'np-vinyl', 'aria-hidden': 'true' }, this.labelArt), this.bigArt),
          h('div', { class: 'np-info' },
            h('p', { class: 'np-state' }, h('span', { class: 'dot', 'aria-hidden': 'true' }), this.state),
            this.title,
            h('div', { class: 'np-credits' }, this.artist, this.album),
            h('div', { class: 'np-progress' }, this.elapsed, h('span', { class: 'np-bar', 'aria-hidden': 'true' }, this.fill), this.length),
            this.transport('np-big'))),
        h('p', { class: 'np-hint' }, 'Double-click anywhere to shrink this view.')));
  }

  get pinned(): boolean { return this.card.classList.contains('pinned'); }

  /** Pinned, the card stays on screen when the controls hide (full screen included). */
  setPinned(pinned: boolean, fromUser = false): void {
    this.card.classList.toggle('pinned', pinned);
    this.pinBtn.setAttribute('aria-pressed', String(pinned));
    this.pinBtn.setAttribute('aria-label', pinned ? 'Unpin from the screen' : 'Pin to the screen');
    this.pinBtn.title = pinned ? 'Unpin: hide this with the other controls' : 'Pin: keep this on screen, even in full screen';
    if (fromUser) this.onPin(pinned);
  }

  focusCard(): void { this.openBtn.focus({ preventScroll: true }); }

  /** previous, play/pause and next, in the card's compact size or the full view's large one */
  private transport(kind: 'np-mini' | 'np-big'): HTMLElement {
    const btn = (action: Transport, label: string) => {
      const b = h('button', { class: `np-ctl ${action}`, 'aria-label': label, title: label, 'data-action': action, on: { click: () => this.onControl(action) } });
      if (kind === 'np-big' && action === 'toggle') b.append(h('span', { class: 'disc', 'aria-hidden': 'true' }));
      b.insertAdjacentHTML('beforeend', ICONS[action]); // static markup, no user data
      b.querySelector('svg')!.setAttribute('aria-hidden', 'true');
      if (action === 'toggle') this.toggles.push(b);
      if (kind === 'np-big') magnetic(b, 0.3);
      return b;
    };
    return h('div', { class: `np-transport ${kind}`, role: 'group', 'aria-label': 'Playback' },
      btn('previous', 'Previous song'), btn('toggle', 'Pause'), btn('next', 'Next song'));
  }

  /** Play/pause state on every control, the spinning records and the status line. */
  showPlaying(playing: boolean): void {
    if (this.np) this.np.playing = playing;
    this.stage.classList.toggle('paused', !playing);
    this.card.classList.toggle('paused', !playing);
    for (const b of this.toggles) { b.setAttribute('aria-label', playing ? 'Pause' : 'Play'); b.title = playing ? 'Pause' : 'Play'; }
    if (this.np) {
      const where = this.np.device || 'Spotify';
      this.state.textContent = playing ? `Playing on ${where}` : `Paused on ${where}`;
    }
  }

  /** Hides the controls when Spotify will not allow them (no Premium). */
  setControlsAllowed(allowed: boolean): void {
    this.card.classList.toggle('no-controls', !allowed);
    this.stage.classList.toggle('no-controls', !allowed);
  }

  /** Changing play state locally moves the clock too: keep progress honest until Spotify answers. */
  syncPosition(): void {
    const p = this.progress();
    if (this.np && p) { this.np.progressMs = p.elapsed; this.syncedAt = performance.now(); }
  }

  get isOpen(): boolean { return this.stage.classList.contains('open'); }
  get hasSong(): boolean { return this.np !== null; }
  get paused(): boolean { return !this.np?.playing; }

  /** New answer from Spotify (or null when nothing is playing / not connected). */
  update(np: NowPlaying | null): void {
    this.np = np;
    this.syncedAt = performance.now();
    if (!np) {
      this.key = '';
      this.card.hidden = true;
      if (this.isOpen) this.close();
      return;
    }
    this.showPlaying(np.playing);
    const key = `${np.title}\u0000${np.artist}`;
    if (key === this.key) return;
    this.key = key;
    const title = smartQuotes(np.title), artist = smartQuotes(np.artist);
    this.card.hidden = false;
    this.openBtn.setAttribute('aria-label', `Now playing: ${title} by ${artist}. Open the full view`);
    this.cardTitle.textContent = title;
    this.cardArtist.textContent = artist;
    words(this.title, title);
    this.stage.dataset.length = title.length <= 18 ? 'short' : title.length <= 34 ? 'medium' : 'long';
    this.artist.textContent = artist;
    this.album.textContent = np.album && np.album !== np.title ? smartQuotes(np.album) : '';
    for (const [img, url] of [[this.cardCover, np.art], [this.labelArt, np.art], [this.bigArt, np.artLarge ?? np.art]] as const) {
      img.hidden = !url;
      if (url) img.src = url; else img.removeAttribute('src');
    }
    // the cover's own colour tints the ring, the progress and the glow behind the art
    if (np.art) void artTint(np.art).then((c) => { if (c && this.key === key) { this.card.style.setProperty('--np-tint', c); this.stage.style.setProperty('--np-tint', c); } });
    if (this.isOpen) this.replay();
  }

  /** Where the song is now, interpolated between Spotify's answers. */
  progress(): { frac: number; elapsed: number; total: number } | null {
    const np = this.np;
    if (!np || !np.durationMs) return null;
    const elapsed = Math.min(np.durationMs, np.progressMs + (np.playing ? performance.now() - this.syncedAt : 0));
    return { frac: elapsed / np.durationMs, elapsed, total: np.durationMs };
  }

  /** Shows the card with the rest of the controls. */
  setCardShown(shown: boolean): void {
    this.card.classList.toggle('shown', shown && !!this.np && !this.isOpen);
  }

  open(): void {
    if (!this.np || this.isOpen) return;
    clearTimeout(this.closeTimer);
    // grow out of the card's cover
    const r = this.card.querySelector('.np-disc')!.getBoundingClientRect();
    this.stage.style.setProperty('--ox', `${r.left + r.width / 2}px`);
    this.stage.style.setProperty('--oy', `${r.top + r.height / 2}px`);
    this.stage.classList.add('open');
    this.stage.inert = false;
    this.stage.removeAttribute('aria-hidden');
    this.card.classList.remove('shown');
    this.replay();
    this.tickClock();
    this.clockTimer = window.setInterval(() => this.tickClock(), 1000);
    this.minBtn.focus({ preventScroll: true });
    this.onToggle(true);
  }

  close(): void {
    if (!this.isOpen) return;
    const hadFocus = this.stage.contains(document.activeElement);
    this.stage.classList.remove('open');
    this.stage.inert = true;
    this.stage.setAttribute('aria-hidden', 'true');
    clearInterval(this.clockTimer);
    this.closeTimer = window.setTimeout(() => this.stage.classList.remove('intro'), REVEAL_MS);
    if (hadFocus) (document.activeElement as HTMLElement).blur();
    window.getSelection()?.removeAllRanges(); // a double-click selects a word; drop it
    this.onToggle(false);
  }

  /** Per-frame: progress, and the clock's colon ticking on the beat. */
  frame(pulse: number): void {
    const p = this.progress();
    if (this.card.classList.contains('shown') || this.isOpen) {
      this.ring.style.strokeDashoffset = String(RING * (1 - (p?.frac ?? 0)));
    }
    if (!this.isOpen) return;
    this.colon.style.opacity = (0.35 + 0.65 * Math.min(1, pulse * 1.4)).toFixed(2);
    this.fill.style.transform = `scaleX(${(p?.frac ?? 0).toFixed(4)})`;
    const sec = p ? Math.floor(p.elapsed / 1000) : -1;
    if (sec !== this.lastSecond) {
      this.lastSecond = sec;
      this.elapsed.textContent = p ? mmss(p.elapsed) : '';
      this.length.textContent = p ? mmss(p.total) : '';
    }
  }

  /** restarts the entrance so a new song rises in */
  private replay(): void {
    this.stage.classList.remove('intro');
    void this.stage.offsetWidth;
    this.stage.classList.add('intro');
  }

  private tickClock(): void {
    const now = new Date();
    const parts = this.clockFmt.formatToParts(now);
    const get = (t: string) => parts.find((x) => x.type === t)?.value ?? '';
    this.hh.textContent = get('hour');
    this.mm.textContent = get('minute');
    this.period.textContent = get('dayPeriod');
    this.date.textContent = this.dateFmt.format(now);
  }
}
