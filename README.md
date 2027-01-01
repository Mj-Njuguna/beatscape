# beatscape

A free, open-source music visualiser made for desktops and big screens. Put music on, open beatscape on a monitor, TV or projector and let it play.

**Live app:** https://mj-njuguna.github.io/beatscape/

- Eleven scenes: Halo, Ridgelines, Tunnel, Nebula, Kaleido, Spectrum, Swarm, Scope, Lasers, Vinyl (the song's cover as the record label) and Milkdrop (hundreds of classic community presets via [Butterchurn](https://github.com/jberg/butterchurn)).
- Listens to whatever you choose: system or tab audio (Spotify, YouTube…), a microphone, your own audio files, or a built-in demo beat.
- Tune everything: colour palettes (or your own colours), glow, speed, sensitivity, smoothing, beat detection and a sync delay for Bluetooth speakers.
- Saved looks you can export and import as files, automatic scene switching on beats or time, and video clip recording.
- Works with a keyboard or a TV remote: every control is reachable with the arrow keys, Enter and Back.
- Installable as an app (PWA) and works offline after the first visit.

## Privacy

beatscape has no accounts, no analytics and no server. Audio is analysed in your browser and never leaves your device. Settings, saved looks and where you left off (so a reload brings you back to the same screen) are kept in your browser's local storage only.

The optional Spotify connection (see below) talks directly from your browser to Spotify using your own Spotify app. Its sign-in token is stored only in your browser, and **Disconnect** removes it.

## Staying in time

beatscape listens for the kick, snare and hats separately, on a short, fast analysis so hits stay sharp, and runs a beat clock that locks onto the song's tempo within a few seconds (the controls show it, for example **122 BPM**). Locked, beats land on the grid even through soft passages and breakdowns, scenes move with each drum, and automatic scene changes wait for the downbeat.

For your own files and the demo, beatscape holds the visuals back by the delay your speakers report, so they land with what you hear. Bluetooth speakers and TVs can add more than the browser knows about: raise **Tune → Sync delay** until the visuals hit on the beat.

## Spotify and song names

- **Your own files:** title, artist, album and cover art are read from the file's tags (MP3 and FLAC), falling back to a tidied file name.
- **Spotify:** connect it from the start screen (**Connect Spotify**) or from **Tune → Spotify**:
  1. Create a free app at [developer.spotify.com](https://developer.spotify.com/dashboard) and choose *Web API*.
  2. Add the Redirect URI shown in the form (for the live app, `https://mj-njuguna.github.io/beatscape/`).
  3. Paste the app's Client ID and press **Connect Spotify**. After signing in you land straight on the visuals.

  **Follow Spotify** then drives the visuals from Spotify playing on any of your devices (a phone, a speaker, another computer), with the song, its cover, progress and the device's name. No audio reaches the browser in this mode, so the beat is generated to follow play, pause and song changes; Spotify only shares per-song beat data with apps created before November 2024, and beatscape uses it when it is available. For visuals that match the beat exactly, use **Use a microphone** near the speaker: the song names still come from Spotify.

  Move the mouse to see a small card at the top right. **Pin** it to keep it on screen when the controls hide, full screen included. Click it for a full now-playing view with a clock; double-click that view (or press its minimise button, or Back) to shrink it again.

## Using it

1. Open the app and pick an audio source.
   - **Capture system audio** (Chrome or Edge on a computer): choose a screen or tab and turn on *Share audio*.
   - **Use a microphone**: works with any speaker or TV in the room.
   - **Play your own files**: choose files or drop them anywhere on the page.
2. Move the mouse or press a key to show the controls. Open **Tune** to change the look.
3. Press **F** for full screen.

| Key | Action |
| --- | --- |
| ← → | Previous or next scene (when controls are hidden) |
| Enter, ↑ ↓ | Show controls |
| 1 to 5 | Pick a source (on the start screen) |
| 1 to 9, 0 | Jump to a scene |
| [ ] | Previous or next Milkdrop preset |
| C | Next colours |
| R | Surprise me |
| Space | Play or pause |
| F | Full screen |
| T | Open or close Tune |
| H | Hide or show controls |
| Esc or Back | Close, then hide controls |
| Home | Back to the start screen |

## Development

Requires Node.js 20 or newer.

```bash
npm install
npm run dev          # local dev server at http://127.0.0.1:5173/beatscape/
npm run check        # lint, type check, unit tests and production build
npx playwright install chromium
npm run e2e          # browser smoke tests against a production build
```

The app is plain TypeScript with Vite and no UI framework. Scenes live in `src/scenes/` and each one is a small class with `resize`, `render` and `dispose`; add yours to `src/scenes/registry.ts`.

## Licence

[MIT](LICENSE). Fonts: Bricolage Grotesque and Atkinson Hyperlegible (SIL Open Font License). Milkdrop rendering by Butterchurn (MIT).
