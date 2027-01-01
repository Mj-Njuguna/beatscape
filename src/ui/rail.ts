import type { SourceKind } from '../audio/engine';
import { SCENES, sceneKey } from '../scenes/registry';
import { h } from './dom';
import { magnetic, roll, rollTo, setRoll } from './motion';

// four corner brackets; each swings half a turn so "expand" becomes "collapse"
const FS_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><g><path d="M3 9V3h6"/></g><g><path d="M15 3h6v6"/></g><g><path d="M21 15v6h-6"/></g><g><path d="M9 21H3v-6"/></g></svg>';

const SOURCE_LABEL: Record<SourceKind, string> = { system: 'System audio', mic: 'Microphone', file: 'Your files', demo: 'Demo beat', spotify: 'Spotify' };

// a house whose roof lifts a little on hover
const HOME_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path class="roof" d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v9.5h13V10"/><path d="M10 19.5v-5h4v5"/></svg>';

export interface RailActions {
  /** back to the start screen (the music keeps playing) */
  home(): void;
  chooseScene(id: string): void;
  changeSource(): void;
  openTune(): void;
  toggleFullscreen(): void;
  togglePlay(): void;
  next(): void;
  previous(): void;
}

function chip(label: string, onClick: () => void, extra: Record<string, unknown> = {}, ...lead: Node[]): HTMLButtonElement {
  const b = h('button', { class: 'chip', on: { click: onClick }, ...extra }, ...lead, roll(label));
  magnetic(b, 0.3);
  return b;
}

/** The console rail along the bottom edge: source, scenes (numbered by their keys), transport and Tune. */
export class Rail {
  readonly el: HTMLElement;
  private sourceBtn: HTMLButtonElement;
  private sourceDot = h('span', { class: 'dot', 'aria-hidden': 'true' });
  private sceneBtns = new Map<string, HTMLButtonElement>();
  private caption: HTMLElement;
  private transport: HTMLElement;
  private playBtn: HTMLButtonElement;
  private skipBtns: HTMLButtonElement[];
  private activeId = '';
  private fsBtn: HTMLButtonElement;
  private tempo = h('span', { class: 'tempo', hidden: true, title: 'The tempo beatscape has locked onto' }, h('span', { class: 'beat-light', 'aria-hidden': 'true' }), h('span', { class: 'bpm' }));
  private tempoBpm: number | null = null;

  constructor(a: RailActions) {
    this.sourceBtn = chip('No source', () => a.changeSource(), { title: 'Change what beatscape listens to' }, this.sourceDot);
    this.caption = h('p', { class: 'caption', 'aria-live': 'polite' });
    const scenes = h('div', { class: 'scenes', role: 'group', 'aria-label': 'Scenes' });
    SCENES.forEach((s, i) => {
      const b = h('button', {
        class: 'scene-btn', 'aria-pressed': 'false', 'data-scene': s.id,
        on: { click: () => a.chooseScene(s.id), focus: () => this.setCaption(s.id), blur: () => this.setCaption(this.activeId) },
      },
      h('span', { class: 'key', 'aria-hidden': 'true' }, sceneKey(i) ?? ''),
      h('span', { class: 'name' }, roll(s.name), h('span', { class: 'mark', 'aria-hidden': 'true' })));
      b.style.setProperty('--g1', s.gel[0]);
      b.style.setProperty('--g2', s.gel[1]);
      magnetic(b, 0.2, 12);
      this.sceneBtns.set(s.id, b);
      scenes.append(b);
    });
    this.playBtn = chip('Pause', () => a.togglePlay(), { 'aria-label': 'Pause' });
    this.skipBtns = [
      chip('Previous', () => a.previous(), { 'aria-label': 'Previous track' }),
      chip('Next', () => a.next(), { 'aria-label': 'Next track' }),
    ];
    const homeIcon = h('span', { class: 'home-icon', 'aria-hidden': 'true' });
    homeIcon.innerHTML = HOME_ICON; // static markup, no user data
    const home = chip('Home', () => a.home(), { 'data-action': 'home', title: 'Back to the start screen. The music keeps playing.' }, homeIcon);
    this.transport = h('div', { class: 'group', hidden: true }, this.skipBtns[0], this.playBtn, this.skipBtns[1]);
    const icon = h('span', { class: 'fs-icon', 'aria-hidden': 'true' });
    icon.innerHTML = FS_ICON; // static markup, no user data
    this.fsBtn = chip('Full screen', () => a.toggleFullscreen(), { 'data-fs': 'off' }, icon);
    const tune = chip('Tune', () => a.openTune(), { 'data-action': 'tune' }, h('span', { class: 'disc', 'aria-hidden': 'true' }));
    tune.classList.add('primary');
    this.el = h('nav', { class: 'rail chrome', 'aria-label': 'Controls' },
      this.caption,
      scenes,
      h('div', { class: 'group left' }, home, this.sourceBtn, this.tempo, this.transport),
      h('div', { class: 'group right' }, this.fsBtn, tune),
    );
  }

  private setCaption(id: string): void {
    const s = SCENES.find((x) => x.id === id);
    this.caption.replaceChildren(...(s ? [h('b', {}, s.name), ` ${s.blurb}`] : []));
  }

  setActive(id: string): void {
    this.activeId = id;
    this.sceneBtns.forEach((b, k) => b.setAttribute('aria-pressed', String(k === id)));
    if (!this.el.contains(document.activeElement)) this.setCaption(id);
  }

  setSource(kind: SourceKind | null): void {
    setRoll(this.sourceBtn.querySelector('.roll'), kind ? SOURCE_LABEL[kind] : 'No source');
    this.sourceBtn.classList.toggle('is-live', kind !== null);
    this.transport.hidden = kind !== 'file' && kind !== 'demo';
    this.skipBtns.forEach((b) => (b.hidden = kind !== 'file'));
  }

  setPaused(paused: boolean): void {
    setRoll(this.playBtn.querySelector('.roll'), paused ? 'Play' : 'Pause');
    this.playBtn.setAttribute('aria-label', paused ? 'Play' : 'Pause');
  }

  /** The full-screen button follows the real state (F key, Esc, the browser's own controls). */
  setFullscreen(on: boolean): void {
    if (this.fsBtn.dataset.fs === (on ? 'on' : 'off')) return;
    this.fsBtn.dataset.fs = on ? 'on' : 'off';
    rollTo(this.fsBtn.querySelector('.roll'), on ? 'Exit full screen' : 'Full screen');
  }

  /** Shows the locked tempo, with a light that flashes on each tracked beat. */
  setTempo(bpm: number | null, beat: boolean): void {
    if (bpm !== this.tempoBpm) {
      this.tempoBpm = bpm;
      this.tempo.hidden = bpm === null;
      this.tempo.querySelector('.bpm')!.textContent = bpm === null ? '' : `${bpm} BPM`;
    }
    if (beat && bpm !== null) {
      const light = this.tempo.querySelector('.beat-light')!;
      light.classList.remove('flash');
      void (light as HTMLElement).offsetWidth;
      light.classList.add('flash');
    }
  }

  /** The live dot on the source button swells on the beat, like a level light. */
  pulse(amount: number): void {
    this.sourceDot.style.scale = (1 + Math.min(1, amount) * 0.7).toFixed(2);
  }

  focusActiveScene(): void { this.sceneBtns.get(this.activeId)?.focus(); }
}
