import type { TrackInfo } from '../audio/engine';
import { smartQuotes } from '../audio/metadata';
import { artTint } from './colour';
import { h } from './dom';

const mmss = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * The now-playing block. With cover art it is a record sleeve with the disc peeking out (the disc
 * label is the cover too, turning while the song plays), tinted with the cover's own colour. The
 * hairline under the title doubles as the progress bar when the position is known (Spotify). When the
 * song changes the old title slides up out of its masks and the new one rises in word by word.
 */
export class TrackOverlay {
  readonly el: HTMLElement;
  private art = h('img', { class: 'art', alt: '', decoding: 'async', crossOrigin: 'anonymous' });
  private label = h('img', { class: 'label', alt: '', decoding: 'async', crossOrigin: 'anonymous' });
  private sleeve: HTMLElement;
  private title = h('p', { class: 't' });
  private artist = h('span', { class: 'artist' });
  private album = h('span', { class: 'album' });
  private time = h('span', { class: 'time' });
  private fill = h('span', { class: 'fill' });
  private current = '';
  private artUrl: string | null = null;
  private swapTimer = 0;
  private lastSecond = -1;
  shownAt = -Infinity;

  constructor() {
    this.sleeve = h('div', { class: 'sleeve', hidden: true }, h('span', { class: 'record', 'aria-hidden': 'true' }, this.label), this.art);
    this.el = h('div', { class: 'track gone', 'aria-live': 'polite' },
      this.sleeve,
      h('div', { class: 'text' },
        this.title,
        h('div', { class: 'rule', 'aria-hidden': 'true' }, this.fill),
        h('p', { class: 'meta' }, this.artist, this.album, this.time)));
    this.art.addEventListener('error', () => this.setArt(null));
  }

  get hasTitle(): boolean { return this.current !== ''; }

  show(t: TrackInfo, animate: boolean): void {
    const key = `${t.title}\u0000${t.artist}`;
    const changed = key !== this.current;
    this.current = t.title ? key : '';
    if (!changed) { this.setArt(t.art); return; }
    this.shownAt = performance.now();
    clearTimeout(this.swapTimer);
    const apply = () => {
      const title = smartQuotes(t.title);
      // each word sits in its own mask so the entrance can slide it up, word by word
      this.title.replaceChildren(...title.split(/(\s+)/).filter(Boolean).map((w) => (/^\s+$/.test(w) ? w : h('span', { class: 'w' }, h('span', {}, w)))));
      this.title.querySelectorAll<HTMLElement>('.w').forEach((w, i) => w.style.setProperty('--i', String(i)));
      this.el.dataset.length = title.length <= 16 ? 'short' : title.length <= 30 ? 'medium' : 'long';
      this.artist.textContent = smartQuotes(t.artist);
      this.album.textContent = t.album && t.album !== t.title ? smartQuotes(t.album) : '';
      this.setArt(t.art);
      this.setProgress(null);
      this.el.classList.remove('swap-out');
      if (animate) { this.el.classList.remove('swap-in'); void this.el.offsetWidth; this.el.classList.add('swap-in'); }
    };
    if (animate && this.title.textContent) {
      this.el.classList.add('swap-out');
      this.swapTimer = window.setTimeout(apply, 300);
    } else apply();
  }

  private setArt(url: string | null | undefined): void {
    if (!url) {
      this.artUrl = null;
      this.sleeve.hidden = true;
      this.el.classList.remove('has-art');
      this.el.style.removeProperty('--np-tint');
      return;
    }
    if (this.artUrl !== url) {
      this.artUrl = url;
      this.art.src = this.label.src = url;
      void artTint(url).then((c) => { if (c && this.artUrl === url) this.el.style.setProperty('--np-tint', c); });
    }
    this.sleeve.hidden = false;
    this.el.classList.add('has-art');
  }

  /** `frac` 0..1 turns the hairline into a progress bar; null keeps it a plain rule. */
  setProgress(p: { frac: number; elapsed: number; total: number } | null, playing = true): void {
    this.el.classList.toggle('has-progress', !!p);
    this.el.classList.toggle('paused', !playing);
    if (!p) { this.time.textContent = ''; this.lastSecond = -1; return; }
    this.fill.style.transform = `scaleX(${p.frac.toFixed(4)})`;
    const sec = Math.floor(p.elapsed / 1000);
    if (sec !== this.lastSecond) { this.lastSecond = sec; this.time.textContent = `${mmss(p.elapsed)} / ${mmss(p.total)}`; }
  }

  setVisible(v: boolean): void { this.el.classList.toggle('gone', !v); }

  /** The title breathes with the bass: Bricolage Grotesque's width axis follows the low end. */
  breathe(bass: number, pulse: number): void {
    this.title.style.fontStretch = `${(84 + 16 * Math.min(1, bass * 1.2 + pulse * 0.25)).toFixed(1)}%`;
  }
}
