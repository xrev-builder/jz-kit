#!/usr/bin/env python3
"""Deploy the built site (dist/) to the shareable preview at https://hypeathletics.xrev.co.

How it works: pages, CSS, JS and other text files are bundled into a small Worker (deploy/worker.js); every other
file in dist/ is written to a Workers KV namespace when it is new or its bytes changed (upload_files), and the Worker
serves only the KV files listed for this build (assets.js). Only standard Cloudflare API calls are used.

Usage (from hype-athletics/):
    PUBLIC_PREVIEW=1 npm run build
    python3 deploy/deploy-preview.py

Needs a Cloudflare API token for api.cloudflare.com. In Claude Code cloud sessions the network
proxy adds it automatically; elsewhere set CLOUDFLARE_API_TOKEN.
Token permissions: Account › Workers Scripts Edit, Account › Workers KV Storage Edit,
Zone › Workers Routes Edit (xrev.co).
"""
import base64, hashlib, json, os, re, subprocess, sys, tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from warm_plans import abc_calls, total_line, warm   # noqa: E402  (deploy/warm_plans.py, next to this file)

ACCOUNT = 'ae8bcee803a82250768b47ea25778eed'
ZONE = 'dee553f2d523d589d355d7c756ff4c18'          # xrev.co
NAMESPACE = '5733b6a28702409cbfe14eda1334f2b6'      # hype-athletics-preview-site
DAYPASS_NS = '6c5d7a1be1e24efcb31b9d153c9ca768'     # hype-athletics-preview-daypass
SCRIPT = 'hype-athletics-preview'
HOSTNAME = 'hypeathletics.xrev.co'
API = f'https://api.cloudflare.com/client/v4/accounts/{ACCOUNT}'

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, 'dist')
BATCH_BYTES = 40 * 1024 * 1024


def api(method, url, *args):
    data = json.loads(api_text(method, url, *args))
    if not data.get('success'):
        raise SystemExit(f'{method} {url} failed: {data.get("errors")}')
    return data.get('result')


def api_full(method, url, *args):
    """The whole JSON reply (result_info included, for paging). Stops on any failure, like api()."""
    data = json.loads(api_text(method, url, *args))
    if not data.get('success'):
        raise SystemExit(f'{method} {url} failed: {data.get("errors")}')
    return data


def api_text(method, url, *args):
    """The reply body as text (the DNS export is a BIND file, not JSON)."""
    cmd = ['curl', '-sS', '-X', method, url]
    token = os.environ.get('CLOUDFLARE_API_TOKEN')
    hdr = None
    if token:
        # The token goes to curl in a private temp file (curl -H @file), never on the command line,
        # where other processes on the machine could read it.
        fd, hdr = tempfile.mkstemp(prefix='cf-auth-')
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, 'w') as f:
            f.write(f'authorization: Bearer {token}\n')
        cmd += ['-H', f'@{hdr}']
    try:
        out = subprocess.run(cmd + list(args), capture_output=True, text=True, check=True).stdout
    finally:
        if hdr:
            os.unlink(hdr)
    return out


TEXT_EXT = {'html', 'css', 'js', 'txt', 'xml', 'svg', 'json'}


def dist_files():
    for dp, _, fs in os.walk(DIST):
        for f in fs:
            path = os.path.join(dp, f)
            key = os.path.relpath(path, DIST).replace(os.sep, '/')
            # _redirects goes into the Worker (redirects()); _headers is the Pages file, whose rules worker.js sets
            # itself. Neither is ever a served file.
            if key not in ('_redirects', '_headers'):
                yield key, path


BUILD_FILE = 'build.txt'


