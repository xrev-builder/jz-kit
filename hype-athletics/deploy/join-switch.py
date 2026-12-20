#!/usr/bin/env python3
"""Instant stop for the HYPE online sign-up API: clears JOIN_ENABLED on a Worker by a settings change, no build.

  join-switch.py <preview|live> show                 the binding list (names and types; values only for the two switches)
  join-switch.py <preview|live> off [--dry-run]      set JOIN_ENABLED to "" (every /api/join/* but version answers 404,
                                                     0 ABC calls); the value it had is saved for restore
  join-switch.py <preview|live> restore [--dry-run]  put back the value saved by the last "off"; none saved: refuses

Rules (technical reviewer, 2026-12-19; the design of the Chief of Staff's hype-join-switch.py, kept):
  1. GET the Worker's settings and keep the full binding list.
  2. Send the FULL list back, changing only JOIN_ENABLED's text. Secrets go by name as {name, type: "inherit"} (their
     values are never read or sent). JOIN_ENABLED must be plain_text, or nothing is sent.
  3. PATCH, then GET again and compare every name, type and non-secret value, the compatibility date and flags, and
     the build id the site answers at https://<site>/api/join/version: exactly ['JOIN_ENABLED'] may differ (nothing,
     if it already had that value). Anything else: PATCH every other binding back as it was and exit 2; the put-back
     never undoes a stop (off keeps JOIN_ENABLED ''; restore leaves it at its earlier value, still off). If only the
     version read failed and everything else is as intended: no put-back, exit 3 (the change took effect).
  4. --dry-run prints the planned body and sends nothing (GETs only, no state written).
  5. off and restore are the same code path.
Never prints a secret: secret bindings carry no value in Cloudflare's reply, and none is sent.

Cloudflare is called the deploy scripts' one way (deploy-preview.py api_text: curl, the token in a private temp
file). The token is CLOUDFLARE_API_TOKEN when set, else wrangler's OAuth login (~/.config/.wrangler/config/
default.toml), which expires in about an hour; an HTTP 401 says how to refresh it.
State (the saved value) and the log live outside the repo: HYPE_JOIN_SWITCH_DIR, else ~/.local/state/hype-join-switch/.
Never inside the project, where the build's source hash would count them.
"""
import importlib.util
import json
import os
import sys
import tempfile
import time
import urllib.request

_spec = importlib.util.spec_from_file_location('dp', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'deploy-preview.py'))
dp = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(dp)

SCRIPTS = {'preview': 'hype-athletics-preview', 'live': 'hype-athletics-live'}
HOSTS = {'preview': 'hypeathletics.xrev.co', 'live': 'hypeathletics.org'}
NAME = 'JOIN_ENABLED'
SHOWN = (NAME, 'ABC_AGREEMENTS_ENABLED')
WRANGLER = os.path.join(os.path.expanduser('~'), '.config', '.wrangler', 'config', 'default.toml')
REFRESH = 'the Cloudflare login has expired: run `npx wrangler whoami` to refresh it, then run this again'
# Pseudo-bindings for the facts that prove the code did not change (reviewer fix 2): compared like any binding.
CODE_KEYS = ('(compatibility_date)', '(compatibility_flags)', '(build at /api/join/version)')

token_source = {'from': ''}


def state_dir():
    d = os.environ.get('HYPE_JOIN_SWITCH_DIR') or os.path.join(os.path.expanduser('~'), '.local', 'state', 'hype-join-switch')
    os.makedirs(d, exist_ok=True)
    return d


def use_token():
    """CLOUDFLARE_API_TOKEN if set; else wrangler's OAuth token, put in this process's environment for api_text."""
    if os.environ.get('CLOUDFLARE_API_TOKEN'):
        token_source['from'] = 'env'
        return
    try:
        import tomllib
        tok = tomllib.loads(open(WRANGLER, encoding='utf-8').read()).get('oauth_token')
    except (OSError, ValueError, ImportError):
        tok = None
    if not tok:
        raise SystemExit('STOP: no Cloudflare login: set CLOUDFLARE_API_TOKEN, or run `npx wrangler login`, then run this again. Nothing was sent.')
    os.environ['CLOUDFLARE_API_TOKEN'] = tok
    token_source['from'] = 'wrangler'


