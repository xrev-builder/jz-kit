#!/usr/bin/env python3
"""Deploy the REAL site (hypeathletics.org) as its own Cloudflare Worker. Written 2026-12-19, NOT RUN.

Rules (technical reviewer, 2026-12-19). Nobody runs this without Jamal's go; the reviewer reads it before any run.
Nothing runs before hypeathletics.org's nameservers move to Cloudflare (DNS is at GoDaddy today).

Production is a Worker, not Pages: the same deploy/worker.js and server/ modules as the test site (deploy-preview.py
put_worker, one module list), with its own Worker, D1 and KV in HYPE's Cloudflare account.

Steps (build once with `npm run build`, no PUBLIC_PREVIEW; the build writes .astro/build-stamp.json):
  stage                      Before launch only. Uploads dist/ to the production Worker, reachable ONLY on the staging
                             hostname (noindex). Refuses once hypeathletics.org is attached to the Worker: after launch
                             a stage would replace the live site, so it is `release` instead.
  cutover --jamal-said-go    Launch. No build, no upload: dist/ must be byte-identical to what staging got, built at
                             most 48 hours ago. Saves the zone's DNS (BIND export) and the apex and www records, DELETES
                             the apex and www A, AAAA and CNAME records (today they point at GoDaddy's WordPress; mail
                             records such as MX and TXT are never touched), attaches hypeathletics.org and www as
                             Workers Custom Domains, waits for them to answer (certificate issuance), then removes the
                             staging hostname. On a failed wait it prints the state and the rollback.
  release --jamal-said-go    After launch: the live upload, with the same refusals, built-site tests and file record.
  rollback --jamal-said-go   Undo a cutover: detaches hypeathletics.org and www from the Worker and re-creates the apex
                             and www records exactly as saved before cutover (releases/<commit>/dns-before-cutover.json).
                             Cloudflare keeps the certificate made for the Custom Domain (Cloudflare docs, read
                             2026-12-19: it "is not automatically deleted").

Cloudflare facts used (docs read 2026-12-19): "You cannot create a Custom Domain on a hostname with an existing CNAME
DNS record"; the docs say nothing about an existing A record, so cutover removes the apex and www A/AAAA/CNAME records
itself, and that removal is part of what Jamal says go to. Cloudflare then creates the Custom Domain's own record.

Refuses before any upload when:
  - dist/ is not the build of this commit: .astro/build-stamp.json missing, a test-site build, uncommitted changes at
    build time, another commit, or any file in dist/ changed since the build (point 2);
  - dist/index.html has the noindex tag, or the live build tests fail;
  - a sandbox or test setting is set: environment, bindings, or a secret on the Worker. The Worker's secrets are read
    whenever the Worker exists; any API error stops the deploy (point 3);
  - a write switch or JOIN_ENABLED has a value (joining stays off; production never calls ABC, tests/deploy-live);
  - the D1 tables and columns differ from deploy/join-schema.sql (point 5);
  - the staging hostname already has a DNS record that is not this Worker's own Custom Domain (point 9);
  - two KV namespaces share a production title.
Every stage and release keeps dist/ (tarball), the stamp and the record in releases/<commit>/ (the HYPE client folder,
outside the repo; the newest 3 are kept).

Settings (environment; no defaults, because each is HYPE's account and the person running it chooses):
  CLOUDFLARE_API_TOKEN   its own token, entered by Jamal, scoped to HYPE's account and the hypeathletics.org zone:
                         Workers Scripts Edit, Workers KV Edit, D1 Read and query, Workers Custom Domains/Routes Edit,
                         DNS Edit (cutover and rollback change the apex and www records; stage reads them)
  HYPE_CF_ACCOUNT        HYPE's Cloudflare account id
  HYPE_CF_ZONE           the hypeathletics.org zone id
  HYPE_LIVE_STAGING_HOST the staging hostname, a subdomain of hypeathletics.org (e.g. staging.hypeathletics.org)
  HYPE_LIVE_RELEASES     optional: the releases folder (default: the HYPE client folder's releases/)
Staging is the production Worker: a form sent there reaches HYPE's real inbox and production D1. Only Jamal-approved
test submissions on staging.
"""
import datetime, importlib.util, json, os, re, shutil, sqlite3, sys, tarfile, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location('deploy_preview', os.path.join(HERE, 'deploy-preview.py'))
dp = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(dp)   # shared pieces only; nothing in it runs on import