def build_text_module(td, build):
    """Pages, CSS, JS and other text files ship inside the Worker itself (no KV writes).
    build.txt (CTO, 2026-12-18): the deployed commit's full hash and nothing else, added here, to the same module every
    page is served from, so it changes exactly when the pages do. It is added at deploy, never written into dist/, so
    the build, its tests and the stored page list never see it. A dist/build.txt would be ambiguous, so it stops."""
    if not BUILD_ID_RE.match(build or ''):
        raise SystemExit(f'build.txt needs the full 40-character commit hash, got {build!r}. Nothing was uploaded.')
    site = {}
    for key, path in dist_files():
        if key == BUILD_FILE:
            raise SystemExit(f'dist/{BUILD_FILE} exists, but that name is the deploy\'s own build marker. Nothing was uploaded.')
        if key.rsplit('.', 1)[-1].lower() in TEXT_EXT:
            site[key] = open(path, encoding='utf-8').read()
    site[BUILD_FILE] = build
    mpath = os.path.join(td, 'site.js')
    open(mpath, 'w', encoding='utf-8').write('export default ' + json.dumps(site, ensure_ascii=False) + ';\n')
    return mpath, len(site)


def file_hash(raw):
    return hashlib.sha256(raw).hexdigest()


def binary_files():
    """The files that go to KV (everything in dist/ that is not bundled as text), as (key, bytes)."""
    for key, path in dist_files():
        if key.rsplit('.', 1)[-1].lower() not in TEXT_EXT:
            yield key, open(path, 'rb').read()


def asset_manifest():
    """Every KV file in this build, key -> sha256. Shipped to the Worker as assets.js: it serves a KV key only when the
    key is in this list (deploy/worker.js), so a file dropped from the build (a held or ruled-out photo) stops being
    served at the next deploy, though its old copy stays in KV."""
    return {key: file_hash(raw) for key, raw in binary_files()}


# Vite's own output folder: every name there carries a hash of the file, so an existing key with no hash recorded (one
# uploaded before hashes were recorded, 2026-12-19) is the same file. Everywhere else the name says nothing about the
# bytes (og/basketball.jpg, video/, favicons), so a missing or different hash means upload.
HASHED_DIR = '_astro/'
# Free plan: 1,000 KV writes a day (each key in a bulk write counts). One deploy stops before writing if it needs more
# than this, so a few deploys a day still fit.
MAX_WRITES = 900


def needs_upload(key, sha, have):
    """have: key -> metadata (or None) from the KV list. True when the stored copy is missing or not these bytes."""
    if key not in have:
        return True
    stored = (have[key] or {}).get('sha256')
    if stored is None:
        return not key.startswith(HASHED_DIR)
    return stored != sha


def existing_keys(api_base=None, namespace=None):
    """Every key in the site namespace with its metadata ({'sha256': ...} for files uploaded since 2026-12-19).
    api_base and namespace: the test site's unless given (deploy/deploy-live.py passes production's)."""
    api_base, namespace = api_base or API, namespace or NAMESPACE
    keys, cursor = {}, ''
    while True:
        url = f'{api_base}/storage/kv/namespaces/{namespace}/keys?limit=1000' + (f'&cursor={cursor}' if cursor else '')
        # Through api_full: the token goes in a private header file, never on curl's command line (reviewer, 2026-12-19).
        data = api_full('GET', url)
        keys.update((k['name'], k.get('metadata')) for k in data['result'])
        cursor = (data.get('result_info') or {}).get('cursor') or ''
        if not cursor:
            return keys


