#!/usr/bin/env python3
"""Deploy the REAL site (hypeathletics.org) as its own Cloudflare Worker. Written 2026-12-19, NOT RUN.

Rules (technical reviewer, 2026-12-19). Nobody runs this without Jamal's go; the reviewer reads it before any run.
- Production is a Worker, not Pages: the same deploy/worker.js and server/ modules as the test site (deploy-preview.py
  put_worker, one module list), with its own Worker, its own D1 and its own KV, in HYPE's Cloudflare account.
- Build once, deploy twice:
    1. `stage`: the real-site dist/ (built once) goes to the production Worker, reachable ONLY on the staging hostname,
       which answers noindex. Its file record (every dist/ file's sha256) is kept outside dist/.
    2. `cutover` (Jamal's go): no new build and no new upload. It checks that dist/ is byte-identical to what staging got
       and that the Worker answers this commit, then attaches hypeathletics.org and www (Workers Custom Domains; www
       forwards to the bare domain in worker.js) and removes the staging hostname.
- Refuses unless: dist/ is a real-site build (its home page has no noindex; the live build tests pass); the commit is a
  clean HEAD or HYPE_BUILD_ID, and the Worker's /build.txt and /api/join/version answer it after upload; no sandbox
  setting anywhere (environment, bindings, or a secret on the Worker).
- Write switches stay off (none are bound). JOIN_ENABLED is off: the membership picker shows the front-desk state.
- Secrets are entered by Jamal on the Worker, never here (keep_bindings keeps them across deploys).
- workers.dev is turned off. Cron: the weekly contact purge only. The plan refresh needs Jamal's yes; the 15-minute
  sign-up follow-up is not scheduled while online joining is off.

Settings (environment; no defaults, because each is HYPE's account and the person running it chooses):
  CLOUDFLARE_API_TOKEN   a token for HYPE's account (Workers Scripts, Workers KV, D1 read, Workers Routes / Domains)
  HYPE_CF_ACCOUNT        HYPE's Cloudflare account id
  HYPE_CF_ZONE           the hypeathletics.org zone id (the domain must be on Cloudflare first; DNS is at GoDaddy today)
  HYPE_LIVE_STAGING_HOST the staging hostname, a subdomain of hypeathletics.org (e.g. staging.hypeathletics.org)

Usage (from hype-athletics/):
    npm run build                     # real-site build: no PUBLIC_PREVIEW
    python3 deploy/deploy-live.py stage
    python3 deploy/deploy-live.py cutover --jamal-said-go
"""
import importlib.util, json, os, sys, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location('deploy_preview', os.path.join(HERE, 'deploy-preview.py'))
dp = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(dp)   # shared pieces only; nothing in it runs on import

ROOT, DIST = dp.ROOT, dp.DIST
SCRIPT = 'hype-athletics-live'
DOMAIN = 'hypeathletics.org'
SITE_NS_TITLE = 'hype-athletics-live-site'
DAYPASS_NS_TITLE = 'hype-athletics-live-daypass'
D1_NAME = 'hype-join-live'
# The file record of what staging got, per commit. Outside dist/ (the build never sees it); git-ignored.
RELEASES = os.path.join(ROOT, '.live-release')
PURGE_CRON = '0 9 * * 1'   # deploy/worker.js scheduled: purgeOldContacts. Nothing else is scheduled here.
NOINDEX_META = '<meta name="robots" content="noindex'
# Names that open test-site-only paths. Never bound, never a secret, never in the environment of a live deploy.
SANDBOX_NAMES = ('JOIN_SANDBOX', 'JOIN_SANDBOX_WRITES', 'JOIN_SANDBOX_KEY', 'JOIN_PREVIEW', 'JOIN_TEST_DATE', 'LEAD_TEST', 'DAYPASS_DEMO')


def settings(env=None):
    env = os.environ if env is None else env
    need = ['CLOUDFLARE_API_TOKEN', 'HYPE_CF_ACCOUNT', 'HYPE_CF_ZONE', 'HYPE_LIVE_STAGING_HOST']
    missing = [k for k in need if not str(env.get(k, '')).strip()]
    if missing:
        raise SystemExit(f'Missing settings: {", ".join(missing)}. Nothing was uploaded.')
    host = env['HYPE_LIVE_STAGING_HOST'].strip().lower()
    if not host.endswith('.' + DOMAIN) or host in (DOMAIN, 'www.' + DOMAIN):
        raise SystemExit(f'HYPE_LIVE_STAGING_HOST must be a subdomain of {DOMAIN} other than www, got {host!r}. Nothing was uploaded.')
    return {'account': env['HYPE_CF_ACCOUNT'].strip(), 'zone': env['HYPE_CF_ZONE'].strip(), 'staging': host,
            'api': f'https://api.cloudflare.com/client/v4/accounts/{env["HYPE_CF_ACCOUNT"].strip()}'}