ROOT, DIST = dp.ROOT, dp.DIST
STAMP = os.path.join(ROOT, '.astro', 'build-stamp.json')   # integrations/build-stamp.mjs
SCHEMA = os.path.join(HERE, 'join-schema.sql')
SCRIPT = 'hype-athletics-live'
DOMAIN = 'hypeathletics.org'
WWW = 'www.' + DOMAIN
SITE_NS_TITLE = 'hype-athletics-live-site'
DAYPASS_NS_TITLE = 'hype-athletics-live-daypass'
D1_NAME = 'hype-join-live'
# Fixed, not worked out from this file's place: tests and builds also run from clean exports elsewhere (CoS, 2026-12-19).
RELEASES = '/home/jamal/work/xrev/clients/hype-athletics/releases'   # the HYPE client folder, outside the repo
KEEP_RELEASES = 3
MAX_AGE_HOURS = 48
WEB_TYPES = ('A', 'AAAA', 'CNAME')   # the only apex and www records cutover replaces; MX, TXT and the rest stay
PURGE_CRON = '0 9 * * 1'   # deploy/worker.js scheduled: purgeOldContacts. Nothing else is scheduled here.
NOINDEX_META = '<meta name="robots" content="noindex'
# Names that open test-site-only paths. Never bound, never a secret, never in the environment of a live deploy.
SANDBOX_NAMES = ('JOIN_SANDBOX', 'JOIN_SANDBOX_WRITES', 'JOIN_SANDBOX_KEY', 'JOIN_PREVIEW', 'JOIN_TEST_DATE', 'LEAD_TEST', 'DAYPASS_DEMO')
MUST_BE_EMPTY = ('ABC_AGREEMENTS_ENABLED', 'ABC_PROSPECTS_ENABLED', 'JOIN_ENABLED')
INTERNAL_TABLE = re.compile(r'^(sqlite_|_cf_|d1_)')
TABLE_NAME = re.compile(r'^[A-Za-z_][A-Za-z0-9_]*$')


def releases_dir(env=None):
    env = os.environ if env is None else env
    return str(env.get('HYPE_LIVE_RELEASES', '')).strip() or RELEASES


def settings(env=None):
    env = os.environ if env is None else env
    need = ['CLOUDFLARE_API_TOKEN', 'HYPE_CF_ACCOUNT', 'HYPE_CF_ZONE', 'HYPE_LIVE_STAGING_HOST']
    missing = [k for k in need if not str(env.get(k, '')).strip()]
    if missing:
        raise SystemExit(f'Missing settings: {", ".join(missing)}. Nothing was uploaded.')
    host = env['HYPE_LIVE_STAGING_HOST'].strip().lower()
    if not host.endswith('.' + DOMAIN) or host in (DOMAIN, WWW):
        raise SystemExit(f'HYPE_LIVE_STAGING_HOST must be a subdomain of {DOMAIN} other than www, got {host!r}. Nothing was uploaded.')
    acc, zone = env['HYPE_CF_ACCOUNT'].strip(), env['HYPE_CF_ZONE'].strip()
    return {'account': acc, 'zone': zone, 'staging': host, 'releases': releases_dir(env),
            'api': f'https://api.cloudflare.com/client/v4/accounts/{acc}',
            'zapi': f'https://api.cloudflare.com/client/v4/zones/{zone}'}


# ---------------------------------------------------------------- pure checks (tests/deploy-live.test.mjs)

def refusals(env, index_html, bindings=(), secret_names=()):
    """Every reason this deploy must not go on ([] when none)."""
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
        if b.get('name') in MUST_BE_EMPTY and str(b.get('text', '')).strip():
            out.append(f'{b["name"]} is set: write switches and online joining stay off')
    for n in secret_names:
        if n in SANDBOX_NAMES or n in MUST_BE_EMPTY:
            out.append(f'the Worker has a secret named {n}: delete it first')
    return out


