// Cloudflare Pages Function: POST /api/lead
// Tour requests, insurance checks and rental inquiries. Logic, email design and settings: server/lead.js.
import { handleLead } from '../../server/lead.js';

export const onRequest = (ctx) => handleLead(ctx.request, ctx.env, ctx);