def upload_files(api_base=None, namespace=None, max_writes=None):
    """Images, fonts and video go to KV. The upload decides by content (2026-12-19): each file's sha256 is kept in its
    KV metadata, and a file is written when its key is missing or the stored hash differs. Before this, any existing key
    was skipped, so files whose names never change (og/<slug>.jpg) stayed frozen at their first upload. Unchanged files
    are not rewritten, which keeps each deploy under the free plan's 1,000 KV writes a day (MAX_WRITES).
    api_base and namespace: the test site's unless given (deploy/deploy-live.py passes production's). max_writes: the
    cap for this deploy; MAX_WRITES (the test site's free-plan cap) unless given (deploy-live.py passes its own)."""
    api_base, namespace = api_base or API, namespace or NAMESPACE
    cap = MAX_WRITES if max_writes is None else max_writes
    why = 'free plan: 1,000 KV writes a day' if max_writes is None else 'the real-site cap per deploy'
    have = existing_keys(api_base, namespace)
    todo = []
    for key, raw in binary_files():
        if len(raw) > 25 * 1024 * 1024:
            raise SystemExit(f'{key} is over the 25 MB KV limit')
        sha = file_hash(raw)
        if needs_upload(key, sha, have):
            todo.append((key, raw, sha))
    if len(todo) > cap:
        raise SystemExit(f'{len(todo)} files need writing, over the {cap} a deploy may use ({why}). Nothing was uploaded.')
    items, size, batches = [], 0, []
    for key, raw, sha in todo:
        enc = base64.b64encode(raw).decode()
        if size + len(enc) > BATCH_BYTES and items:
            batches.append(items); items, size = [], 0
        items.append({'key': key, 'value': enc, 'base64': True, 'metadata': {'sha256': sha}})
        size += len(enc)
    if items:
        batches.append(items)
    total = sum(len(b) for b in batches)
    for i, batch in enumerate(batches, 1):
        with tempfile.NamedTemporaryFile('w', suffix='.json', delete=False) as tf:
            json.dump(batch, tf)
        try:
            api('PUT', f'{api_base}/storage/kv/namespaces/{namespace}/bulk',
                '-H', 'content-type: application/json', '--data-binary', f'@{tf.name}')
        finally:
            os.unlink(tf.name)
        print(f'  uploaded batch {i}/{len(batches)} ({len(batch)} files)')
    return total


def redirects():
    out = {}
    path = os.path.join(DIST, '_redirects')
    if os.path.exists(path):
        for line in open(path):
            parts = line.split()
            if len(parts) >= 2 and not line.startswith('#'):
                out[parts[0]] = parts[1]
    return out


EVENTS_NS_TITLE = 'hype-athletics-preview-events'   # the reader's saved lists (server/events.js); preview only


def events_namespace():
    # The preview's own KV namespace for the LeagueApps reader (CTO: not shared with the site files). Found by title,
    # made once if missing. The live site has no such namespace and no reader.
    page = 1
    while True:
        res = api('GET', f'{API}/storage/kv/namespaces?per_page=100&page={page}')
        for ns in res or []:
            if ns.get('title') == EVENTS_NS_TITLE:
                return ns['id']
        if not res or len(res) < 100:
            break
        page += 1
    made = api('POST', f'{API}/storage/kv/namespaces', '-H', 'content-type: application/json',
               '--data', json.dumps({'title': EVENTS_NS_TITLE}))
    print(f'  made KV namespace {EVENTS_NS_TITLE}')
    return made['id']


def worker_source(preview, noindex_host='', canonical_host=''):
    """deploy/worker.js with the deploy's placeholders filled. The test site: preview=True and no hosts. Production
    (deploy/deploy-live.py): preview=False, its staging hostname (noindex until cutover) and its real domain."""
    src = open(os.path.join(ROOT, 'deploy', 'worker.js')).read()
    return (src.replace('__REDIRECTS__', json.dumps(redirects())).replace('__PREVIEW__', 'true' if preview else 'false')
            .replace('__NOINDEX_HOST__', json.dumps(noindex_host)).replace('__CANONICAL_HOST__', json.dumps(canonical_host)))


