// Branded share images (og:image), made once after every build.
//
// src/layouts/Base.astro puts one marker per page:
//   <meta name="hype-og" content="<slug>" data-src="/_astro/<the page photo, 1200x630>.jpg" data-title="<share title>">
// and points og:image / twitter:image at /og/<slug>.jpg. After the build this step reads every built page, makes
// /og/<slug>.jpg from the page's own photo (a dark gradient for contrast, the HYPE wordmark, a red bar, the title in the
// display font) and removes the marker from the page. Title text only: no prices or claims go in the image.
// A page whose image can't be made fails the build, so a share link never points at a missing file.
import sharp from 'sharp';
import { readFile, writeFile, mkdir, readdir, mkdtemp, rm } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { inflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
// The day this build used for page content (HYPE_BUILD_DATE if set), recorded so the live manifest check can tell
// which date a build was made with (CTO, 2026-12-17).
import { BUILD_DAY } from '../src/lib/build-date.mjs';

const W = 1200, H = 630, PAD = 64;
const MAX_BYTES = 300 * 1024;
const MARK = /<meta name="hype-og" content="([^"]*)" data-src="([^"]*)" data-title="([^"]*)"\s*\/?>/;
const ACCENT = '#c8102e';
// Title sizes tried in order; the first that fits in three lines wins.
const SIZES = [104, 92, 80, 68, 58];
const TITLE_MAX_H = 300;

const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&amp;/g, '&');
const pango = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const TEXT_EXT = ['.html', '.css', '.js', '.mjs', '.json', '.xml', '.txt', '.webmanifest', '.svg'];
const SAFE_TO_DELETE = /^\/_astro\/[^/]+\.(jpe?g|webp|png)$/;

async function filesWith(dir, exts) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await filesWith(p, exts)));
    else if (exts.some((x) => e.name.endsWith(x))) out.push(p);
  }
  return out;
}
const htmlFiles = (dir) => filesWith(dir, ['.html']);

async function wordmark(root) {
  // HYPE's wordmark (src/assets/logo.svg, viewBox 2681 x 248), white, 440 px wide.
  const svg = (await readFile(join(root, 'src/assets/logo.svg'), 'utf8'))
    .replace(/fill="currentColor"/g, 'fill="#ffffff"')
    .replace('<svg ', '<svg width="440" height="41" ');
  return sharp(Buffer.from(svg)).png().toBuffer();
}

// The display font. libvips' font loader does not read .woff, so the site's own fontsource file is unpacked into a
// plain TrueType file (WOFF 1.0 is the same tables, each zlib-compressed) and that file is handed to sharp.
// The file names its family "Barlow Condensed SemiBold" (style "Italic"); the comma tells Pango where the family ends.
const FONT = 'Barlow Condensed SemiBold, Italic';
export function woffToTtf(woff) {
  if (woff.toString('latin1', 0, 4) !== 'wOFF') throw new Error('og image: the display font is not a WOFF 1.0 file');
  const flavor = woff.readUInt32BE(4), n = woff.readUInt16BE(12);
  const tables = [];
  for (let i = 0; i < n; i++) {
    const o = 44 + 20 * i;
    const [tag, off, comp, orig, sum] = [0, 4, 8, 12, 16].map((k) => woff.readUInt32BE(o + k));
    const raw = woff.subarray(off, off + comp);
    const data = comp < orig ? inflateSync(raw) : raw;
    if (data.length !== orig) throw new Error('og image: a font table did not unpack to its stated size');
    tables.push({ tag, sum, data });
  }
  const log = Math.floor(Math.log2(n)), range = 2 ** log * 16;
  const head = Buffer.alloc(12 + 16 * n);
  head.writeUInt32BE(flavor, 0); head.writeUInt16BE(n, 4); head.writeUInt16BE(range, 6); head.writeUInt16BE(log, 8); head.writeUInt16BE(n * 16 - range, 10);
  const parts = [head];
  let at = head.length;
  tables.forEach((t, i) => {
    const o = 12 + 16 * i;
    head.writeUInt32BE(t.tag, o); head.writeUInt32BE(t.sum, o + 4); head.writeUInt32BE(at, o + 8); head.writeUInt32BE(t.data.length, o + 12);
    const pad = (4 - (t.data.length % 4)) % 4;
    parts.push(t.data, Buffer.alloc(pad));
    at += t.data.length + pad;
  });
  return Buffer.concat(parts);
}

// Fails the build if the display font did not load: Pango then quietly falls back to a wide sans, which is what a
// title in an unknown family looks like too. Barlow Condensed is far narrower, so the same word must come out narrower.
export async function checkFont(fontfile) {
  const width = async (font, file) => (await sharp({ text: { text: 'HYPE ATHLETICS MEMBERSHIP', font: `${font} 100`, rgba: true, ...(file ? { fontfile: file } : {}) } }).png().toBuffer()
    .then((b) => sharp(b).metadata())).width;
  // The fallback is measured first, before our file is registered with the font loader.
  const fallback = await width('HypeNoSuchFont Italic'), ours = await width(FONT, fontfile);
  if (!(ours < fallback * 0.85)) throw new Error(`og image: the display font did not load (${ours} px wide vs ${fallback} px for the fallback)`);
}

async function titleImage(text, fontfile) {
  for (const size of SIZES) {
    const buf = await sharp({
      text: {
        text: `<span foreground="#ffffff" letter_spacing="-512">${pango(text.toUpperCase())}</span>`,
        font: `${FONT} ${size}`,
        fontfile, width: W - PAD * 2, rgba: true, wrap: 'word',
      },
    }).png().toBuffer();
    const { height } = await sharp(buf).metadata();
    if (height <= TITLE_MAX_H || size === SIZES[SIZES.length - 1]) return { buf, height };
  }
}

