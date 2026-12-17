export const GET = () => new Response(JSON.stringify({
  name: 'HYPE Athletics',
  short_name: 'HYPE',
  start_url: '/',
  display: 'browser',
  background_color: '#ffffff',
  theme_color: '#0a0a0a',
  icons: [
    { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
  ],
}, null, 2), { headers: { 'content-type': 'application/manifest+json' } });
