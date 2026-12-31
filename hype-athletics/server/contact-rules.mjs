// The one set of phone and email rules (Jamal, 2026-12-31: "Make sure there a rules for phone number and emails so no bots").
// Used by every form's page code and again by the server (server/abc.js, server/join.js, server/lead.js).
export const PHONE_LINE = 'Enter a real 10-digit US phone number.';
export const EMAIL_LINE = 'Enter an email like name@example.com.';

// The 10 digits, or '' when it can't be a real US number: area code and exchange start 2 to 9 and are not x11 (the North
// American numbering plan), and not one digit ten times.
export function usPhone(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  if (d.length === 11 && d[0] === '1') d = d.slice(1);
  return /^[2-9](?!11)\d{2}[2-9](?!11)\d{6}$/.test(d) && !/^(\d)\1{9}$/.test(d) ? d : '';
}

// Throwaway inboxes, and slips of the big providers' names that can never receive mail.
const THROWAWAY = new Set(['mailinator.com', 'guerrillamail.com', 'guerrillamail.net', 'sharklasers.com', '10minutemail.com', 'temp-mail.org', 'tempmail.com', 'yopmail.com', 'trashmail.com', 'getnada.com', 'maildrop.cc', 'throwawaymail.com', 'dispostable.com', 'fakeinbox.com', 'mintemail.com', 'moakt.com', 'emailondeck.com', 'mohmal.com']);
const SLIPS = new Set(['gmial.com', 'gmai.com', 'gmal.com', 'gamil.com', 'gnail.com', 'gmail.co', 'gmail.cm', 'gmail.om', 'yaho.com', 'yahooo.com', 'hotmial.com', 'hotmal.com', 'outlok.com', 'iclod.com', 'icloud.co']);
export function emailOk(raw) {
  const e = String(raw || '').trim().toLowerCase();
  if (e.length > 120) return false;
  const m = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,24}|xn--[a-z0-9-]{2,59}))$/.exec(e);
  return Boolean(m) && !THROWAWAY.has(m[1]) && !SLIPS.has(m[1]) && !/\.(?:con|cmo|ocm|comm|vom|xom)$/.test(m[1]);
}