def stamp_problems(stamp, build, files):
    """Point 2: dist/ must be the real-site build of this commit, unchanged since the build."""
    if not isinstance(stamp, dict):
        return ['.astro/build-stamp.json is missing: run npm run build (no PUBLIC_PREVIEW) on this commit']
    out = []
    if stamp.get('preview'):
        out.append('the build stamp says test-site build')
    if not stamp.get('clean'):
        out.append('the build was made with uncommitted changes')
    if stamp.get('commit') != build:
        out.append(f'dist/ was built from {stamp.get("commit") or "an unknown commit"}, not {build}')
    want = stamp.get('files') if isinstance(stamp.get('files'), dict) else {}
    diff = same_release(want, files)
    if diff:
        out.append(f'{len(diff)} files in dist/ differ from the build (e.g. {diff[:5]})')
    return out


def age_problem(built_at, now=None, max_hours=MAX_AGE_HOURS):
    """Point 10: the build day drives which programs show, so a release built too long ago is re-staged instead."""
    now = now or datetime.datetime.now(datetime.timezone.utc)
    try:
        t = datetime.datetime.fromisoformat(str(built_at).replace('Z', '+00:00'))
        if t.tzinfo is None:
            raise ValueError
    except ValueError:
        return f'the build time {built_at!r} is unreadable'
    hours = (now - t).total_seconds() / 3600
    if hours > max_hours:
        return f'dist/ was built {hours:.0f} hours ago (limit {max_hours}): build and stage again'
    if hours < -1:
        return f'the build time {built_at} is in the future'
    return ''


def same_release(saved, now):
    """The files that differ between two records ([] when byte-identical)."""
    keys = set(saved) | set(now)
    return sorted(k for k in keys if saved.get(k) != now.get(k))


def pick_namespace(rows, title):
    """The id of the one KV namespace with this title, None when there is none; two with the title stop the deploy."""
    hits = [r['id'] for r in rows if r.get('title') == title]
    if len(hits) > 1:
        raise SystemExit(f'{len(hits)} KV namespaces are titled {title}: remove the extra one by hand. Nothing was uploaded.')
    return hits[0] if hits else None


def table_columns(query):
    """{table: [columns]} through query(sql) -> rows, the same two reads for D1 and for the local schema copy."""
    out = {}
    for r in query("SELECT name FROM sqlite_master WHERE type = 'table'"):
        name = r['name']
        if INTERNAL_TABLE.match(name):
            continue
        if not TABLE_NAME.match(name):
            raise SystemExit(f'Unexpected table name {name!r} in the database. Nothing was uploaded.')
        out[name] = sorted(c['name'] for c in query(f'PRAGMA table_info("{name}")'))
    return out


def expected_schema(path=SCHEMA):
    db = sqlite3.connect(':memory:')
    db.row_factory = sqlite3.Row
    db.executescript(open(path, encoding='utf-8').read())
    return table_columns(lambda sql: [dict(r) for r in db.execute(sql).fetchall()])


def schema_problems(expected, actual):
    """Point 5: the D1 database has exactly the tables and columns deploy/join-schema.sql makes."""
    out = []
    for t in sorted(set(expected) - set(actual)):
        out.append(f'table {t} is missing')
    for t in sorted(set(actual) - set(expected)):
        out.append(f'table {t} is not in join-schema.sql')
    for t in sorted(set(expected) & set(actual)):
        miss, extra = sorted(set(expected[t]) - set(actual[t])), sorted(set(actual[t]) - set(expected[t]))
        if miss:
            out.append(f'{t} lacks {", ".join(miss)} (run deploy/join-migrate.sh)')
        if extra:
            out.append(f'{t} has columns not in join-schema.sql: {", ".join(extra)}')
    return out


def attached_here(domains, hostname):
    """True when hostname is a Custom Domain of the production Worker."""
    return any(d.get('hostname') == hostname and d.get('service') == SCRIPT for d in domains or [])


def staging_problems(records, domains, host):
    """Point 9: the staging hostname may only carry this Worker's own Custom Domain record, nothing else."""
    if attached_here(domains, host):
        return []
    hits = [f'{r.get("type")} {r.get("name")}' for r in records or [] if r.get('name') == host]
    return [f'{host} already has DNS records ({", ".join(hits)}): choose another staging hostname'] if hits else []


def web_records(records, names=(DOMAIN, WWW)):
    """The apex and www records cutover replaces: A, AAAA and CNAME only. Mail and verification records stay."""
    return [r for r in records or [] if r.get('name') in names and r.get('type') in WEB_TYPES]


