// Branded share images (og:image), made once after every build.
//
// src/layouts/Base.astro puts one marker per page:
//   <meta name="hype-og" content="<slug>" data-src="/_astro/<the page photo, 1200x630>.jpg" data-title="<share title>">
// and points og:image / twitter:image at /og/<slug>.jpg. After the build this step reads every built page, makes
// /og/<slug>.jpg from the page's own photo (a dark gradient for contrast, the HYPE wordmark, a red bar, the title in the
// display font) and removes the marker from the page. Title text only: no prices or claims go in the image.
// A page whose image can't be made fails the build, so a share link never points at a missing file.
import sharp from 'sharp';
import { readFile, writeFile, mkdir, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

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

async function htmlFiles(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await htmlFiles(p)));
    else if (e.name.endsWith('.html')) out.push(p);
  }
  return out;
}

async function wordmark(root) {
  // HYPE's wordmark (src/assets/logo.svg, viewBox 2681 x 248), white, 440 px wide.
  const svg = (await readFile(join(root, 'src/assets/logo.svg'), 'utf8'))
    .replace(/fill="currentColor"/g, 'fill="#ffffff"')
    .replace('<svg ', '<svg width="440" height="41" ');
  return sharp(Buffer.from(svg)).png().toBuffer();
}

async function titleImage(text, fontfile) {
  for (const size of SIZES) {
    const buf = await sharp({
      text: {
        text: `<span foreground="#ffffff" letter_spacing="-512">${pango(text.toUpperCase())}</span>`,
        font: `Barlow Condensed SemiBold Italic ${size}`,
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
  const base = sharp(photoPath).resize(W, H, { fit: 'cover' }).composite(layers);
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
        const fontfile = join(root, 'node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-600-italic.woff');
        await stat(fontfile);
        const logo = await wordmark(root);
        await mkdir(join(out, 'og'), { recursive: true });
        const made = new Map();   // slug -> title, so two pages never fight over one file
        for (const f of await htmlFiles(out)) {
          const html = await readFile(f, 'utf8');
          const m = html.match(MARK);
          if (!m) continue;
          const [tag, slug, src, rawTitle] = m;
          const title = unesc(rawTitle);
          if (!/^[a-z0-9-]+$/.test(slug)) throw new Error(`og image: bad slug "${slug}" in ${f}`);
          if (made.has(slug) && made.get(slug) !== title) throw new Error(`og image: two titles for /og/${slug}.jpg`);
          if (!made.has(slug)) {
            const img = await makeImage({ photoPath: join(out, unesc(src)), title, logo, fontfile });
            await writeFile(join(out, 'og', `${slug}.jpg`), img);
            made.set(slug, title);
          }
          await writeFile(f, html.replace(tag, ''));
        }
        logger.info(`made ${made.size} share images in /og/`);
      },
    },
  };
}
