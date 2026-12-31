#!/usr/bin/env bash
# Bring an OLDER join_attempts table up to deploy/join-schema.sql. Safe to run any number of times: it reads the
# table's columns first (PRAGMA table_info) and adds only the missing ones, one ALTER per command, so a column that
# already exists can never stop it partway. A brand-new database needs only join-schema.sql, not this.
#
# Usage: deploy/join-migrate.sh <d1-database-name> [--remote|--local]
set -euo pipefail
DB="${1:?usage: join-migrate.sh <d1-database-name> [--remote|--local]}"
WHERE="${2:---remote}"

COLUMNS="channel source_label utm_campaign campaign_id heard heard_other utm_source utm_medium utm_term utm_content
gclid gbraid wbraid fbclid msclkid ttclid referrer landing_page first_seen ga_client_id fbc fbp consent_ad_user_data
consent_ad_personalization page_path email_sha256 phone_sha256 draft_tx note_state meta_state gpc opt_out has_minor ads_upload_ok
recon_at recon_result alert_sent alert_status confirm_sent confirm_status terms_version terms_label terms_agreed_at
confirm_text confirm_tries plan_name utm_id ad_network ad_device ad_match
reply_code reply_message reply_keys reply_http reply_timed_out pay_type pay_account_types pay_draft_type
prospect_state prospect_http prospect_id pass_code people"

have="$(npx wrangler d1 execute "$DB" "$WHERE" --json --command "PRAGMA table_info(join_attempts)")"
for col in $COLUMNS; do
  if printf '%s' "$have" | grep -q "\"name\": *\"$col\""; then
    echo "have $col"
    continue
  fi
  type="TEXT"
  # Flags are INTEGER 0/1. Older rows get ads_upload_ok 0: never uploaded, the safe side.
  case "$col" in gpc|opt_out|has_minor|ads_upload_ok) type="INTEGER DEFAULT 0" ;; esac
  # Email results: NULL means never tried, so no default.
  case "$col" in alert_sent|alert_status|confirm_sent|confirm_status|confirm_tries) type="INTEGER" ;; esac
  # ABC's reply on a sign-up it did not create (2026-12-21): NULL on older and created rows, so no default.
  case "$col" in reply_http|reply_timed_out) type="INTEGER" ;; esac
  # The prospect try's HTTP status (2026-12-27): NULL when never tried, so no default.
  case "$col" in prospect_http) type="INTEGER" ;; esac
  echo "adding $col"
  npx wrangler d1 execute "$DB" "$WHERE" --command "ALTER TABLE join_attempts ADD COLUMN $col $type"
done
# The lead forms' own record (2026-12-27): the same line as deploy/join-schema.sql (a test keeps them equal).
npx wrangler d1 execute "$DB" "$WHERE" --command "CREATE TABLE IF NOT EXISTS lead_submissions (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, kind TEXT NOT NULL, location TEXT, name TEXT, phone TEXT, email TEXT, insurer TEXT, when_wanted TEXT, event_type TEXT, event_date TEXT, guests TEXT, event_time TEXT, message TEXT, waitlist_option TEXT, page TEXT, utm_source TEXT, utm_medium TEXT, utm_campaign TEXT, utm_term TEXT, utm_content TEXT, utm_id TEXT, ad_network TEXT, ad_device TEXT, ad_match TEXT, gclid TEXT, gbraid TEXT, wbraid TEXT, fbclid TEXT, msclkid TEXT, ttclid TEXT, referrer TEXT, landing_page TEXT, first_seen TEXT, source_label TEXT, send_status TEXT NOT NULL DEFAULT 'pending', send_http INTEGER, sent_at TEXT, prospect_state TEXT, prospect_http INTEGER, prospect_id TEXT)"
# A tour request's ABC prospect (2026-12-28): the columns an older lead_submissions table does not have yet.
have_lead="$(npx wrangler d1 execute "$DB" "$WHERE" --json --command "PRAGMA table_info(lead_submissions)")"
for col in prospect_state prospect_http prospect_id; do
  if printf '%s' "$have_lead" | grep -q "\"name\": *\"$col\""; then
    echo "have lead_submissions.$col"
    continue
  fi
  type="TEXT"
  case "$col" in prospect_http) type="INTEGER" ;; esac
  echo "adding lead_submissions.$col"
  npx wrangler d1 execute "$DB" "$WHERE" --command "ALTER TABLE lead_submissions ADD COLUMN $col $type"
done
npx wrangler d1 execute "$DB" "$WHERE" --command "CREATE INDEX IF NOT EXISTS lead_submissions_status ON lead_submissions (send_status, created_at)"
npx wrangler d1 execute "$DB" "$WHERE" --command "CREATE TABLE IF NOT EXISTS join_plan_cache (club TEXT PRIMARY KEY, saved_at TEXT NOT NULL, data TEXT NOT NULL)"
# A limited offer's slots (2026-12-27): the same line as deploy/join-schema.sql (a test keeps them equal).
npx wrangler d1 execute "$DB" "$WHERE" --command "CREATE TABLE IF NOT EXISTS offer_slots (offer TEXT NOT NULL, tx TEXT NOT NULL, email_hash TEXT NOT NULL, phone_hash TEXT NOT NULL, taken_at TEXT NOT NULL, kept_at TEXT, PRIMARY KEY (offer, tx))"
# SQLite can't add a UNIQUE column with ALTER; a unique index gives draft_tx the same lock.
npx wrangler d1 execute "$DB" "$WHERE" --command "CREATE UNIQUE INDEX IF NOT EXISTS join_attempts_draft_tx ON join_attempts (draft_tx)"
# The 15-minute follow-up check (server/join.js reconcileStale) looks for unsettled rows by state and age.
npx wrangler d1 execute "$DB" "$WHERE" --command "CREATE INDEX IF NOT EXISTS join_attempts_recon ON join_attempts (state, recon_at, created_at)"
echo "done"
