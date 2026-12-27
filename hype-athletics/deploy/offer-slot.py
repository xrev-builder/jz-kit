#!/usr/bin/env python3
"""STAFF ONLY, run by hand from the PC: free or keep ONE spot of a limited offer (table offer_slots, the New Year offer's
first 100; server/joinstore.js startOfferPass). There is no public endpoint for this.

  offer-slot.py free <database> <id> [--apply] [--local]   give one spot back: a fake sign-up or a staff mistake
  offer-slot.py keep <database> <id> [--apply] [--local]   mark one spot as kept (paid), so it is never freed

<database>  the D1 database's name (hype-join-live, or hype-join-preview for the test site).
<id>        the pass's internal id: tx in join_attempts and offer_slots, 32 characters 0-9 a-f, in full.

Without --apply it only SHOWS what it would do and changes nothing. With --apply it changes that one row, then reads the
database again and says what is really there.

free deletes the offer_slots row only. The sign-up itself (join_attempts) stays, and so does any prospect in ABC and the
pass the person already has: tell the front desk. The offer opens again by itself if it was full (the home page within
about 30 seconds). The same person can sign up again and takes a new spot.

Refuses: an id that is not in full, an unknown id, an id with more than one spot, and a spot already marked as kept (free
and keep). The change itself carries the same conditions, so a spot marked as kept a moment earlier is still not freed.

Prints the plan, the dates and the counts; never a name, an email, a phone or their hashes.
The database is reached as deploy/join-migrate.sh does it: npx wrangler d1 execute, with that login and account.
"""
import datetime
import json
import re
import subprocess
import sys

ID = re.compile(r'[0-9a-f]{32}\Z')
DATABASE = re.compile(r'[a-z0-9][a-z0-9-]{0,62}\Z')
OFFER = re.compile(r'[A-Za-z0-9_-]{1,40}\Z')
USAGE = 'usage: offer-slot.py free|keep <database> <id> [--apply] [--local]'


def wrangler_command(database, sql, local=False):
    return ['npx', 'wrangler', 'd1', 'execute', database, '--local' if local else '--remote', '--json', '--command', sql]


def parse_rows(text):
    """The rows in wrangler's --json reply: [{"results": [...], "success": true, "meta": {...}}]."""
    reply = json.loads(text[text.index('['):])
    if not isinstance(reply, list) or len(reply) != 1 or reply[0].get('success') is not True:
        raise ValueError('not a successful reply')
    return reply[0].get('results') or []


def wrangler_query(database, local=False):
    def query(sql):
        r = subprocess.run(wrangler_command(database, sql, local), capture_output=True, text=True)
        try:
            if r.returncode:
                raise ValueError(f'exit {r.returncode}')
            return parse_rows(r.stdout)
        except ValueError as e:   # the reply itself is not printed: it could hold more than this script may show
            raise RuntimeError(f'the database did not answer as expected ({e}); check the name and the wrangler login') from None
    return query


def find(query, tx):
    """This id's one spot, or stops. tx is 32 hex characters (checked), so it is safe inside the SQL."""
    rows = query(f"SELECT offer, taken_at, kept_at FROM offer_slots WHERE tx = '{tx}'")
    if not rows:
        raise SystemExit('Refused: no spot has this id. Nothing was changed.')
    if len(rows) > 1:
        raise SystemExit(f'Refused: {len(rows)} spots have this id. Nothing was changed.')
    if not OFFER.match(str(rows[0]['offer'])):
        raise SystemExit('Refused: the offer name in the database is not one this script can use. Nothing was changed.')
    return rows[0]


def counts(query, offer):
    r = query(f"SELECT COUNT(*) AS taken, COUNT(kept_at) AS kept FROM offer_slots WHERE offer = '{offer}'")[0]
    return int(r['taken']), int(r['kept'])


def still_there(query, offer, tx):
    rows = query(f"SELECT kept_at FROM offer_slots WHERE offer = '{offer}' AND tx = '{tx}'")
    return rows[0] if rows else None


def run(action, query, tx, apply=False, now=None):
    slot = find(query, tx)
    offer = slot['offer']
    taken, kept = counts(query, offer)
    plan = query(f"SELECT plan_name FROM join_attempts WHERE tx = '{tx}'")
    print(f'Offer:   {offer}')
    print(f"Plan:    {plan[0]['plan_name'] if plan else '(no sign-up record with this id)'}")
    print(f"Taken:   {slot['taken_at']}")
    print(f"Kept:    {slot['kept_at'] or 'no'}")
    print(f'Before:  {taken} spots taken, {kept} of them kept')
    if slot['kept_at']:
        raise SystemExit('Refused: this spot is marked as kept (paid). Nothing was changed.' if action == 'free'
                         else 'Refused: this spot is already marked as kept. Nothing was changed.')
    if not apply:
        after = (taken - 1, kept) if action == 'free' else (taken, kept + 1)
        print(f'After:   {after[0]} spots taken, {after[1]} of them kept')
        print(f"SHOWN ONLY, nothing was changed. Add --apply to {'free' if action == 'free' else 'keep'} this one spot.")
        return
    one = f"WHERE offer = '{offer}' AND tx = '{tx}' AND kept_at IS NULL"
    stamp = (now or datetime.datetime.now(datetime.timezone.utc)).strftime('%Y-%m-%dT%H:%M:%S.000Z')
    try:
        query(f'DELETE FROM offer_slots {one}' if action == 'free' else f"UPDATE offer_slots SET kept_at = '{stamp}' {one}")
        row = still_there(query, offer, tx)
        taken, kept = counts(query, offer)
    except RuntimeError as e:
        raise SystemExit(f'UNKNOWN whether it was changed: {e}. Run it again without --apply to see.') from None
    # What the database says now, never what was meant.
    print(f'Now:     {taken} spots taken, {kept} of them kept')
    if action == 'free':
        if row is not None:
            raise SystemExit('NOT freed: the spot is still there' + (' and was marked as kept in the meantime.' if row['kept_at'] else '.'))
        print('Freed. The sign-up record is untouched, and the person still has their pass: tell the front desk.')
    else:
        if row is None or not row['kept_at']:
            raise SystemExit('NOT marked: ' + ('the spot is gone.' if row is None else 'the spot is there but not marked as kept.'))
        print('Marked as kept.')


def main(argv, query=None):
    flags = [a for a in argv if a.startswith('-')]
    args = [a for a in argv if not a.startswith('-')]
    if len(args) != 3 or args[0] not in ('free', 'keep') or set(flags) - {'--apply', '--local'} or len(set(flags)) != len(flags):
        raise SystemExit(USAGE)
    action, database, tx = args
    if not DATABASE.match(database):
        raise SystemExit(f'Refused: that is not a database name. {USAGE}')
    if not ID.match(tx):
        raise SystemExit('Refused: the id must be the full 32 characters, 0-9 and a-f. Nothing was changed.')
    try:
        run(action, query or wrangler_query(database, '--local' in flags), tx, '--apply' in flags)
    except RuntimeError as e:
        raise SystemExit(f'Stopped: {e}. Nothing was changed.') from None


if __name__ == '__main__':
    main(sys.argv[1:])