def restore_body(r):
    """The exact record to re-create on rollback, from what was saved before cutover."""
    keep = ('type', 'name', 'content', 'ttl', 'proxied', 'priority', 'comment', 'tags')
    return {k: r[k] for k in keep if k in r and r[k] is not None}


def prune(folder, keep=KEEP_RELEASES):
    """Keep the newest `keep` release folders (by their record's stagedAt); returns the ones removed."""
    if not os.path.isdir(folder):
        return []
    rel = []
    for n in os.listdir(folder):
        rec = os.path.join(folder, n, 'record.json')
        if os.path.isfile(rec):
            try:
                rel.append((json.load(open(rec)).get('stagedAt', ''), n))
            except ValueError:
                continue
    gone = [n for _, n in sorted(rel, reverse=True)[keep:]]
    for n in gone:
        shutil.rmtree(os.path.join(folder, n))
    return gone


def file_record():
    """Every file in dist/ (pages, _redirects and _headers included), key -> sha256."""
    rec = {}
    for dpath, _, files in os.walk(DIST):
        for f in files:
            p = os.path.join(dpath, f)
            rec[os.path.relpath(p, DIST).replace(os.sep, '/')] = dp.file_hash(open(p, 'rb').read())
    return rec


def bindings(build, site_ns, daypass_ns, d1_id):
    return [
        {'type': 'kv_namespace', 'name': 'SITE', 'namespace_id': site_ns},
        {'type': 'kv_namespace', 'name': 'DAYPASS', 'namespace_id': daypass_ns},
        {'type': 'd1', 'name': 'JOIN_DB', 'id': d1_id},
        {'type': 'plain_text', 'name': 'SITE_URL', 'text': f'https://{DOMAIN}'},
        # Online joining off (src/data/site.ts joinOnlineEnabled): /api/join answers not_found before any ABC call,
        # the picker shows the front desk. Turning it on is its own change with Jamal's go (and an ABC_DAILY_CAP).
        {'type': 'plain_text', 'name': 'JOIN_ENABLED', 'text': ''},
        # Meta Conversions API off until General Counsel answers (as on the test site).
        {'type': 'plain_text', 'name': 'META_CAPI_ENABLED', 'text': 'false'},
        {'type': 'plain_text', 'name': 'JOIN_BUILD_ID', 'text': build},
    ]


# ---------------------------------------------------------------- Cloudflare reads and writes

def need_go(step):
    if '--jamal-said-go' not in sys.argv:
        raise SystemExit(f'{step} changes the live site: run it only with Jamal\'s go, as: {step} --jamal-said-go. Nothing changed.')


def domains(cfg, hostname):
    rows = dp.api('GET', f'{cfg["api"]}/workers/domains?hostname={hostname}') or []
    return [d for d in rows if d.get('hostname') == hostname]


def dns_records(cfg, name):
    return dp.api('GET', f'{cfg["zapi"]}/dns_records?name.exact={name}&per_page=100') or []


def worker_secret_names(cfg):
    """Point 3: no Worker yet means no secrets; once it exists, its secrets are read, and any error stops the deploy."""
    scripts = dp.api('GET', f'{cfg["api"]}/workers/scripts') or []
    if not any(s.get('id') == SCRIPT for s in scripts):
        return []
    return [s.get('name') for s in (dp.api('GET', f'{cfg["api"]}/workers/scripts/{SCRIPT}/secrets') or [])]


def namespace_id(cfg, title):
    rows, page = [], 1
    while True:
        res = dp.api('GET', f'{cfg["api"]}/storage/kv/namespaces?per_page=100&page={page}') or []
        rows += res
        if len(res) < 100:
            break
        page += 1
    found = pick_namespace(rows, title)
    if found:
        return found
    made = dp.api('POST', f'{cfg["api"]}/storage/kv/namespaces', '-H', 'content-type: application/json', '--data', json.dumps({'title': title}))
    print(f'  made KV namespace {title}')
    return made['id']


def d1_id(cfg):
    for db in dp.api('GET', f'{cfg["api"]}/d1/database?name={D1_NAME}') or []:
        if db.get('name') == D1_NAME:
            return db['uuid']
    raise SystemExit(f'D1 database {D1_NAME} not found. Create it and apply deploy/join-schema.sql first. Nothing was uploaded.')


