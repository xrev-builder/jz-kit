// The privacy page's effective date (/privacy/), as YYYY-MM-DD. Taken from the build setting
// HYPE_PRIVACY_EFFECTIVE_DATE when it is set (the Chief of Staff's test job passes the stored page list's build date,
// so the page stays stable), else from the constant below, which the Chief of Staff sets at launch.
// Neither set: a real-site build FAILS (the page must never show "[EFFECTIVE DATE]" or a guessed date); the test site
// shows the build's own day instead. The resolved day is recorded in the build stamp (privacyDate), and
// deploy/deploy-live.py refuses a build whose stamp has none.
import { BUILD_DAY } from './build-date.mjs';

export const PRIVACY_EFFECTIVE_DATE = '';

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const fromEnv = () => (typeof process !== 'undefined' && process.env ? String(process.env.HYPE_PRIVACY_EFFECTIVE_DATE || '').trim() : '');

// The day the page uses ('' on a test-site build with neither set). Throws on a bad value, or on a real-site build
// with neither set.
export function effectiveDay(testSite, set = fromEnv() || PRIVACY_EFFECTIVE_DATE) {
  const day = String(set || '').trim();
  const t = ISO.test(day) ? new Date(`${day}T12:00:00Z`) : null;
  if (day && !(t && !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === day)) {
    throw new Error(`The privacy effective date must be a real date as YYYY-MM-DD, got "${day}" (HYPE_PRIVACY_EFFECTIVE_DATE or src/lib/privacy-date.mjs)`);
  }
  if (!day && !testSite) throw new Error('No privacy effective date: a real-site build needs HYPE_PRIVACY_EFFECTIVE_DATE or PRIVACY_EFFECTIVE_DATE (src/lib/privacy-date.mjs)');
  return day;
}

export function effectiveDate(testSite, set = fromEnv() || PRIVACY_EFFECTIVE_DATE, buildDay = BUILD_DAY) {
  const day = effectiveDay(testSite, set) || buildDay;
  return new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}
