// The day a build treats as "today" for page content (finished programs drop off, "Starts ..." labels, the home
// page's upcoming list, the footer year). CTO, 2026-12-17: a live build must be repeatable, so the date can be fixed
// with HYPE_BUILD_DATE=YYYY-MM-DD (the live check builds with the stored manifest's date); a real release build leaves
// it unset and uses today's Detroit date. In the browser (no process) it is simply today's Detroit date.
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const fixed = typeof process !== 'undefined' && process.env ? process.env.HYPE_BUILD_DATE : undefined;
if (fixed !== undefined && fixed !== '') {
  const ok = DAY_RE.test(fixed) && new Date(`${fixed}T12:00:00Z`).toISOString().slice(0, 10) === fixed;
  if (!ok) throw new Error(`HYPE_BUILD_DATE must be a real date as YYYY-MM-DD, got "${fixed}"`);
}
export const BUILD_DAY = fixed || new Date().toLocaleDateString('en-CA', { timeZone: 'America/Detroit' });
export const BUILD_YEAR = Number(BUILD_DAY.slice(0, 4));
export const BUILD_DAY_FIXED = Boolean(fixed);