def upload_worker(build):
    events_ns = events_namespace()
    src = worker_source(True)
    meta = {
        'main_module': 'worker.js',
        'compatibility_date': '2025-01-01',
        'bindings': [
            {'type': 'kv_namespace', 'name': 'SITE', 'namespace_id': NAMESPACE},
            {'type': 'kv_namespace', 'name': 'DAYPASS', 'namespace_id': DAYPASS_NS},
            # "Next at HYPE" from LeagueApps (server/events.js), test site only (Jamal's standing go, 2026-12-17).
            # Keys are secrets set by hand per site: LEAGUEAPPS_KEY_55429 (Dearborn Heights), LEAGUEAPPS_KEY_55430
            # (Wayne). Reading is on (it does nothing for a site with no key); showing stays off until the Chief of
            # Staff has checked the field names in the saved status record.
            {'type': 'kv_namespace', 'name': 'EVENTS', 'namespace_id': events_ns},
            {'type': 'plain_text', 'name': 'LEAGUEAPPS_EVENTS_ENABLED', 'text': 'true'},
            {'type': 'plain_text', 'name': 'LEAGUEAPPS_EVENTS_SHOW', 'text': ''},
            # Sign-up records, locks and limits (server/joinstore.js): D1 hype-join-preview, made from deploy/join-schema.sql.
            {'type': 'd1', 'name': 'JOIN_DB', 'id': 'd50d4aba-b59f-4e1b-a1ff-517dd098d70d'},
            # Preview only: lower ABC call cap (the preview reads live ABC on a public URL). The live site keeps its own.
            {'type': 'plain_text', 'name': 'ABC_DAILY_CAP', 'text': '300'},
            # Preview only: Meta Events Manager "Test events" code for HYPE's dataset (not a secret).
            # (Secrets set by hand, not here: JOIN_EVENT_SALT, META_PIXEL_ID, META_CAPI_TOKEN.)
            {'type': 'plain_text', 'name': 'META_TEST_EVENT_CODE', 'text': 'TEST54916'},
            # Meta Conversions API switch: off until General Counsel answers (CTO, 2026-12-16). Off = skipped:disabled.
            {'type': 'plain_text', 'name': 'META_CAPI_ENABLED', 'text': 'false'},
            # ABC salesperson for online sign-ups, per gym: JSON {"9554": "<employee GUID>", "9553": "<employee GUID>"},
            # ids from GET /{club}/employees/salespersons. Empty = paid-in-full plans that require one stay hidden.
            # Which employee gets online sales is HYPE's choice (Ali), not ours.
            {'type': 'plain_text', 'name': 'JOIN_SALESPERSON_MAP', 'text': ''},
            # Launch guard (General Counsel): no online sale until both are set. Empty until HYPE supplies them.
            {'type': 'plain_text', 'name': 'JOIN_PIF_ENABLED', 'text': ''},   # pay in full off until a test join in ABC
            {'type': 'plain_text', 'name': 'JOIN_ONE_MONTH_ENABLED', 'text': ''},   # One Month off until counsel passes its key terms
            {'type': 'plain_text', 'name': 'JOIN_CARD_DRAFT_SECOND_PASS', 'text': ''},   # second Pay Page pass for the monthly card off until turned on (technical reviewer, 2026-12-21)
            {'type': 'plain_text', 'name': 'JOIN_DESK_PASS_PREVIEW', 'text': 'true'},   # the front desk pass on the test site, for review; no ABC write there (server/join.js abcProspectWrites)
            {'type': 'plain_text', 'name': 'JOIN_REFUSED_TO_PROSPECT', 'text': ''},   # prospect after a definite refusal: off; writes to ABC, needs Jamal's go (2026-12-27)
            {'type': 'plain_text', 'name': 'DESK_PASS_EMAIL', 'text': ''},   # the pass emailed to the person: off until legal and Jamal pass it (2026-12-27)
            {'type': 'plain_text', 'name': 'TOUR_TO_ABC', 'text': ''},   # a tour request as an ABC prospect: off; writes to ABC, needs Jamal's go (2026-12-28)
            {'type': 'plain_text', 'name': 'JOIN_AGREEMENT_URL', 'text': ''},
            # Preview only: show verification codes on screen until SMS/email providers are configured.
            {'type': 'plain_text', 'name': 'DAYPASS_DEMO', 'text': ''},   # off (Jamal, 2026-12-16): no codes on screen; day passes need real SMS + email
            # Lead alerts on the preview: marked TEST, logo and links point at the preview address.
            {'type': 'plain_text', 'name': 'LEAD_TEST', 'text': 'true'},
            {'type': 'plain_text', 'name': 'SITE_URL', 'text': f'https://{HOSTNAME}'},
            # Online sign-up API on the preview: plans, terms and ABC's Pay Page. Write switches
            # (ABC_AGREEMENTS_ENABLED, ABC_PROSPECTS_ENABLED) stay unset until Jamal's go. ABC keys, if added,
            # go in as secrets by hand (ABC_APP_ID, ABC_APP_KEY); without them the page shows labeled sample plans.
            {'type': 'plain_text', 'name': 'JOIN_ENABLED', 'text': 'true'},
            # Preview only: pretend it is Jan 3, 2027 so the New Year offer cards can be reviewed. Remove to see
            # the real-date behavior. Never set on the live site.
            {'type': 'plain_text', 'name': 'JOIN_TEST_DATE', 'text': os.environ.get('HYPE_TEST_DATE') or '2026-12-31'},
            # Marks this Worker as the preview: the only place JOIN_TEST_DATE is honored.
            {'type': 'plain_text', 'name': 'JOIN_PREVIEW', 'text': 'true'},
            # ABC sandbox club 9003 at the unlinked /join/?club=9003 (server/abc.js sandboxOn). OFF until Jamal's go for
            # the sandbox test; "true" opens only the $0 Cash plan, no card. Never set on the live site.
            {'type': 'plain_text', 'name': 'JOIN_SANDBOX', 'text': ''},
            # Sandbox sales (POST /members/agreements for club 9003 only). OFF until Jamal's go. ABC_AGREEMENTS_ENABLED
            # stays off during the sandbox test, so HYPE's gyms can't sell.
            {'type': 'plain_text', 'name': 'JOIN_SANDBOX_WRITES', 'text': ''},
            # JOIN_SANDBOX_KEY is a Worker SECRET (32+ characters) that Jamal enters himself; never here, never in git.
            # Without it the sandbox club answers 404. For the sandbox runs JOIN_AGREEMENT_URL is
            # https://hypeathletics.xrev.co/join-test-agreement/ (src/pages/join-test-agreement.astro, test site only).
            # Staff sign-up alerts while testing: HYPE marketing inbox only (Jamal, 2026-12-16).
            {'type': 'plain_text', 'name': 'JOIN_ALERT_TO', 'text': 'marketing@hypeathletics.org'},
            # The commit this upload is (full 40-character hash): /api/join/version answers it, and the deploy's check
            # compares it with what it deployed (CTO, 2026-12-18).
            {'type': 'plain_text', 'name': 'JOIN_BUILD_ID', 'text': build},
        ],
        # Secrets set by hand on the Worker (LEAD_RESEND_API_KEY, LEAD_ALERT_TO, LEAD_FROM) survive a redeploy.
        'keep_bindings': ['secret_text'],
    }
    put_worker(SCRIPT, src, meta, build)


