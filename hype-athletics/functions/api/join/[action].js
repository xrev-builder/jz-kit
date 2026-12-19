// Cloudflare Pages Function: /api/join/{plans|terms|paypage|agreement|prospect}
// Online sign-up for /join/. Logic and switches: server/join.js. Off unless JOIN_ENABLED is "true".
// Production is a Worker (deploy/deploy-live.py, technical reviewer 2026-12-19); this Pages file is not deployed by it.
import { handleJoin, namesSandbox } from '../../../server/join.js';

// The LIVE site never serves ABC's sandbox club (CTO lock): namesSandbox (server/join.js, one copy, also used by the
// production Worker) refuses any request naming it, before handleJoin runs, whatever the settings say.
// waitUntil stays bound to the context (CTO): a destructured copy can lose its `this`.
export const onRequest = async (context) => {
  if (await namesSandbox(context.request)) {
    // x-abc-calls: 0, as on every /api/join reply (server/join.js): refused here, before any ABC call.
    return new Response(JSON.stringify({ error: 'club' }), { status: 400, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-abc-calls': '0' } });
  }
  return handleJoin(context.request, context.env, String(context.params.action || ''), { waitUntil: (p) => context.waitUntil(p) });
};