def d1_schema(cfg, db):
    """Read-only: the table list and each table's columns."""
    def query(sql):
        res = dp.api('POST', f'{cfg["api"]}/d1/database/{db}/query', '-H', 'content-type: application/json', '--data', json.dumps({'sql': sql}))
        return (res or [{}])[0].get('results') or []
    return table_columns(query)


def attach(cfg, hostname):
    dp.api('PUT', f'{cfg["api"]}/workers/domains', '-H', 'content-type: application/json', '--data',
           json.dumps({'environment': 'production', 'hostname': hostname, 'service': SCRIPT, 'zone_id': cfg['zone']}))
    print(f'  attached https://{hostname}/')


def detach(cfg, hostname):
    for d in domains(cfg, hostname):
        if d.get('service') == SCRIPT:
            dp.api('DELETE', f'{cfg["api"]}/workers/domains/{d["id"]}')
            print(f'  detached https://{hostname}/')


def robots_header(url):
    req = urllib.request.Request(url, headers={'user-agent': 'hype-live-deploy-check', 'cache-control': 'no-cache'})
    with urllib.request.urlopen(req, timeout=15) as r:
        return r.headers.get('x-robots-tag') or ''


def load_stamp():
    try:
        return json.load(open(STAMP))
    except (OSError, ValueError):
        return None


# ---------------------------------------------------------------- steps

def prepare(cfg, step):
    """Every check before an upload (stage or release). Uploads nothing. Returns what the upload needs."""
    if not os.path.exists(os.path.join(DIST, 'index.html')):
        raise SystemExit('dist/ is empty. Run a real-site build: npm run build (no PUBLIC_PREVIEW). Nothing was uploaded.')
    build = dp.build_id()
    stamp = load_stamp()
    files = file_record()
    index_html = open(os.path.join(DIST, 'index.html'), encoding='utf-8').read()
    bad = stamp_problems(stamp, build, files) + refusals(os.environ, index_html)
    if bad:
        raise SystemExit('Refused: ' + '; '.join(bad) + '. Nothing was uploaded.')
    dp.check_build('live')
    dp.api('GET', cfg['api'])   # the token reaches HYPE's account
    live = attached_here(domains(cfg, DOMAIN), DOMAIN)
    if step == 'stage' and live:
        raise SystemExit(f'{DOMAIN} is attached to {SCRIPT}: the site is live, so a stage would replace it. Use the test site '
                         f'for review, then: release --jamal-said-go. Nothing was uploaded.')
    if step == 'release' and not live:
        raise SystemExit(f'{DOMAIN} is not attached to {SCRIPT} yet: stage, then cutover. Nothing was uploaded.')
    if step == 'stage':
        bad = staging_problems(dns_records(cfg, cfg['staging']), domains(cfg, cfg['staging']), cfg['staging'])
        if bad:
            raise SystemExit('Refused: ' + '; '.join(bad) + '. Nothing was uploaded.')
    secrets = worker_secret_names(cfg)
    site_ns, daypass_ns, db = namespace_id(cfg, SITE_NS_TITLE), namespace_id(cfg, DAYPASS_NS_TITLE), d1_id(cfg)
    bad = schema_problems(expected_schema(), d1_schema(cfg, db))
    binds = bindings(build, site_ns, daypass_ns, db)
    bad += refusals(os.environ, index_html, binds, secrets)
    if bad:
        raise SystemExit('Refused: ' + '; '.join(bad) + '. Nothing was uploaded.')
    return {'build': build, 'stamp': stamp, 'files': files, 'binds': binds, 'site_ns': site_ns, 'daypass_ns': daypass_ns, 'd1': db}


