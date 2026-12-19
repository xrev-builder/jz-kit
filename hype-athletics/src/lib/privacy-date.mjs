// The privacy page's effective date (/privacy/). ONE constant, set by the Chief of Staff at launch, as YYYY-MM-DD.
// Empty: a real-site build FAILS (the page must never show "[EFFECTIVE DATE]" or a guessed date); the test site shows
// the build's own day instead.
import { BUILD_DAY } from './build-date.mjs';

export const PRIVACY_EFFECTIVE_DATE = '';

const ISO = /^\d{4}-\d{2}-\d{2}$/;
export function effectiveDate(testSite, set = PRIVACY_EFFECTIVE_DATE, buildDay = BUILD_DAY) {
  const day = String(set || '').trim();
  if (day && !ISO.test(day)) throw new Error(`PRIVACY_EFFECTIVE_DATE must be YYYY-MM-DD, got "${day}" (src/lib/privacy-date.mjs)`);
  if (!day && !testSite) throw new Error('PRIVACY_EFFECTIVE_DATE is empty: the real-site build needs the privacy page\'s effective date (src/lib/privacy-date.mjs)');
  return new Date(`${day || buildDay}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}
