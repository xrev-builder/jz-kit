"""Deploy warm-up (CTO, 2026-12-17): after any publish, read /api/join/plans for BOTH gyms so their saved plan lists
exist before visitors arrive. /api/join/prices never calls ABC and quotes nothing from a list that is missing or over
24 hours old, so without this a gym nobody opened /join/ for (or any gym right after a cache version bump) shows the
front-desk card although its plans are sellable.

Cost: a read is billed to ABC only when the saved list is cold (missing, over 60 minutes old, or its saved-format
version moved): 1 + the gym's plan ids each, about 23 ABC calls for both gyms today. When the saved copy is
fresh it costs 0, because /plans serves the copy. The output says which, per gym, so a deploy's cost is visible:
  saved copy   - served from the saved list (savedAt shown), no ABC call
  stale copy   - the last good list was served (savedAt shown): ABC was not read (the day's cap reached, or only
                 the sale reserve left) or the read failed. The reply carries no reason, so the line doesn't guess.
  fresh read   - read from ABC just now and saved (billed)
  FAILED       - no list (HTTP error or network); reported, never hidden
Each line also gives the ABC calls the read cost, from the reply's x-abc-calls header ("unknown" if missing), and a
total line follows: "billed ABC reads this deploy: N".
Reads only. Prints the club, the kind of answer, the save time and the ABC call count; never the plans.

Real site, after a publish:  python3 deploy/warm_plans.py https://hypeathletics.org
(deploy/deploy-preview.py runs it itself for the test site.)
"""
import json
import sys
import urllib.request

CLUBS = ('9554', '9553')   # Dearborn Heights, Wayne


def describe(body):
    """What kind of answer a /plans reply was. Returns (label, ok)."""
    if not isinstance(body, dict):
        return 'FAILED (reply not JSON object)', False
    if body.get('blocked'):
        return f"blocked ({body.get('blocked')}), no ABC call", True
    saved = body.get('savedAt')
    if body.get('stale'):
        return f'stale copy: last good list served, ABC not read or failed (saved {saved or "time unknown"})', True
    if saved:
        return f'saved copy (saved {saved}), no ABC call', True
    return 'fresh read from ABC, saved now (billed)', True


def abc_calls(r):
    """The ABC calls a reply cost, from its x-abc-calls header (server/join.js sets it on every /api/join reply: the
    integer only). None when the header is missing or not a plain integer (an older Worker, or no reply)."""
    headers = getattr(r, 'headers', None)
    v = headers.get('x-abc-calls') if headers is not None else None
    return int(v) if isinstance(v, str) and v.isdigit() else None


def warm(base, clubs=CLUBS, timeout=60, opener=None):
    """GET /api/join/plans for each club. Returns a list of (club, label, ok, abc): abc is the ABC calls that read
    cost (its x-abc-calls header), or None if unknown. Never raises."""
    get = opener or (lambda req: urllib.request.urlopen(req, timeout=timeout))
    out = []
    for club in clubs:
        url = f'{base.rstrip("/")}/api/join/plans?club={club}'
        n = None
        try:
            req = urllib.request.Request(url, headers={'user-agent': 'hype-deploy-warmup', 'cache-control': 'no-cache'})
            with get(req) as r:
                body = json.loads(r.read().decode('utf-8'))
                n = abc_calls(r)
            label, ok = describe(body)
        except Exception as e:   # HTTP error (502: ABC and the saved list both unreadable), timeout, network
            label, ok = f'FAILED ({type(e).__name__}{": " + str(getattr(e, "code", "")) if getattr(e, "code", None) else ""})', False
            if n is None:
                n = abc_calls(e)   # an HTTP error reply still carries the header; a network error has none
        out.append((club, label, ok, n))
        print(f'  warm-up {club}: {label}; ABC calls: {n if n is not None else "unknown"}')
    return out


def total_line(counts):
    """'billed ABC reads this deploy: N' (CTO, 2026-12-18). A step whose count is unknown makes the total unknown,
    never a smaller number."""
    if any(n is None for n in counts):
        known = sum(n for n in counts if n is not None)
        return f'billed ABC reads this deploy: unknown (at least {known}; a step did not report its count)'
    return f'billed ABC reads this deploy: {sum(counts)}'


def main():
    if len(sys.argv) != 2 or not sys.argv[1].startswith('https://'):
        raise SystemExit('Usage: python3 deploy/warm_plans.py https://<host>')
    res = warm(sys.argv[1])
    print(total_line([n for _, _, _, n in res]))
    bad = [c for c, _, ok, _ in res if not ok]
    if bad:
        raise SystemExit(f'Warm-up FAILED for {", ".join(bad)}: those gyms show the front-desk card until /join/ reads them. Check by hand.')


if __name__ == '__main__':
    main()
