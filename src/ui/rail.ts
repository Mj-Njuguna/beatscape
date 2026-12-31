import type { SourceKind } from '../audio/engine';
import { SCENES } from '../scenes/registry';
import { h } from './dom';

const SOURCE_LABEL: Record<SourceKind, string> = { system: 'System audio', mic: 'Microphone', file: 'Your files', demo: 'Demo beat' };

export interface RailActions {
  chooseScene(id: string): void;
  changeSource(): void;
  openTune(): void;
  toggleFullscreen(): void;
  togglePlay(): void;
  next(): void;
  previous(): void;
}

/** The console rail along the bottom edge: source, scenes, transport and settings. */
export class Rail {
  readonly el: HTMLElement;
  private sourceBtn: HTMLButtonElement;
  private sceneBtns = new Map<string, HTMLButtonElement>();
  private caption: HTMLElement;
  private transport: HTMLElement;
  private playBtn: HTMLButtonElement;
  private skipBtns: HTMLButtonElement[];
  private activeId = '';

  constructor(a: RailActions) {
    this.sourceBtn = h('button', { class: 'chip', on: { click: () => a.changeSource() }, title: 'Change what beatscape listens to' },
      h('span', { class: 'dot', 'aria-hidden': 'true' }), 'No source');
    this.caption = h('p', { class: 'caption', 'aria-live': 'polite' });
    const scenes = h('div', { class: 'scenes', role: 'group', 'aria-label': 'Scenes' });
    for (const s of SCENES) {
      const b = h('button', {
        class: 'scene-btn', 'aria-pressed': 'false', 'data-scene': s.id,
        on: { click: () => a.chooseScene(s.id), focus: () => this.setCaption(s.id), blur: () => this.setCaption(this.activeId) },
      }, h('span', { class: 'gel', 'aria-hidden': 'true' }), s.name);
      b.style.setProperty('--g1', s.gel[0]);
      b.style.setProperty('--g2', s.gel[1]);
      this.sceneBtns.set(s.id, b);
      scenes.append(b);
    }
    this.playBtn = h('button', { class: 'chip icon', on: { click: () => a.togglePlay() }, 'aria-label': 'Pause' }, 'Pause');
    this.skipBtns = [
      h('button', { class: 'chip icon', on: { click: () => a.previous() }, 'aria-label': 'Previous track' }, 'Previous'),
      h('button', { class: 'chip icon', on: { click: () => a.next() }, 'aria-label': 'Next track' }, 'Next'),
    ];
    this.transport = h('div', { class: 'group', hidden: true }, this.skipBtns[0], this.playBtn, this.skipBtns[1]);
    this.el = h('nav', { class: 'rail chrome', 'aria-label': 'Controls' },
      this.caption,
      scenes,
      h('div', { class: 'group left' }, this.sourceBtn, this.transport),
      h('div', { class: 'group right' },
        h('button', { class: 'chip', on: { click: () => a.openTune() }, 'data-action': 'tune' }, 'Tune'),
        h('button', { class: 'chip', on: { click: () => a.toggleFullscreen() } }, 'Full screen')),
    );
  }

  private setCaption(id: string): void {
    const s = SCENES.find((x) => x.id === id);
    this.caption.textContent = s ? `${s.name}: ${s.blurb}` : '';
  }

  setActive(id: string): void {
    this.activeId = id;
    this.sceneBtns.forEach((b, k) => b.setAttribute('aria-pressed', String(k === id)));
    if (!this.el.contains(document.activeElement)) this.setCaption(id);
  }

  setSource(kind: SourceKind | null): void {
    this.sourceBtn.lastChild!.textContent = kind ? SOURCE_LABEL[kind] : 'No source';
    this.transport.hidden = kind !== 'file' && kind !== 'demo';
    this.skipBtns.forEach((b) => (b.hidden = kind !== 'file'));
  }

  setPaused(paused: boolean): void {
    this.playBtn.textContent = paused ? 'Play' : 'Pause';
    this.playBtn.setAttribute('aria-label', paused ? 'Play' : 'Pause');
  }

  focusActiveScene(): void { this.sceneBtns.get(this.activeId)?.focus(); }
}