def put_worker(script, src, meta, build, api_base=None):
    """Upload the Worker: worker.js, the server modules, the pages (site.js) and the KV file list (assets.js). One list
    of modules for the test site and production (deploy/deploy-live.py), so the two can't drift."""
    api_base = api_base or API
    with tempfile.TemporaryDirectory() as td:
        wpath = os.path.join(td, 'worker.js')
        open(wpath, 'w').write(src)
        mpath = os.path.join(td, 'metadata.json')
        open(mpath, 'w').write(json.dumps(meta))
        dpath = os.path.join(ROOT, 'server', 'daypass.js')
        lpath = os.path.join(ROOT, 'server', 'lead.js')
        jpath = os.path.join(ROOT, 'server', 'join.js')
        apath = os.path.join(ROOT, 'server', 'abc.js')
        spath, n = build_text_module(td, build)
        print(f'  bundling {n} pages and text files into the worker (with /{BUILD_FILE})')
        # The KV files this build has (asset_manifest): the Worker serves no other KV key.
        assets = asset_manifest()
        apath2 = os.path.join(td, 'assets.js')
        open(apath2, 'w', encoding='utf-8').write('export default ' + json.dumps(assets) + ';\n')
        print(f'  {len(assets)} KV files listed for the worker (assets.js)')
        api('PUT', f'{api_base}/workers/scripts/{script}',
            '-F', f'metadata=@{mpath};type=application/json',
            '-F', f'worker.js=@{wpath};filename=worker.js;type=application/javascript+module',
            '-F', f'daypass.js=@{dpath};filename=daypass.js;type=application/javascript+module',
            '-F', f'lead.js=@{lpath};filename=lead.js;type=application/javascript+module',
            '-F', f'join.js=@{jpath};filename=join.js;type=application/javascript+module',
            '-F', f'abc.js=@{apath};filename=abc.js;type=application/javascript+module',
            '-F', f'joinstore.js=@{os.path.join(ROOT, "server", "joinstore.js")};filename=joinstore.js;type=application/javascript+module',
            # The /join/ flow rules, shared with the page (src/lib/join-flow.mjs re-exports this file).
            '-F', f'join-flow.mjs=@{os.path.join(ROOT, "server", "join-flow.mjs")};filename=join-flow.mjs;type=application/javascript+module',
            '-F', f'contact-rules.mjs=@{os.path.join(ROOT, "server", "contact-rules.mjs")};filename=contact-rules.mjs;type=application/javascript+module',
            # The typed membership prices for the price guard (src/data/membership-tiers.mjs re-exports this file).
            '-F', f'membership-tiers.mjs=@{os.path.join(ROOT, "server", "membership-tiers.mjs")};filename=membership-tiers.mjs;type=application/javascript+module',
            '-F', f'events.js=@{os.path.join(ROOT, "server", "events.js")};filename=events.js;type=application/javascript+module',
            '-F', f'events-shape.mjs=@{os.path.join(ROOT, "server", "events-shape.mjs")};filename=events-shape.mjs;type=application/javascript+module',
            # Programs that end themselves: the day rules and the fold, shared with the build (integrations/strip-comments.mjs).
            '-F', f'dated.mjs=@{os.path.join(ROOT, "server", "dated.mjs")};filename=dated.mjs;type=application/javascript+module',
            '-F', f'site.js=@{spath};filename=site.js;type=application/javascript+module',
            '-F', f'assets.js=@{apath2};filename=assets.js;type=application/javascript+module')