def keep_release(cfg, ctx, step):
    """dist/ as a tarball, the stamp and the record, in the durable releases folder; the newest 3 are kept."""
    folder = os.path.join(cfg['releases'], ctx['build'])
    os.makedirs(folder, exist_ok=True)
    with tarfile.open(os.path.join(folder, 'dist.tar.gz'), 'w:gz') as tar:
        tar.add(DIST, arcname='dist')
    json.dump(ctx['stamp'], open(os.path.join(folder, 'build-stamp.json'), 'w'), indent=1, sort_keys=True)
    rec = {'build': ctx['build'], 'step': step, 'builtAt': ctx['stamp']['builtAt'],
           'stagedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'staging': cfg['staging'],
           'kv': {'SITE': ctx['site_ns'], 'DAYPASS': ctx['daypass_ns']}, 'd1': ctx['d1'], 'files': ctx['files']}
    json.dump(rec, open(os.path.join(folder, 'record.json'), 'w'), indent=1, sort_keys=True)
    gone = prune(cfg['releases'])
    print(f'  kept {folder}' + (f' (removed older: {", ".join(gone)})' if gone else ''))


def upload(cfg, ctx):
    print('Uploading new and changed images, fonts and video to KV…')
    print(f'  {dp.upload_files(cfg["api"], ctx["site_ns"])} files written')
    print('Uploading worker…')
    src = dp.worker_source(False, noindex_host=cfg['staging'], canonical_host=DOMAIN)
    meta = {'main_module': 'worker.js', 'compatibility_date': '2025-01-01', 'bindings': ctx['binds'], 'keep_bindings': ['secret_text']}
    dp.put_worker(SCRIPT, src, meta, ctx['build'], api_base=cfg['api'])
    dp.api('PUT', f'{cfg["api"]}/workers/scripts/{SCRIPT}/schedules', '-H', 'content-type: application/json',
           '--data', json.dumps([{'cron': PURGE_CRON}]))
    dp.api('POST', f'{cfg["api"]}/workers/scripts/{SCRIPT}/subdomain', '-H', 'content-type: application/json', '--data', '{"enabled": false}')


def stage():
    cfg = settings()
    ctx = prepare(cfg, 'stage')
    print(f'Staging build {ctx["build"]} on https://{cfg["staging"]}/ (noindex)')
    keep_release(cfg, ctx, 'stage')
    upload(cfg, ctx)
    if not attached_here(domains(cfg, cfg['staging']), cfg['staging']):
        attach(cfg, cfg['staging'])
    print('Checking the new Worker answers…')
    dp.check_new_worker(f'https://{cfg["staging"]}', ctx['build'])
    if 'noindex' not in robots_header(f'https://{cfg["staging"]}/'):
        raise SystemExit(f'https://{cfg["staging"]}/ answered without x-robots-tag noindex. Detach the staging domain by hand now.')
    print(f'Staged. Review https://{cfg["staging"]}/ ; cutover only with Jamal\'s go, within {MAX_AGE_HOURS} hours of the build.')


def release():
    need_go('release')
    cfg = settings()
    ctx = prepare(cfg, 'release')
    print(f'Releasing build {ctx["build"]} to https://{DOMAIN}/')
    keep_release(cfg, ctx, 'release')
    upload(cfg, ctx)
    dp.check_new_worker(f'https://{DOMAIN}', ctx['build'])
    print(f'Live: https://{DOMAIN}/ (build {ctx["build"]}). Earlier releases are kept in {cfg["releases"]}.')


def rollback_steps(cfg, build):
    return (f'Rollback (Jamal\'s go): python3 deploy/deploy-live.py rollback --jamal-said-go\n'
            f'  It detaches {DOMAIN} and {WWW} from {SCRIPT} and re-creates the apex and www records saved in '
            f'{os.path.join(cfg["releases"], build, "dns-before-cutover.json")} (full zone export beside it).')