function shade(titleTop) {
  // Dark from the bottom (behind the title) and a lighter band at the top (behind the wordmark).
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
  <defs>
    <linearGradient id="b" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#0a0a0a" stop-opacity=".55"/>
      <stop offset=".35" stop-color="#0a0a0a" stop-opacity=".25"/>
      <stop offset=".6" stop-color="#0a0a0a" stop-opacity=".7"/>
      <stop offset="1" stop-color="#0a0a0a" stop-opacity=".94"/>
    </linearGradient>
    <linearGradient id="l" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#0a0a0a" stop-opacity=".45"/>
      <stop offset=".7" stop-color="#0a0a0a" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#b)"/>
  <rect width="${W}" height="${H}" fill="url(#l)"/>
  <rect x="${PAD}" y="${titleTop - 30}" width="72" height="8" fill="${ACCENT}"/>
</svg>`);
}

async function makeImage({ photoPath, title, logo, fontfile }) {
  const t = await titleImage(title, fontfile);
  const titleTop = H - PAD - t.height;
  const layers = [
    { input: shade(titleTop), top: 0, left: 0 },
    { input: logo, top: PAD, left: PAD },
    { input: t.buf, top: titleTop, left: PAD },
  ];
  // No photo (the HYPE logo card, src/lib/share-logo.mjs): the same layers on a plain near-black background.
  const ground = photoPath ? sharp(photoPath).resize(W, H, { fit: 'cover' })
    : sharp({ create: { width: W, height: H, channels: 3, background: '#0a0a0a' } });
  const base = ground.composite(layers);
  let out = await base.clone().jpeg({ quality: 80, mozjpeg: true }).toBuffer();
  if (out.length > MAX_BYTES) out = await base.clone().jpeg({ quality: 66, mozjpeg: true }).toBuffer();
  return out;
}

export default function ogImages() {
  let root;
  return {
    name: 'hype-og-images',
    hooks: {
      'astro:config:done': ({ config }) => { root = fileURLToPath(config.root); },
      'astro:build:done': async ({ dir, logger }) => {
        const out = fileURLToPath(dir);
        const woff = await readFile(join(root, 'node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-600-italic.woff'));
        const fontDir = await mkdtemp(join(tmpdir(), 'hype-og-'));
        try {
        const fontfile = join(fontDir, 'BarlowCondensed-SemiBoldItalic.ttf');
        await writeFile(fontfile, woffToTtf(woff));
        await checkFont(fontfile);
        const logo = await wordmark(root);
        await mkdir(join(out, 'og'), { recursive: true });
        const made = new Map();   // slug -> title, so two pages never fight over one file
        const sources = new Set();
        // Which photo each page's share image was made from, for the built-site tests (tests/build-home.test.mjs):
        // page path -> { slug, key }, the key being the photo's file name before its hash. Written outside dist.
        const record = {};
        const pages = await htmlFiles(out);
        for (const f of pages) {
          const html = await readFile(f, 'utf8');
          const m = html.match(MARK);
          if (!m) {
            // A marker this pass can't read (Astro changed its attribute output) must stop the build, not ship.
            if (html.includes('name="hype-og"')) throw new Error(`og image: unreadable hype-og marker in ${f}`);
            continue;
          }
          const [tag, slug, src, rawTitle] = m;
          // An empty data-src is the HYPE logo card (no photo); recorded as key 'logo'.
          if (src) sources.add(unesc(src));
          const title = unesc(rawTitle);
          if (!/^[a-z0-9-]+$/.test(slug)) throw new Error(`og image: bad slug "${slug}" in ${f}`);
          record[relative(out, f).split(sep).join('/')] = { slug, key: src ? (unesc(src).split('/').pop() || '').split('.')[0] : 'logo' };
          if (made.has(slug) && made.get(slug) !== title) throw new Error(`og image: two titles for /og/${slug}.jpg`);
          if (!made.has(slug)) {
            const img = await makeImage({ photoPath: src ? join(out, unesc(src)) : null, title, logo, fontfile });
            await writeFile(join(out, 'og', `${slug}.jpg`), img);
            made.set(slug, title);
          }
          const next = html.replace(tag, '');
          if (next.includes('name="hype-og"')) throw new Error(`og image: a second hype-og marker in ${f}`);
          await writeFile(f, next);
        }
        await mkdir(join(root, '.astro'), { recursive: true });
        await writeFile(join(root, '.astro', 'og-sources.json'), JSON.stringify({ dist: out, buildDate: BUILD_DAY, pages: record }, null, 1) + '\n');
        // The plain 1200x630 photos were only inputs: delete each one nothing in dist links (CTO). Only a plain
        // /_astro/<file>.<image type> path is ever deleted, and every text file that could link it is searched.
        const texts = await Promise.all((await filesWith(out, TEXT_EXT)).map((f) => readFile(f, 'utf8')));
        let removed = 0;
        for (const src of sources) {
          if (!SAFE_TO_DELETE.test(src)) continue;
          if (texts.some((t) => t.includes(src))) continue;
          await rm(join(out, src));
          removed++;
        }
        logger.info(`made ${made.size} share images in /og/, removed ${removed} unused source photos`);
        } finally {
          await rm(fontDir, { recursive: true, force: true });
        }
      },
    },
  };
}
