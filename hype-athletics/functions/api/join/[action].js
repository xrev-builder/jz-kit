// Cloudflare Pages Function: /api/join/{plans|terms|paypage|agreement|prospect}
// Online sign-up for /join/. Logic and switches: server/join.js. Off unless JOIN_ENABLED is "true".
import { handleJoin } from '../../../server/join.js';

export const onRequest = ({ request, env, params, waitUntil }) => handleJoin(request, env, String(params.action || ''), { waitUntil });