def call(method, url, *args):
    """One Cloudflare call through dp.api_text, with the HTTP status on its own last line."""
    out = dp.api_text(method, url, *args, '-w', '\n%{http_code}')
    body, _, code = out.rpartition('\n')
    code = code.strip()
    where = url.split('/workers/')[-1]
    if code == '401':
        if token_source['from'] == 'env':
            raise SystemExit(f'STOP: {method} {where} answered HTTP 401: CLOUDFLARE_API_TOKEN was refused; check it, then run this again')
        raise SystemExit(f'STOP: {method} {where} answered HTTP 401: {REFRESH}')
    try:
        d = json.loads(body)
    except ValueError:
        raise SystemExit(f'STOP: {method} {where} answered HTTP {code or "?"}, a reply that is not JSON')
    if not code.isdigit() or not 200 <= int(code) < 300 or not isinstance(d, dict) or not d.get('success'):
        errs = d.get('errors') if isinstance(d, dict) else d
        raise SystemExit(f'STOP: {method} {where} answered HTTP {code or "?"}: {json.dumps(errs)[:300]}')
    return d.get('result')


def settings_url(script):
    return f'{dp.API}/workers/scripts/{script}/settings'


def get_settings(script):
    return call('GET', settings_url(script)) or {}


def site_build(host, opener=None):
    """The build id https://<host>/api/join/version answers (it answers whatever JOIN_ENABLED is). An unreadable
    answer is recorded as such, and compared like any value."""
    op = opener or (lambda req: urllib.request.urlopen(req, timeout=15))
    last = ''
    for _ in range(3):
        try:
            req = urllib.request.Request(f'https://{host}/api/join/version', headers={'user-agent': 'hype-join-switch', 'cache-control': 'no-cache'})
            with op(req) as r:
                return str(json.loads(r.read().decode('utf-8')).get('build', ''))
        except Exception as e:   # recorded, never raised: the comparison decides
            last = type(e).__name__
    return f'unreadable ({last})'


def summary(settings, build):
    """name -> (type, comparable value). A secret has no value here; everything else compares in full. The code
    facts (compatibility date and flags, the served build) are compared as pseudo-bindings."""
    out = {}
    for b in settings.get('bindings') or []:
        rest = {k: v for k, v in b.items() if k not in ('name', 'type')}
        out[b['name']] = (b['type'], None if b['type'] == 'secret_text' else json.dumps(rest, sort_keys=True))
    out[CODE_KEYS[0]] = ('code', json.dumps(settings.get('compatibility_date')))
    out[CODE_KEYS[1]] = ('code', json.dumps(sorted(settings.get('compatibility_flags') or [])))
    out[CODE_KEYS[2]] = ('code', build)
    return out


def planned(binds, value):
    """The full list to send: secrets by name as inherit, the switch with its new value, all else exactly as read."""
    out, seen = [], False
    for b in binds:
        if b['type'] == 'secret_text':
            out.append({'name': b['name'], 'type': 'inherit'})
        elif b['name'] == NAME:
            if b['type'] != 'plain_text':
                raise SystemExit(f'STOP: {NAME} is {b["type"]}, not plain_text. Nothing was sent.')
            out.append({'name': NAME, 'type': 'plain_text', 'text': value})
            seen = True
        else:
            out.append(dict(b))
    if not seen:
        raise SystemExit(f'STOP: {NAME} is not among the bindings. Nothing was sent.')
    return out


def patch(script, binds):
    fd, path = tempfile.mkstemp(prefix='join-switch-', suffix='.json')
    try:
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, 'w') as f:
            json.dump({'bindings': binds}, f)
        return call('PATCH', settings_url(script), '-F', f'settings=@{path};filename=settings.json;type=application/json')
    finally:
        os.unlink(path)


def diff(a, b):
    return sorted(n for n in set(a) | set(b) if a.get(n) != b.get(n))


def log(line):
    with open(os.path.join(state_dir(), 'join-switch.log'), 'a', encoding='utf-8') as f:
        f.write(time.strftime('%Y-%m-%d %H:%M:%S ') + line + '\n')
    print(line)


