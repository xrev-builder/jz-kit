// Cloudflare Pages Function: /api/join/{plans|terms|paypage|agreement|prospect}
// Online sign-up for /join/. Logic and switches: server/join.js. Off unless JOIN_ENABLED is "true".
import { handleJoin } from '../../../server/join.js';
import { SANDBOX_CLUB_IDS } from '../../../server/abc.js';

const MAX_BODY = 20 * 1024;   // the same cap as server/join.js; anything bigger is refused there anyway

// The LIVE site never serves ABC's sandbox club (CTO lock): any request naming it, in the address or the body, is
// refused here, before handleJoin runs, whatever the settings say. The sandbox exists only on the test site's Worker.
async function namesSandbox(request) {
  let url; try { url = new URL(request.url); } catch { return false; }
  if (SANDBOX_CLUB_IDS.includes(String(url.searchParams.get('club') || ''))) return true;
  if (request.method !== 'POST' || !request.body) return false;
  try {
    const text = await request.clone().text();
    if (text.length > MAX_BODY) return false;
    const b = JSON.parse(text);
    return Boolean(b && typeof b === 'object' && SANDBOX_CLUB_IDS.includes(String(b.club || '')));
  } catch { return false; }
}

// waitUntil stays bound to the context (CTO): a destructured copy can lose its `this`.
export const onRequest = async (context) => {
  if (await namesSandbox(context.request)) {
    // x-abc-calls: 0, as on every /api/join reply (server/join.js): refused here, before any ABC call.
    return new Response(JSON.stringify({ error: 'club' }), { status: 400, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-abc-calls': '0' } });
  }
  return handleJoin(context.request, context.env, String(context.params.action || ''), { waitUntil: (p) => context.waitUntil(p) });
};