BUILD_TESTS = ['tests/build-join-links.test.mjs', 'tests/build-share.test.mjs', 'tests/build-home.test.mjs']


# Stored live records, one per mode (technical reviewer, 2026-12-19): a joining-on and a joining-off release both pass
# from the same commit. The tests pick the file by the build stamp's joinOnline (tests/build-stamp-of.mjs liveFixture).
def live_fixtures(join_online):
    tag = 'on' if join_online else 'off'
    return [(f'tests/fixtures/live-pages.{tag}.json', 'the live pages'),
            (f'tests/fixtures/live-og-sources.{tag}.json', 'the share photos')]


def stamp_join_online(path=None):
    """joinOnline from the build's own stamp (.astro/build-stamp.json). A missing stamp or no true/false value stops."""
    p = path or os.path.join(ROOT, '.astro', 'build-stamp.json')
    try:
        v = json.load(open(p, encoding='utf-8')).get('joinOnline')
    except (OSError, ValueError, AttributeError):
        raise SystemExit('.astro/build-stamp.json is missing or unreadable: build first. Nothing was uploaded.')
    if not isinstance(v, bool):
        raise SystemExit('.astro/build-stamp.json has no joinOnline true/false value: build again. Nothing was uploaded.')
    return v


def check_build(mode):
    """Run the built-site tests on dist/ and refuse to go on if any fails (CTO). mode is 'preview' or 'live'.
    The live deploy path (Cloudflare Pages, not this script) must run the same: npm run build, then
    HYPE_BUILD=live node --test tests/build-join-links.test.mjs tests/build-share.test.mjs tests/build-home.test.mjs,
    before upload, with HYPE_WRITE_LIVE_MANIFEST and HYPE_WRITE_OG_SOURCES unset, the stored records for the build's
    own mode present (live_fixtures), and the build made with HYPE_BUILD_DATE set to the manifest's buildDate
    (README, release steps)."""
    print(f'Checking the built site ({mode})…')
    # The manifest test can't be bypassed here (CTO): its write mode writes and passes, so it is refused, and a live
    # check needs the stored records for the build's mode (the tests themselves also fail without them).
    if os.environ.get('HYPE_WRITE_LIVE_MANIFEST'):
        raise SystemExit('HYPE_WRITE_LIVE_MANIFEST is set: that mode rewrites the manifest instead of checking. Unset it; nothing was uploaded.')
    if os.environ.get('HYPE_WRITE_OG_SOURCES'):
        raise SystemExit('HYPE_WRITE_OG_SOURCES is set: that mode rewrites the stored share photos instead of checking. Unset it; nothing was uploaded.')
    if mode == 'live':
        for rel, what in live_fixtures(stamp_join_online()):
            if not os.path.exists(os.path.join(ROOT, rel)):
                raise SystemExit(f'{rel} is missing: {what} cannot be checked. Nothing was uploaded.')
    env = dict(os.environ, HYPE_BUILD=mode, HYPE_DIST=DIST)
    r = subprocess.run(['node', '--test', *BUILD_TESTS], cwd=ROOT, env=env)
    if r.returncode != 0:
        raise SystemExit('Built-site tests failed: nothing was uploaded.')


