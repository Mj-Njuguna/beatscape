/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';

// Content-Security-Policy for production builds only (the dev server needs inline HMR scripts).
// 'unsafe-eval' is required by the Milkdrop engine, which compiles preset equations at runtime.
const csp: Plugin = {
  name: 'beatscape-csp',
  apply: 'build',
  transformIndexHtml(html) {
    const policy = [
      "default-src 'self'",
      "script-src 'self' 'unsafe-eval'",
      "style-src 'self' 'unsafe-inline'",
      // Spotify is only contacted when the person connects it (song names while capturing system audio)
      "img-src 'self' data: blob: https://i.scdn.co https://*.scdn.co https://*.spotifycdn.com",
      "media-src 'self' blob:",
      "font-src 'self'",
      "connect-src 'self' https://accounts.spotify.com https://api.spotify.com",
      "worker-src 'self'",
      "manifest-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
    ].join('; ');
    return html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`);
  },
};

export default defineConfig({
  base: process.env.BEATSCAPE_BASE ?? '/beatscape/',
  plugins: [csp],
  // Spotify only redirects to loopback IPs (not "localhost"), and on Windows "localhost" may bind to IPv6 only
  server: { host: '127.0.0.1', port: 5173 },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 4000,
    // fonts stay files: the CSP allows fonts from 'self' only, not data: URLs
    assetsInlineLimit: (file) => (/\.(woff2?|ttf|otf)$/.test(file) ? false : undefined),
  },
  test: {
    environment: 'happy-dom',
    include: ['tests/**/*.test.ts'],
  },
});
