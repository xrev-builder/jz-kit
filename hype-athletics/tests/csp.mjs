// Helpers for the CSP checks (tests/lead-forms.test.mjs, tests/build-lead-forms.test.mjs). Not a test file itself.

// The pages with a form that needs Cloudflare Turnstile: the join checkout and the three lead form pages.
export const FORM_PAGES = ['/join/', '/facilities/', '/rentals/', '/insurance/'];
export const TURNSTILE = 'https://challenges.cloudflare.com';

// Cloudflare Pages _headers: a path line (no indent; * matches anything), then indented "Name: value" lines.
// Returns every value of the named header that applies to the page.
export function headersFor(text, page, name) {
  const out = []; let applies = false;
  for (const raw of String(text).split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    if (!/^\s/.test(raw)) {
      const pat = raw.trim();
      const re = new RegExp(`^${pat.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
      applies = /^https?:\/\//.test(pat) ? false : re.test(page);
      continue;
    }
    const m = /^\s+([^:]+):\s*(.*)$/.exec(raw);
    if (applies && m && m[1].trim().toLowerCase() === name.toLowerCase()) out.push(m[2].trim());
  }
  return out;
}

// True when the policy lets Turnstile's script AND its frame load. A missing directive falls back as browsers do
// (script-src -> default-src; frame-src -> child-src -> default-src); none at all restricts nothing.
export function cspAllowsTurnstile(csp) {
  const d = {};
  for (const part of String(csp).split(';')) {
    const [k, ...v] = part.trim().split(/\s+/);
    if (k) d[k.toLowerCase()] = v;
  }
  const ok = (list) => list === undefined || list.includes('*') || list.includes(TURNSTILE) || list.includes('https:');
  const script = d['script-src'] ?? d['default-src'];
  const frame = d['frame-src'] ?? d['child-src'] ?? d['default-src'];
  return ok(script) && ok(frame);
}