BUILD_ID_RE = re.compile(r'^[0-9a-f]{40}$')


def build_id():
    """The commit being deployed: the full 40-character hash. HYPE_BUILD_ID if set (a clean export without .git),
    else git rev-parse HEAD on a clean tree. Anything else stops the deploy before upload."""
    given = os.environ.get('HYPE_BUILD_ID', '').strip().lower()
    if given:
        if not BUILD_ID_RE.match(given):
            raise SystemExit(f'HYPE_BUILD_ID must be the full 40-character commit hash, got {given!r}. Nothing was uploaded.')
        return given
    try:
        head = subprocess.run(['git', 'rev-parse', 'HEAD'], cwd=ROOT, capture_output=True, text=True, check=True).stdout.strip().lower()
        dirty = subprocess.run(['git', 'status', '--porcelain', '--untracked-files=no'], cwd=ROOT, capture_output=True, text=True, check=True).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        raise SystemExit('No build id: set HYPE_BUILD_ID to the full commit hash (no git here). Nothing was uploaded.')
    if dirty:
        raise SystemExit('The working tree has uncommitted changes, so HEAD is not what was built. Set HYPE_BUILD_ID or commit. Nothing was uploaded.')
    if not BUILD_ID_RE.match(head):
        raise SystemExit(f'git rev-parse HEAD gave {head!r}, not a 40-character hash. Nothing was uploaded.')
    return head


def check_new_worker(base, want, tries=15, wait=10, need=3, opener=None, sleep=None, clock=None):
    """Prove the Worker just uploaded is the one answering (CTO, 2026-12-18), before the warm-up or any read-back.
    Each try reads two addresses: /api/join/version (Worker code; never reads ABC or the database) must answer
    build == the commit being deployed, and /build.txt (bundled with the pages, build_text_module) must be exactly that
    hash. It passes only when both match on `need` tries in a row, about `wait` seconds apart: one good read proved
    little (on 2026-12-18 the version check passed and new pages still 404'd for under a minute, likely because not
    every edge had the new Worker yet; unverified). A miss on either resets the run. The time each address first
    matched is printed. Fails after `tries` with both last answers and the deployed id. Returns the ABC calls the
    check cost, summed from each version reply's x-abc-calls header (0 by design), or None if any header was missing."""
    import time, urllib.request
    get = opener or (lambda req: urllib.request.urlopen(req, timeout=15))
    nap = sleep or time.sleep
    now = clock or (lambda: time.strftime('%H:%M:%S'))
    root = base.rstrip('/')
    vurl, turl = f'{root}/api/join/version', f'{root}/{BUILD_FILE}'
    hdr = {'user-agent': 'hype-preview-deploy-check', 'cache-control': 'no-cache'}
    first = {}
    run, total, unknown = 0, 0, False
    last_v = last_t = ''
    for i in range(tries):
        v_ok = t_ok = False
        try:
            with get(urllib.request.Request(vurl, headers=hdr)) as r:
                body = json.loads(r.read().decode('utf-8'))
                calls = abc_calls(r)
            if calls is None:
                unknown = True
            else:
                total += calls
            got = body.get('build') if isinstance(body, dict) else None
            v_ok = got == want
            last_v = f'build {got!r}'
        except Exception as e:   # an HTTP error or the network
            last_v = type(e).__name__
        try:
            with get(urllib.request.Request(turl, headers=hdr)) as r:
                text = r.read().decode('utf-8')
            t_ok = text == want
            last_t = f'{BUILD_FILE} {text[:60]!r}'
        except Exception as e:
            last_t = type(e).__name__
        for name, ok in (('version', v_ok), (BUILD_FILE, t_ok)):
            if ok and name not in first:
                first[name] = (i + 1, now())
                print(f'  {name} first answered the deployed build on try {i + 1}, {first[name][1]}')
        run = run + 1 if (v_ok and t_ok) else 0
        if run >= need:
            print(f'  new Worker answering ({vurl} and {turl}, {need} tries in a row, ending try {i + 1}): build {want}')
            return None if unknown else total
        if i < tries - 1:
            nap(wait)
    raise SystemExit(f'The upload went through, but {vurl} and {turl} did not both answer the deployed build on {need} tries '
                     f'in a row ({last_v}; {last_t}). Deployed: {want}. The new Worker is not proven to be live. Check by hand.')


