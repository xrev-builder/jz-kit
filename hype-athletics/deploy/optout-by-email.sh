#!/usr/bin/env bash
# STAFF ONLY. A person who opts out AFTER joining (by email, phone or at the desk): mark all their sign-up records so
# the future Google upload never takes them (ads_upload_ok = 0, opt_out = 1). There is no public endpoint for this.
# Meta: their sale was already decided at purchase time; nothing is ever re-sent (claimMetaSend in server/joinstore.js).
#
# The email is hashed exactly like email_hash (server/joinstore.js emailKey: trimmed, lower-cased, SHA-256), so the
# plain address is never written to the database or the command history of the D1 query.
#
# Usage: deploy/optout-by-email.sh <d1-database-name> [--remote|--local]
#   then type the email when asked (it is not echoed and not passed on the command line).
set -euo pipefail
DB="${1:?usage: optout-by-email.sh <d1-database-name> [--remote|--local]}"
WHERE="${2:---remote}"
case "$WHERE" in --remote|--local) ;; *) echo "Second argument must be --remote or --local, not: $WHERE"; exit 1 ;; esac

read -r -s -p "Member email: " EMAIL; echo
NORM="$(printf '%s' "$EMAIL" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')"
[ -n "$NORM" ] || { echo "No email given."; exit 1; }
HASH="$(printf '%s' "$NORM" | sha256sum | cut -d' ' -f1)"
unset EMAIL NORM

NOW="$(date -u +%Y-%m-%dT%H:%M:%S.000Z)"
npx wrangler d1 execute "$DB" "$WHERE" --command \
  "UPDATE join_attempts SET ads_upload_ok = 0, opt_out = 1, updated_at = '$NOW' WHERE email_hash = '$HASH'"
echo "Done. Records matched are now excluded from any ads upload (see 'changes' above; 0 means no sign-up with that email,"
echo "or its details were already cleared after a year)."
