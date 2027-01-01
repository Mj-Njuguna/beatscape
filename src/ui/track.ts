import type { TrackInfo } from '../audio/engine';
import { smartQuotes } from '../audio/metadata';
import { h } from './dom';

/**
 * The now-playing block: cover art, title and artist/album. When the song changes the old title lifts
 * up out of its masks and the new one rises in word by word — the one orchestrated moment on the stage.
 */
export class TrackOverlay {
  readonly el: HTMLElement;
  private art = h('img', { class: 'art', alt: '', hidden: true, decoding: 'async' });
  private title = h('p', { class: 't' });
  private artist = h('span', { class: 'artist' });
  private album = h('span', { class: 'album' });
  private current = '';
  private swapTimer = 0;
  shownAt = -Infinity;

  constructor() {
    this.el = h('div', { class: 'track gone', 'aria-live': 'polite' },
      this.art,
      h('div', { class: 'text' }, this.title, h('p', { class: 'meta' }, this.artist, this.album)));
    this.art.addEventListener('error', () => (this.art.hidden = true));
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
      this.el.classList.remove('swap-out');
      if (animate) { this.el.classList.remove('swap-in'); void this.el.offsetWidth; this.el.classList.add('swap-in'); }
    };
    if (animate && this.title.textContent) {
      this.el.classList.add('swap-out');
      this.swapTimer = window.setTimeout(apply, 300);
    } else apply();
  }

  private setArt(url: string | null | undefined): void {
    if (!url) { this.art.hidden = true; this.art.removeAttribute('src'); return; }
    if (this.art.getAttribute('src') !== url) this.art.src = url;
    this.art.hidden = false;
  }

  setVisible(v: boolean): void { this.el.classList.toggle('gone', !v); }

  /** The title breathes with the bass: Bricolage Grotesque's width axis follows the low end. */
  breathe(bass: number, pulse: number): void {
    this.title.style.fontStretch = `${(84 + 16 * Math.min(1, bass * 1.2 + pulse * 0.25)).toFixed(1)}%`;
  }
}
