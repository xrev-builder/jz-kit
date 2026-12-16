// Cloudflare Pages Function: /api/join/{plans|terms|paypage|agreement|prospect}
// Online sign-up for /join/. Logic and switches: server/join.js. Off unless JOIN_ENABLED is "true".
import { handleJoin } from '../../../server/join.js';

// waitUntil stays bound to the context (CTO): a destructured copy can lose its `this`.
export const onRequest = (context) =>
  handleJoin(context.request, context.env, String(context.params.action || ''), { waitUntil: (p) => context.waitUntil(p) });
