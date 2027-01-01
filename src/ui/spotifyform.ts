import * as spotify from '../audio/spotify';
import type { SettingsStore } from '../state/settings';
import { h } from './dom';

/**
 * The steps and Client ID field for connecting Spotify, shared by the start screen and Tune.
 * Connecting leaves for Spotify's sign-in page and comes back to beatscape.
 */
export function spotifyConnectForm(store: SettingsStore, notify: (message: string) => void): HTMLElement {
  const id = h('input', { type: 'text', class: 'text-input', value: store.value.spotifyClientId, placeholder: 'Spotify Client ID', maxLength: 32, spellcheck: false, autocomplete: 'off', 'aria-label': 'Spotify Client ID' });
  const go = async () => {
    try {
      store.update({ spotifyClientId: id.value.trim() });
      store.flush();
      await spotify.connect(id.value);
    } catch (e) { notify(e instanceof Error ? e.message : 'Could not connect to Spotify.'); }
  };
  id.addEventListener('keydown', (e) => { if (e.key === 'Enter') void go(); });
  return h('div', { class: 'spotify-form' },
    h('ol', { class: 'steps' },
      h('li', {}, 'Create a free app at ', h('a', { href: 'https://developer.spotify.com/dashboard', target: '_blank', rel: 'noopener' }, 'developer.spotify.com'), ' (choose Web API).'),
      h('li', {}, 'Add this Redirect URI to it: ', h('code', {}, spotify.redirectUri())),
      h('li', {}, 'Paste the app’s Client ID below and connect.')),
    h('div', { class: 'inline' }, id, h('button', { class: 'btn primary', 'data-key': 'spotify-on', on: { click: () => void go() } }, 'Connect Spotify')));
}

/** Connects straight away when a Client ID is already saved; returns false when one is needed. */
export async function connectWithSaved(store: SettingsStore): Promise<boolean> {
  const saved = store.value.spotifyClientId;
  if (!spotify.validClientId(saved)) return false;
  await spotify.connect(saved);
  return true;
}