def printable(binds):
    return [({'name': b['name'], 'type': b['type'], 'text': b.get('text')} if b['name'] in SHOWN
             else {'name': b['name'], 'type': b['type']}) for b in binds]


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    args = [a for a in argv if a != '--dry-run']
    dry = '--dry-run' in argv
    if len(args) != 2 or args[0] not in SCRIPTS or args[1] not in ('show', 'off', 'restore'):
        raise SystemExit(__doc__)
    which, cmd = args
    script, host = SCRIPTS[which], HOSTS[which]
    state = os.path.join(state_dir(), f'state-{which}.json')
    use_token()
    before = get_settings(script)
    binds = before.get('bindings') or []
    if cmd == 'show':
        print(json.dumps(printable(binds), indent=1))
        return 0
    cur = next((b.get('text', '') for b in binds if b['name'] == NAME), None)
    if cmd == 'off':
        value = ''
    else:
        if not os.path.exists(state):
            raise SystemExit('STOP: no saved value from an earlier "off"; nothing to restore. Nothing was sent.')
        value = json.load(open(state, encoding='utf-8'))['value']
    plan = planned(binds, value)
    print(f'{script}: {NAME} now {cur!r} -> {value!r}; {len(plan)} bindings sent, '
          f'{sum(1 for b in plan if b["type"] == "inherit")} kept by name as inherit')
    if dry:
        print(json.dumps({'bindings': [b if b['type'] == 'inherit' or b['name'] == NAME else {'name': b['name'], 'type': b['type'], '...': 'as read'} for b in plan]}, indent=1))
        print('DRY RUN: nothing sent')
        return 0
    build_before = site_build(host)
    s_before = summary(before, build_before)
    log(f'{script} {cmd}: before: build {build_before}, compatibility {before.get("compatibility_date")} {sorted(before.get("compatibility_flags") or [])}, {len(binds)} bindings')
    if cmd == 'off' and cur != '':
        with open(state, 'w', encoding='utf-8') as f:
            json.dump({'value': cur, 'saved_at': time.strftime('%Y-%m-%d %H:%M:%S')}, f)
    t0 = time.time()
    patch(script, plan)
    t1 = time.time()
    after = get_settings(script)
    build_after = site_build(host)
    changed = diff(s_before, summary(after, build_after))
    want = [] if cur == value else [NAME]
    log(f'{script} {cmd}: PATCH took {t1 - t0:.1f}s; after: build {build_after}, compatibility {after.get("compatibility_date")} '
        f'{sorted(after.get("compatibility_flags") or [])}, {len(after.get("bindings") or [])} bindings; differences: {changed}')
    if changed != want:
        extra = [n for n in changed if n != NAME]
        # Only the served-build read failed; the bindings and compatibility are as intended (technical reviewer):
        # the change stands. No put-back, no second PATCH: a failed read must never undo a stop.
        if extra == [CODE_KEYS[2]] and build_after.startswith('unreadable') and changed == sorted(want + extra):
            what = 'STOP took effect' if cmd == 'off' else 'RESTORE took effect'
            log(f'{what}; the version read failed ({build_after}): check https://{host}/api/join/version by hand. Exit 3.')
            return 3
        # The put-back never undoes a stop (technical reviewer): every other binding goes back to how it was, and
        # JOIN_ENABLED keeps the safe value: off keeps '' (the stop stands); restore goes back to the value it had
        # before (still off), since sign-ups come back on only when everything else is intact.
        safe = value if cmd == 'off' else cur
        log(f'STOP: expected differences {want}, got {changed}; putting every other binding back, {NAME} stays {safe!r}')
        patch(script, planned(binds, safe))
        again = get_settings(script)
        log(f'put back; differences from the start now: {diff(s_before, summary(again, site_build(host)))}')
        return 2
    now = next(b.get('text', '') for b in after.get('bindings') or [] if b['name'] == NAME)
    log(f'OK: {NAME} is {now!r} on {script}; every other binding unchanged (names, types, values; secrets by name and type), same code')
    return 0


if __name__ == '__main__':
    sys.exit(main())
