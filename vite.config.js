import { defineConfig } from 'vite';

// Content Security Policy für die gebaute Seite (nicht für den Entwicklungsserver): Skripte nur von hier,
// Verbindungen nur zur eigenen Supabase, Bilder auch von Google (Profilbilder), Ton aus dem Speicher (blob:).
const SUPABASE = 'supabase.preview.horizoncrew.de';
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://*.googleusercontent.com",
  "media-src 'self' data: blob: mediastream:",
  "font-src 'self' data:",
  `connect-src 'self' https://${SUPABASE} wss://${SUPABASE}`,
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

const csp = {
  name: 'csp',
  apply: 'build',
  transformIndexHtml: (html) => html.replace('<head>', `<head>\n  <meta http-equiv="Content-Security-Policy" content="${CSP}" />\n  <meta name="referrer" content="strict-origin-when-cross-origin" />`),
};

export default defineConfig({
  base: '/',
  plugins: [csp],
  build: { target: 'es2020' },
  server: { host: true },
});
