// What is playing right now, shared with scenes that use it (Vinyl shows the cover as its label).
// In memory only; never stored or sent anywhere.

export interface NowInfo {
  title: string;
  artist: string;
  art: string | null;
}

let current: NowInfo | null = null;

export const nowPlaying = {
  get(): NowInfo | null { return current; },
  set(info: NowInfo | null): void { current = info; },
};
