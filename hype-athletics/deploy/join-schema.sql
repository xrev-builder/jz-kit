-- D1 tables for the online sign-up (server/joinstore.js). Binding name: JOIN_DB.
-- Create once in HYPE's Cloudflare account, then: wrangler d1 execute <db> --file deploy/join-schema.sql

CREATE TABLE IF NOT EXISTS join_attempts (
  tx               TEXT PRIMARY KEY,   -- ABC Pay Page transaction id. PRIMARY KEY = the double-charge lock.
  draft_tx         TEXT UNIQUE,        -- second Pay Page id when monthly dues go on a bank account (NULL otherwise)
  gpc              INTEGER DEFAULT 0,  -- 1 when the sign-up came with Global Privacy Control (Sec-GPC: 1 or the page's flag)
  opt_out          INTEGER DEFAULT 0,  -- 1 when the "Your privacy choices" cookie hype_dns=1 came with the sign-up
  has_minor        INTEGER DEFAULT 0,  -- 1 when anyone on the agreement is under 18 by date of birth
  ads_upload_ok    INTEGER DEFAULT 0,  -- 1 only when none of: gpc, opt_out, consent denied, a minor. Google upload filters on it.
  meta_state       TEXT,               -- Meta Conversions API Purchase: sent, rejected:<http>, timeout, failed, skipped:<why>
  note_state       TEXT,               -- the ABC source note: added, timeout or failed (empty when none was sent)
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  club             TEXT NOT NULL,
  plan_id          TEXT NOT NULL,
  email_hash       TEXT NOT NULL,      -- SHA-256 of the lowercased email, for the 24-hour repeat check
  state            TEXT NOT NULL,      -- pending, created, queued, check, plan_changed, error
  code             TEXT,
  agreement_number TEXT,
  member_id        TEXT,
  first_name       TEXT,
  last_name        TEXT,
  email            TEXT,
  phone            TEXT,
  due_today        INTEGER,             -- cents
  channel          TEXT,                -- where they came from: google_ads, meta_ads, social, direct... (server/abc.js)
  source_label     TEXT,                -- the same in plain words, e.g. "Google Ads"
  utm_campaign     TEXT,                -- the ad or campaign tag, when the link had one
  campaign_id      TEXT,                -- the ABC campaign id sent with the agreement
  heard            TEXT,                -- "How did you hear about us?" as the report name in prep/60 (optional)
  heard_other      TEXT,                -- their typed words when they chose Other
  -- Source fields, the same 14 as the lead forms (server/lead.js), saved by the site on the visitor's first page
  utm_source TEXT, utm_medium TEXT, utm_term TEXT, utm_content TEXT,
  gclid TEXT, gbraid TEXT, wbraid TEXT, fbclid TEXT, msclkid TEXT, ttclid TEXT,
  referrer TEXT, landing_page TEXT, first_seen TEXT,
  -- Read on the join page
  ga_client_id TEXT, fbc TEXT, fbp TEXT,
  consent_ad_user_data TEXT,           -- granted, denied, or empty when the site has no answer
  consent_ad_personalization TEXT,
  page_path TEXT,
  -- For a later Google Data Manager upload (not built): SHA-256 of email and phone normalized Google's way
  email_sha256 TEXT, phone_sha256 TEXT,
  -- Reconciliation (server/join.js reconcileStale): when the follow-up check looked this sign-up up at ABC, and what it
  -- found (found, none, unknown). Set once; a row is never looked up twice. Existing databases: deploy/join-migrate.sh
  recon_at TEXT, recon_result TEXT,
  -- Emails about this sign-up, one pair per email (server/joinstore.js saveEmailResult): <name>_sent is 1 when Resend
  -- accepted it, 0 when it did not; <name>_status is Resend's HTTP status (0: no answer). NULL: never tried. The staff
  -- alert ('alert') and the member's confirmation email ('confirm', 2026-12-19).
  alert_sent INTEGER, alert_status INTEGER,
  confirm_sent INTEGER, confirm_status INTEGER,
  -- Sign-in-store terms (technical reviewer, 2026-12-19, rulings C and D): the key-terms wording version the page showed
  -- and the server checked (sha256, server/join-flow.mjs termsVersion), its readable label ("sign-in-store v1"), when
  -- the box was ticked (the sale's time, ISO), the member email's text as built at the sale (plan terms only, kept for
  -- the retry), and how many times the member email was tried (bounded retry, server/joinstore.js CONFIRM_TRIES).
  terms_version TEXT, terms_label TEXT, terms_agreed_at TEXT, confirm_text TEXT, confirm_tries INTEGER,
  -- The plan's name as ABC gave it at the sale, so an alert sent later (the retry's confirm_failed) names the plan
  -- for the front desk (technical reviewer, 2026-12-19).
  plan_name TEXT,
  -- More attribution tags from the ad links (technical reviewer's ruling 4, 2026-12-19): the campaign id both Google
  -- Ads and Meta add (utm_id), and Google Ads' network, device and keyword match type. Like the utm_ fields: stored,
  -- never sent to Meta or Google Ads.
  utm_id TEXT, ad_network TEXT, ad_device TEXT, ad_match TEXT,
  -- ABC's reply when it did NOT create the sign-up (technical reviewer, 2026-12-21; server/join.js replyRecord): its
  -- messageCode, its message masked (emails, ids, runs of 6+ digits) and cut to 200, the result key names (comma
  -- separated, sorted), the HTTP status and 1 when the call timed out. No names, contact details or ids. NULL on
  -- created rows and on rows from before 2026-12-21.
  reply_code TEXT, reply_message TEXT, reply_keys TEXT, reply_http INTEGER, reply_timed_out INTEGER,
  -- The Pay Page (technical reviewer, 2026-12-21; server/joinstore.js startAttempt): its paymentType exactly as its
  -- message gave it, cut to 40, and the accountTypes the page asked for (card, eft, card,eft; '' otherwise). Saved at
  -- the start, so every row has them. NULL on rows from before 2026-12-21.
  pay_type TEXT, pay_account_types TEXT,
  -- The second Pay Page pass's paymentType (the monthly dues' own transaction, draft_tx), as sent, cut to 40; '' when
  -- there was none. NULL on rows from before 2026-12-21.
  pay_draft_type TEXT
);
CREATE INDEX IF NOT EXISTS join_attempts_recon ON join_attempts (state, recon_at, created_at);
CREATE INDEX IF NOT EXISTS join_attempts_repeat ON join_attempts (email_hash, club, plan_id, created_at);

-- The gym's plan list for 60 minutes (no hashes), so browsing doesn't spend the ABC call cap.
CREATE TABLE IF NOT EXISTS join_plan_cache (
  club     TEXT PRIMARY KEY,
  saved_at TEXT NOT NULL,
  data     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS join_counters (
  k TEXT PRIMARY KEY,                  -- ip:<hash>:<action>:<hour> (join steps, and 'lead' for the lead forms) or abc:<YYYY-MM-DD>
  n INTEGER NOT NULL
);
