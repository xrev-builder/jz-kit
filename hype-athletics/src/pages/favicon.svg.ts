// The same tile as the other icons (src/lib/icons.ts). HYPE's official mark exists only as artwork files here, not as
// SVG paths, so this SVG carries a 128 px picture of it.
import { iconPng } from '../lib/icons';

export const GET = async () => {
  const b64 = (await iconPng(128)).toString('base64');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128"><image width="128" height="128" href="data:image/png;base64,${b64}"/></svg>`;
  return new Response(svg, { headers: { 'content-type': 'image/svg+xml' } });
};