def refusals(env, index_html, bindings=(), secret_names=()):
    """Every reason this deploy must not go on ([] when none). Pure, so the tests can check each one."""
    out = []
    # The same rule as src/lib/build-mode.mjs: exactly "1" is the test-site build.
    if str(env.get('PUBLIC_PREVIEW', '')) == '1':
        out.append('PUBLIC_PREVIEW is "1": that is the test-site build')
    for k in SANDBOX_NAMES:
        if str(env.get(k, '')).strip():
            out.append(f'{k} is set in the environment')
    if NOINDEX_META in index_html:
        out.append('dist/index.html has the noindex tag: dist/ is a test-site build')
    for b in bindings:
        if b.get('name') in SANDBOX_NAMES:
            out.append(f'the Worker would get {b["name"]}')
        if b.get('name') in ('ABC_AGREEMENTS_ENABLED', 'ABC_PROSPECTS_ENABLED') and str(b.get('text', '')).strip():
            out.append(f'{b["name"]} is set: write switches stay off')
    for n in secret_names:
        if n in SANDBOX_NAMES:
            out.append(f'the Worker has a secret named {n}: delete it first')
    return out


def file_record():
    """Every file in dist/ (pages, _redirects and _headers included), key -> sha256: what this deploy is made of."""
    rec = {}
    for dpath, _, files in os.walk(DIST):
        for f in files:
            p = os.path.join(dpath, f)
            rec[os.path.relpath(p, DIST).replace(os.sep, '/')] = dp.file_hash(open(p, 'rb').read())
    return rec


def record_path(build):
    return os.path.join(RELEASES, f'{build}.json')


def same_release(saved, now):
    """The files that differ between what staging got and dist/ now ([] when byte-identical)."""
    keys = set(saved) | set(now)
    return sorted(k for k in keys if saved.get(k) != now.get(k))


def bindings(build, site_ns, daypass_ns, d1_id):
    return [
        {'type': 'kv_namespace', 'name': 'SITE', 'namespace_id': site_ns},
        {'type': 'kv_namespace', 'name': 'DAYPASS', 'namespace_id': daypass_ns},
        {'type': 'd1', 'name': 'JOIN_DB', 'id': d1_id},
        {'type': 'plain_text', 'name': 'SITE_URL', 'text': f'https://{DOMAIN}'},
        # Online joining off (src/data/site.ts joinOnlineEnabled): /api/join answers not_found, the picker shows the
        # front desk. Turning it on is its own change with Jamal's go.
        {'type': 'plain_text', 'name': 'JOIN_ENABLED', 'text': ''},
        # Meta Conversions API off until General Counsel answers (as on the test site).
        {'type': 'plain_text', 'name': 'META_CAPI_ENABLED', 'text': 'false'},
        {'type': 'plain_text', 'name': 'JOIN_BUILD_ID', 'text': build},
    ]


def namespace_by_title(api_base, title, make=True):
    page = 1
    while True:
        res = dp.api('GET', f'{api_base}/storage/kv/namespaces?per_page=100&page={page}')
        for ns in res or []:
            if ns.get('title') == title:
                return ns['id']
        if not res or len(res) < 100:
            break
        page += 1
    if not make:
        return None
    made = dp.api('POST', f'{api_base}/storage/kv/namespaces', '-H', 'content-type: application/json', '--data', json.dumps({'title': title}))
    print(f'  made KV namespace {title}')
    return made['id']


def d1_by_name(api_base):
    res = dp.api('GET', f'{api_base}/d1/database?name={D1_NAME}') or []
    for db in res:
        if db.get('name') == D1_NAME:
            return db['uuid']
    raise SystemExit(f'D1 database {D1_NAME} not found. Create it and apply deploy/join-schema.sql first. Nothing was uploaded.')


def worker_secrets(api_base):
    try:
        return [s.get('name') for s in (dp.api('GET', f'{api_base}/workers/scripts/{SCRIPT}/secrets') or [])]
    except SystemExit:
        return []   # no Worker yet: no secrets


def domains(api_base, hostname):
    return dp.api('GET', f'{api_base}/workers/domains?hostname={hostname}') or []


def attach(cfg, hostname):
    dp.api('PUT', f'{cfg["api"]}/workers/domains', '-H', 'content-type: application/json', '--data',
           json.dumps({'environment': 'production', 'hostname': hostname, 'service': SCRIPT, 'zone_id': cfg['zone']}))
    print(f'  attached https://{hostname}/')


def robots_header(url):
    req = urllib.request.Request(url, headers={'user-agent': 'hype-live-deploy-check', 'cache-control': 'no-cache'})
    with urllib.request.urlopen(req, timeout=15) as r:
        return r.headers.get('x-robots-tag') or ''


