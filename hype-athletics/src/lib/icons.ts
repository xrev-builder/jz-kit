// Site icons, made at build time by the endpoints in src/pages (favicon.ico, favicon.svg, apple-touch-icon.png,
// icon-192.png, icon-512.png). One source: HYPE's official HA mark, from HYPE's own brand files
// ("HYPE HA Logo in red gradient-01.png", 788 x 788, in the client folder's brand/dropbox-2026-12-04/files), copied to
// src/assets/brand/hype-ha-mark.png. It sits on a white tile so its black outline reads on dark and light tabs.
// To use a different official file, replace that PNG: every icon follows.
import sharp from 'sharp';
import { join } from 'node:path';

const MARK = join(process.cwd(), 'src/assets/brand/hype-ha-mark.png');

// A size x size PNG. square: no rounded corners and no alpha channel at all (Apple's home-screen icon).
export async function iconPng(size: number, opts: { square?: boolean } = {}): Promise<Buffer> {
  const r = opts.square ? 0 : Math.round(size * 0.2);
  const tile = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${r}" fill="#ffffff"/></svg>`);
  const inner = Math.round(size * (size <= 48 ? 0.94 : opts.square ? 0.8 : 0.84));
  const mark = await sharp(MARK).trim().resize(inner, inner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  const off = Math.round((size - inner) / 2);
  const out = await sharp(tile).composite([{ input: mark, top: off, left: off }]).png().toBuffer();
  return opts.square ? sharp(out).flatten({ background: '#ffffff' }).removeAlpha().png().toBuffer() : out;
}

// A .ico holding PNG images (every current browser reads PNG inside .ico).
export function ico(images: { size: number; data: Buffer }[]): Buffer {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach((im, i) => {
    const o = 6 + 16 * i, px = im.size >= 256 ? 0 : im.size;
    head.writeUInt8(px, o); head.writeUInt8(px, o + 1); head.writeUInt8(0, o + 2); head.writeUInt8(0, o + 3);
    head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6);
    head.writeUInt32LE(im.data.length, o + 8); head.writeUInt32LE(offset, o + 12);
    offset += im.data.length;
  });
  return Buffer.concat([head, ...images.map((im) => im.data)]);
}

export const png = (data: Buffer) => new Response(new Uint8Array(data), { headers: { 'content-type': 'image/png' } });
