// Erzeugt die PNG-Symbole aus public/icons/icon.svg (npm run icons).
import sharp from 'sharp';
import { readFile } from 'node:fs/promises';
const svg = await readFile(new URL('../public/icons/icon.svg', import.meta.url));
const out = (n) => new URL(`../public/icons/${n}`, import.meta.url).pathname;
await sharp(svg, { density: 384 }).resize(192, 192).png().toFile(out('icon-192.png'));
await sharp(svg, { density: 384 }).resize(512, 512).png().toFile(out('icon-512.png'));
// maskierbar: Motiv kleiner auf vollflächigem Grund, damit runde Masken nichts abschneiden
const inner = await sharp(svg, { density: 384 }).resize(380, 380).png().toBuffer();
await sharp({ create: { width: 512, height: 512, channels: 4, background: '#0b0716' } })
  .composite([{ input: inner, gravity: 'center' }]).png().toFile(out('icon-512-maskable.png'));
console.log('Symbole erzeugt');