def cutover():
    need_go('cutover')
    cfg = settings()
    build = dp.build_id()
    folder = os.path.join(cfg['releases'], build)
    path = os.path.join(folder, 'record.json')
    if not os.path.exists(path):
        raise SystemExit(f'No staging record for {build} ({path}): stage this commit first. Nothing changed.')
    saved = json.load(open(path))
    diff = same_release(saved.get('files', {}), file_record())
    if saved.get('build') != build or diff:
        raise SystemExit(f'dist/ is not what staging got for {build} ({len(diff)} files differ, e.g. {diff[:5]}). Nothing changed.')
    old = age_problem(saved.get('builtAt'))
    if old:
        raise SystemExit(f'Refused: {old}. Nothing changed.')
    index_html = open(os.path.join(DIST, 'index.html'), encoding='utf-8').read()
    bad = refusals(os.environ, index_html, secret_names=worker_secret_names(cfg))
    if bad:
        raise SystemExit('Refused: ' + '; '.join(bad) + '. Nothing changed.')
    # The Worker on staging still answers this commit (nobody staged another since).
    dp.check_new_worker(f'https://{cfg["staging"]}', build, tries=3, need=1)
    # Save the zone and the exact apex and www records before anything changes.
    open(os.path.join(folder, 'zone-before-cutover.txt'), 'w').write(dp.api_text('GET', f'{cfg["zapi"]}/dns_records/export'))
    before = dns_records(cfg, DOMAIN) + dns_records(cfg, WWW)
    json.dump(before, open(os.path.join(folder, 'dns-before-cutover.json'), 'w'), indent=1, sort_keys=True)
    replace = web_records(before)
    print(f'Cutover of {build}. Saved the zone and {len(before)} apex/www records in {folder}.')
    for r in replace:
        print(f'  removing {r.get("type")} {r.get("name")} -> {r.get("content")}')
        dp.api('DELETE', f'{cfg["zapi"]}/dns_records/{r["id"]}')
    attach(cfg, DOMAIN)
    attach(cfg, WWW)
    # Point 8: certificate issuance can take minutes. Bounded wait (about 10 minutes); on failure, the state and the way back.
    try:
        dp.check_new_worker(f'https://{DOMAIN}', build, tries=60, wait=10, need=3)
        hdr = robots_header(f'https://{DOMAIN}/')
    except SystemExit as e:
        raise SystemExit(f'{e}\nSTATE: {DOMAIN} and {WWW} are attached to {SCRIPT}; the old apex/www records are removed; '
                         f'staging is still attached. Check https://{DOMAIN}/ by hand.\n' + rollback_steps(cfg, build))
    except Exception as e:   # robots_header: an HTTP error or the network
        raise SystemExit(f'{DOMAIN} answered the build, but reading its headers failed ({type(e).__name__}). STATE: both '
                         f'domains attached, old records removed, staging still attached.\n' + rollback_steps(cfg, build))
    if hdr:
        raise SystemExit(f'https://{DOMAIN}/ answers x-robots-tag {hdr!r}. STATE: both domains attached, staging still '
                         f'attached.\n' + rollback_steps(cfg, build))
    detach(cfg, cfg['staging'])
    print(f'Live: https://{DOMAIN}/ (build {build}).\n' + rollback_steps(cfg, build))


def rollback():
    need_go('rollback')
    cfg = settings()
    build = dp.build_id() if os.environ.get('HYPE_BUILD_ID') else ''
    folder = os.path.join(cfg['releases'], build) if build else ''
    if not folder:   # the newest cutover saved in the releases folder
        hits = sorted((os.path.getmtime(os.path.join(cfg['releases'], n, 'dns-before-cutover.json')), n)
                      for n in (os.listdir(cfg['releases']) if os.path.isdir(cfg['releases']) else [])
                      if os.path.isfile(os.path.join(cfg['releases'], n, 'dns-before-cutover.json')))
        if not hits:
            raise SystemExit(f'No saved DNS records in {cfg["releases"]}. Nothing changed.')
        folder = os.path.join(cfg['releases'], hits[-1][1])
    saved = web_records(json.load(open(os.path.join(folder, 'dns-before-cutover.json'))))
    print(f'Rolling back the cutover saved in {folder}')
    detach(cfg, DOMAIN)
    detach(cfg, WWW)
    for r in saved:
        dp.api('POST', f'{cfg["zapi"]}/dns_records', '-H', 'content-type: application/json', '--data', json.dumps(restore_body(r)))
        print(f'  restored {r.get("type")} {r.get("name")} -> {r.get("content")}')
    now = dns_records(cfg, DOMAIN) + dns_records(cfg, WWW)
    print('Apex and www records now: ' + '; '.join(f'{r.get("type")} {r.get("name")} {r.get("content")}' for r in now))


if __name__ == '__main__':
    steps = {'stage': stage, 'cutover': cutover, 'release': release, 'rollback': rollback}
    step = sys.argv[1] if len(sys.argv) > 1 else ''
    if step not in steps:
        raise SystemExit('Usage: deploy-live.py stage | cutover --jamal-said-go | release --jamal-said-go | rollback --jamal-said-go')
    steps[step]()