def main():
    if not os.path.exists(os.path.join(DIST, 'index.html')):
        raise SystemExit('dist/ is empty. Run: PUBLIC_PREVIEW=1 npm run build')
    build = build_id()
    print(f'Deploying build {build}')
    check_build('preview')
    print('Uploading new and changed images, fonts and video to KV…')
    n = upload_files()
    print(f'  {n} files written')
    print('Uploading worker…')
    upload_worker(build)
    # Weekly purge of year-old contact details (deploy/worker.js scheduled): Mondays 09:00 UTC.
    # Daily 10:00 UTC: the LeagueApps reader (server/events.js EVENTS_CRON; must match it exactly).
    # NOT here, on purpose:
    # - the 15-minute follow-up of unsettled sign-ups ('*/15 * * * *', server/join.js reconcileStale). The account's free
    #   plan allows 5 cron triggers in all (Cloudflare error 10072, 2026-12-19): the real site needs that one, so the test
    #   Worker must never take it back. Test-site sign-ups are followed up by hand.
    # - the plan refresh (server/join.js PLANS_REFRESH_CRON). Every ABC read is billed and Jamal has not approved
    #   scheduled reads; tests/plans-refresh.test.mjs fails if it is added.
    api('PUT', f'{API}/workers/scripts/{SCRIPT}/schedules', '-H', 'content-type: application/json',
        '--data', json.dumps([{'cron': '0 9 * * 1'}, {'cron': '0 10 * * *'}]))
    api('POST', f'{API}/workers/scripts/{SCRIPT}/subdomain', '-H', 'content-type: application/json', '--data', '{"enabled": true}')
    sub = api('GET', f'{API}/workers/subdomain')['subdomain']
    print(f'Live at https://{SCRIPT}.{sub}.workers.dev/')
    if '--skip-domain' not in sys.argv:
        api('PUT', f'{API}/workers/domains', '-H', 'content-type: application/json', '--data',
            json.dumps({'environment': 'production', 'hostname': HOSTNAME, 'service': SCRIPT, 'zone_id': ZONE}))
        print(f'Custom domain: https://{HOSTNAME}/')
    print('Checking the new Worker answers…')
    base = f'https://{HOSTNAME}' if '--skip-domain' not in sys.argv else f'https://{SCRIPT}.{sub}.workers.dev'
    check_calls = check_new_worker(base, build)
    # Warm-up (CTO): both gyms' saved plan lists, so /api/join/prices has them before visitors arrive. Billed only when
    # a saved list is cold or its format version moved (about 23 ABC calls for both gyms); 0 when fresh. Each gym's line
    # says which and how many ABC calls it cost (deploy/warm_plans.py). A failure is reported and fails the run, after
    # the upload (which stands). The total line counts every billed ABC read this deploy made (CTO, 2026-12-18).
    print('Warming both gyms\' plan lists…')
    res = warm(base)
    print(total_line([check_calls] + [n for _, _, _, n in res]))
    bad = [c for c, _, ok, _ in res if not ok]
    if bad:
        raise SystemExit(f'Uploaded and live, but the warm-up read FAILED for {", ".join(bad)}: those gyms show the front-desk card until /join/ reads them. Check by hand.')


if __name__ == '__main__':
    main()
