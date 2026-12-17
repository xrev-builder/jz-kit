import { iconPng, ico } from '../lib/icons';

export const GET = async () => {
  const images = await Promise.all([16, 32, 48].map(async (size) => ({ size, data: await iconPng(size) })));
  return new Response(new Uint8Array(ico(images)), { headers: { 'content-type': 'image/x-icon' } });
};