def stage():
    cfg = settings()
    if not os.path.exists(os.path.join(DIST, 'index.html')):
        raise SystemExit('dist/ is empty. Run a real-site build: npm run build (no PUBLIC_PREVIEW). Nothing was uploaded.')
    build = dp.build_id()
    index_html = open(os.path.join(DIST, 'index.html'), encoding='utf-8').read()
    secrets = worker_secrets(cfg['api'])
    bad = refusals(os.environ, index_html, secret_names=secrets)
    if bad:
        raise SystemExit('Refused: ' + '; '.join(bad) + '. Nothing was uploaded.')
    dp.check_build('live')
    print(f'Staging build {build} on https://{cfg["staging"]}/ (noindex)')
    dp.api('GET', cfg['api'])   # the token reaches HYPE's account
    site_ns = namespace_by_title(cfg['api'], SITE_NS_TITLE)
    daypass_ns = namespace_by_title(cfg['api'], DAYPASS_NS_TITLE)
    d1_id = d1_by_name(cfg['api'])
    binds = bindings(build, site_ns, daypass_ns, d1_id)
    bad = refusals(os.environ, index_html, binds, secrets)
    if bad:
        raise SystemExit('Refused: ' + '; '.join(bad) + '. Nothing was uploaded.')
    rec = file_record()
    os.makedirs(RELEASES, exist_ok=True)
    with open(record_path(build), 'w') as f:
        json.dump({'build': build, 'files': rec}, f, indent=1, sort_keys=True)
    print('Uploading new and changed images, fonts and video to KV…')
    print(f'  {dp.upload_files(cfg["api"], site_ns)} files written')
    print('Uploading worker…')
    src = dp.worker_source(False, noindex_host=cfg['staging'], canonical_host=DOMAIN)
    meta = {'main_module': 'worker.js', 'compatibility_date': '2025-01-01', 'bindings': binds, 'keep_bindings': ['secret_text']}
    dp.put_worker(SCRIPT, src, meta, build, api_base=cfg['api'])
    dp.api('PUT', f'{cfg["api"]}/workers/scripts/{SCRIPT}/schedules', '-H', 'content-type: application/json',
           '--data', json.dumps([{'cron': PURGE_CRON}]))
    dp.api('POST', f'{cfg["api"]}/workers/scripts/{SCRIPT}/subdomain', '-H', 'content-type: application/json', '--data', '{"enabled": false}')
    attach(cfg, cfg['staging'])
    print('Checking the new Worker answers…')
    dp.check_new_worker(f'https://{cfg["staging"]}', build)
    if 'noindex' not in robots_header(f'https://{cfg["staging"]}/'):
        raise SystemExit(f'https://{cfg["staging"]}/ answered without x-robots-tag noindex. Remove the staging domain by hand now.')
    print(f'Staged. Review https://{cfg["staging"]}/ ; cutover only with Jamal\'s go.')


def cutover():
    if '--jamal-said-go' not in sys.argv:
        raise SystemExit('cutover attaches hypeathletics.org: run it only with Jamal\'s go, as: cutover --jamal-said-go. Nothing changed.')
    cfg = settings()
    build = dp.build_id()
    path = record_path(build)
    if not os.path.exists(path):
        raise SystemExit(f'No staging record for {build} ({path}): stage this commit first. Nothing changed.')
    saved = json.load(open(path))
    diff = same_release(saved.get('files', {}), file_record())
    if saved.get('build') != build or diff:
        raise SystemExit(f'dist/ is not what staging got for {build} ({len(diff)} files differ, e.g. {diff[:5]}). Nothing changed.')
    index_html = open(os.path.join(DIST, 'index.html'), encoding='utf-8').read()
    bad = refusals(os.environ, index_html, secret_names=worker_secrets(cfg['api']))
    if bad:
        raise SystemExit('Refused: ' + '; '.join(bad) + '. Nothing changed.')
    # The Worker on staging still answers this commit (nobody staged another since).
    dp.check_new_worker(f'https://{cfg["staging"]}', build, tries=3, need=1)
    print(f'Cutover of {build}: attaching {DOMAIN} and www.{DOMAIN}')
    attach(cfg, DOMAIN)
    attach(cfg, f'www.{DOMAIN}')
    dp.check_new_worker(f'https://{DOMAIN}', build)
    if robots_header(f'https://{DOMAIN}/'):
        raise SystemExit(f'https://{DOMAIN}/ answers an x-robots-tag header. Check by hand; the staging domain was NOT removed.')
    for d in domains(cfg['api'], cfg['staging']):
        dp.api('DELETE', f'{cfg["api"]}/workers/domains/{d["id"]}')
        print(f'  removed https://{cfg["staging"]}/')
    print(f'Live: https://{DOMAIN}/ (build {build}).')


if __name__ == '__main__':
    step = sys.argv[1] if len(sys.argv) > 1 else ''
    if step == 'stage':
        stage()
    elif step == 'cutover':
        cutover()
    else:
        raise SystemExit('Usage: deploy-live.py stage | cutover --jamal-said-go')
