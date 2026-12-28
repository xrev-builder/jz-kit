#!/usr/bin/env python3
"""Deploy the REAL site (hypeathletics.org) as its own Cloudflare Worker. Written 2026-12-19, NOT RUN.

Rules (technical reviewer, 2026-12-19, two reviews). Nobody runs this without Jamal's go; the reviewer reads it before
any run. Nothing runs before hypeathletics.org's nameservers move to Cloudflare (DNS is at GoDaddy today).

Production is a Worker, not Pages: the same deploy/worker.js and server/ modules as the test site (deploy-preview.py
put_worker, one module list), with its own Worker, D1 and KV in HYPE's Cloudflare account.

Steps (build once with `npm run build`, no PUBLIC_PREVIEW; the build writes .astro/build-stamp.json). Run from the real
repo: the source the build saw is checked against `git archive <commit>`.
  stage                      Before launch only. Uploads dist/ to the production Worker, reachable ONLY on the staging
                             hostname (noindex). Refuses once hypeathletics.org is attached to the Worker: after launch
                             a stage would replace the live site, so it is `release` instead.
  cutover --plan             Read-only. Every check cutover makes, then prints exactly which DNS records it will delete
                             (type, name, content) and which hostnames it will attach and detach, and saves that plan in
                             releases/<commit>/cutover-plan.json. Jamal gives his go on that printout.
  cutover --jamal-said-go    Launch. No build, no upload. Refuses unless dist/ is byte-identical to what staging got,
                             built at most 48 hours ago, and the live records still match the saved plan exactly. Saves
                             the zone (BIND export, checked) and the apex and www records, DELETES the apex and www A,
                             AAAA and CNAME records (today they point at GoDaddy's WordPress; MX, TXT and every other
                             record stay), attaches hypeathletics.org and www as Workers Custom Domains, waits for them
                             to answer (certificate issuance, about 10 minutes at most), then detaches staging. Any
                             failure from the first delete on prints what was done, the state, and the rollback command.
  release --jamal-said-go    After launch: the live upload, with the same refusals, built-site tests and file record, for
                             a build made at most 48 hours ago. Joining OFF: JOIN_ENABLED and ABC_AGREEMENTS_ENABLED
                             are bound empty, so a release without the flag turns the checkout back off.
  release --joining-on --jamal-said-go
                             JOINING ON (technical reviewer, 2026-12-19; order: stage and cutover with joining off,
                             then this). Takes only a build made with PUBLIC_JOIN_ONLINE=1 (Join buttons to /join/).
                             Refuses unless: the stamp's key-terms version equals the code's; OPEN_PLANS lists plans
                             for both gyms, each with a note; the Worker has the secrets ABC_APP_ID, ABC_APP_KEY,
                             JOIN_EVENT_SALT, TURNSTILE_SECRET and LEAD_RESEND_API_KEY; HYPE_LIVE_JOIN_ALERT_TO,
                             HYPE_LIVE_LEAD_FROM (@hypeathletics.org), HYPE_LIVE_ABC_DAILY_CAP and
                             HYPE_LIVE_ABC_SALE_RESERVE are set here (bound as JOIN_ALERT_TO, LEAD_FROM, ABC_DAILY_CAP,
                             ABC_SALE_RESERVE; JOIN_MIN_AGE is bound 18); the lead forms are set up (HYPE_LIVE_LEAD_FROM,
                             _TO_TOUR, _TO_RENTAL_DH and _TO_RENTAL_WAYNE all set, so the forms never show their
                             fallback while joining is on); D1 has the terms columns. Binds JOIN_ENABLED
                             and ABC_AGREEMENTS_ENABLED "true", adds the 15-minute follow-up cron, and checks the live
                             Worker's /api/join/version answers the build's key-terms version. Sandbox locks unchanged.
  release --joining-paused --jamal-said-go
                             JOINING PAUSED (2026-12-27; live today is a joining-on build with sign-ups paused by
                             join-switch.py off). The same as --joining-on, every check, binding and the 15-minute cron,
                             EXCEPT JOIN_ENABLED is bound '' (ABC_AGREEMENTS_ENABLED stays "true"). After the upload it
                             reads back JOIN_ENABLED '' and LEAD_FROM, and checks /api/join/plans?club=9554 answers 404
                             and /api/join/version answers the build. Never with --joining-on; release only. Reopening
                             stays `join-switch.py live restore` (it puts back the value its last "off" saved).
  release --joining-prospects --jamal-said-go
                             FRONT DESK PASSES (2026-12-27; Jamal: sign-ups without a card). The same checks as
                             --joining-on, but binds JOIN_ENABLED "true", ABC_AGREEMENTS_ENABLED '', ABC_PROSPECTS_ENABLED
                             "true" and ABC_PAYPAGE_OFF "true": the person gets a pass to pay at the desk, staff get an
                             alert, ABC gets a prospect. After the upload, FIRST: the four read back exactly, the version
                             answers the build, and POST /api/join/agreement (503 not_enabled) and /api/join/paypage (503
                             paypage_not_ready) are shut. Needs join-migrate.sh first (pass_code). Release only, alone.
                             Off again: join-switch.py live off (sign-ups off), or a release with another mode.
  restore <commit>           Local only, changes nothing online: unpacks a kept release (releases/<commit>/dist.tar.gz
                             into dist/, its stamp and share photo record into .astro/). A release kept before
                             2026-12-27's fix has no share photo record: restore stops, changes nothing and prints how
                             to make it (rebuild that commit first). Then, with Jamal's go:
                             HYPE_BUILD_ID=<commit> deploy-live.py release --restored --jamal-said-go
                             A build with online sign-ups (joinOnline in its stamp) needs a mode as well:
                             --joining-prospects (sign-ups on, no card) or --joining-paused (sign-ups off). restore
                             prints the right command or commands.
                             (--restored waives the 48-hour limit only when dist/ is exactly that kept release).
  rollback --jamal-said-go   Undo a cutover: detaches hypeathletics.org and www from the Worker and re-creates every
                             apex and www record cutover removed, exactly as saved (releases/<commit>/dns-before-cutover
                             .json). Tries each one, then prints the final state and anything still missing; exits
                             non-zero if anything failed. Cloudflare keeps the certificate made for the Custom Domain
                             (Cloudflare docs, read 2026-12-19: it "is not automatically deleted").

Cloudflare facts used (docs read 2026-12-19): "You cannot create a Custom Domain on a hostname with an existing CNAME
DNS record"; the docs say nothing about an existing A record, so cutover removes the apex and www A/AAAA/CNAME records
itself, and that removal is part of what Jamal says go to. Cloudflare then creates the Custom Domain's own record. The
docs do not say whether detaching removes that record (unverified; rollback reports any re-create that fails).

Refuses before any upload when:
  - dist/ is not the build of this commit: .astro/build-stamp.json missing, a test-site build, another commit, source
    that differs from `git archive <commit>` (sourceHash; untracked or changed files included), or any file in dist/
    changed since the build;
  - dist/index.html has the noindex tag, or the live build tests fail;
  - a sandbox or test setting is set: environment, bindings, or a secret on the Worker. The Worker's secrets are read
    whenever the Worker exists; any API error stops the deploy;
  - a write switch or JOIN_ENABLED has a value, or the build is a joining-on build (outside release --joining-on);
    ABC_PROSPECTS_ENABLED always;
  - the D1 tables and columns differ from deploy/join-schema.sql (checked before any KV namespace is made);
  - the staging hostname already has a DNS record that is not this Worker's own Custom Domain;
  - two KV namespaces share a production title.
Every stage and release keeps dist/ (tarball), the stamp, the share photo record and the record in releases/<commit>/
(the HYPE client folder, outside the repo; the newest 3 are kept).

Settings (environment; no defaults, because each is HYPE's account and the person running it chooses):
  CLOUDFLARE_API_TOKEN   its own token, entered by Jamal, scoped to HYPE's account and the hypeathletics.org zone:
                         Workers Scripts Edit, Workers KV Edit, D1 Read and query, Workers Custom Domains/Routes Edit,
                         DNS Edit (cutover and rollback change the apex and www records; stage and --plan read them)
  HYPE_CF_ACCOUNT        HYPE's Cloudflare account id
  HYPE_CF_ZONE           the hypeathletics.org zone id
  HYPE_LIVE_STAGING_HOST the staging hostname, a subdomain of hypeathletics.org (e.g. staging.hypeathletics.org)
  HYPE_LIVE_RELEASES     optional: the releases folder (default /home/jamal/work/xrev/clients/hype-athletics/releases)
Lead forms (tour, rental, insurance; technical reviewer, 2026-12-19 17:34). Bound as plain values in every stage and
release, joining on or off, when set; never secrets (a Worker secret with any of these names is refused):
  HYPE_LIVE_LEAD_FROM            LEAD_FROM, an @hypeathletics.org sender only (hypeathletics.org is verified in
                                 Resend, 2026-12-27) (--joining-on requires it and binds it once)
  HYPE_LIVE_LEAD_TO_TOUR         LEAD_TO_TOUR          each LEAD_TO_ / ALERT_TO value is a comma list of addresses
  HYPE_LIVE_LEAD_TO_INSURANCE    LEAD_TO_INSURANCE     optional: insurance falls back to the tour list
  HYPE_LIVE_LEAD_TO_RENTAL_DH    LEAD_TO_RENTAL_DH
  HYPE_LIVE_LEAD_TO_RENTAL_WAYNE LEAD_TO_RENTAL_WAYNE  (Belle Isle rentals go here too)
  HYPE_LIVE_LEAD_ALERT_TO        LEAD_ALERT_TO         optional: when set, EVERY lead alert goes to this list only
None set: nothing is bound and the forms answer 503 not_configured (one line says so); --joining-on refuses this. Some
set (LEAD_FROM alone included): LEAD_FROM, _TO_TOUR, _TO_RENTAL_DH and _TO_RENTAL_WAYNE are required together, else
it refuses before any upload. Every address list refuses an empty entry. LEAD_TEST is never bound.
Staging is the production Worker: a form sent there reaches HYPE's real inbox and production D1. Only Jamal-approved
test submissions on staging.
"""
import datetime, hashlib, importlib.util, io, json, os, re, shutil, sqlite3, subprocess, sys, tarfile, urllib.error, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location('deploy_preview', os.path.join(HERE, 'deploy-preview.py'))
dp = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(dp)   # shared pieces only; nothing in it runs on import

ROOT, DIST = dp.ROOT, dp.DIST
STAMP = os.path.join(ROOT, '.astro', 'build-stamp.json')   # integrations/build-stamp.mjs
# The share photo record (integrations/og-images.mjs): the build's day and each page's share photo. The built-site tests
# read it, so a release is kept with it and restore puts it back (Chief of Staff, 2026-12-27).
OG_SOURCES = os.path.join(ROOT, '.astro', 'og-sources.json')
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
# KV file writes one real-site deploy may use (technical reviewer, 2026-12-19; pinned in tests/kv-upload.test.mjs). The
# free plan allows 1,000 KV writes a day for the whole account, so the real-site deploy stops with its own message at
# 950, before Cloudflare can refuse partway through an upload. The first upload (912 on 2026-12-19) still fits and runs
# once, right after the 00:00 UTC reset. The test site keeps deploy-preview.py MAX_WRITES = 900.
LIVE_MAX_WRITES = 950
PURGE_CRON = '0 9 * * 1'   # deploy/worker.js scheduled: purgeOldContacts. Always set.
# JOINING ON (technical reviewer, 2026-12-19): only `release --joining-on --jamal-said-go` adds the 15-minute follow-up
# (deploy/worker.js: reconcileStale, one ABC read per unsettled sign-up, then the member-email retry). The events
# cron stays off on the real site.
RECON_CRON = '*/15 * * * *'
# Worker secrets the checkout needs (names only; their values are entered by Jamal with wrangler, never here).
JOIN_SECRETS = ('ABC_APP_ID', 'ABC_APP_KEY', 'JOIN_EVENT_SALT', 'TURNSTILE_SECRET', 'LEAD_RESEND_API_KEY')
# Plain values --joining-on binds, read from this environment (no defaults: who gets the alerts and the ABC cap and
# reserve are Jamal's). JOIN_MIN_AGE is fixed at 18 (the ruling); JOIN_ENABLED and ABC_AGREEMENTS_ENABLED are "true".
JOIN_ENV = {'JOIN_ALERT_TO': 'HYPE_LIVE_JOIN_ALERT_TO', 'LEAD_FROM': 'HYPE_LIVE_LEAD_FROM',
            'ABC_DAILY_CAP': 'HYPE_LIVE_ABC_DAILY_CAP', 'ABC_SALE_RESERVE': 'HYPE_LIVE_ABC_SALE_RESERVE'}
JOIN_MIN_AGE = '18'
# Lead forms (server/lead.js: tour, rental, insurance), technical reviewer 2026-12-19 17:34: plain values, bound in every
# stage and release, joining on or off, whenever set here. Not secrets: a secret with any of these names is refused.
# LEAD_ALERT_TO, when set, sends EVERY lead alert to that list only (server/lead.js recipients), test mode or not.
LEAD_ENV = {'LEAD_FROM': 'HYPE_LIVE_LEAD_FROM', 'LEAD_TO_TOUR': 'HYPE_LIVE_LEAD_TO_TOUR',
            'LEAD_TO_INSURANCE': 'HYPE_LIVE_LEAD_TO_INSURANCE', 'LEAD_TO_RENTAL_DH': 'HYPE_LIVE_LEAD_TO_RENTAL_DH',
            'LEAD_TO_RENTAL_WAYNE': 'HYPE_LIVE_LEAD_TO_RENTAL_WAYNE',
            'LEAD_ALERT_TO': 'HYPE_LIVE_LEAD_ALERT_TO'}
# Plain on/off switches every stage and release binds (technical reviewer, 2026-12-21), read from this environment:
# empty (off, the default) or exactly "true". Anything else is refused; a secret with one of these names is refused.
#   JOIN_CARD_DRAFT_SECOND_PASS: a card payer with an amount due today and monthly dues gives a second card on a
#   second Pay Page pass for the monthly dues (server/abc.js buildAgreementBody, src/pages/join.astro).
#   JOIN_REFUSED_TO_PROSPECT (2026-12-27): after a definite refusal of a sale, one POST /prospects to HYPE's ABC
#   (server/join.js prospectAfterRefusal). It writes to HYPE's ABC: set it "true" only with Jamal's go.
#   DESK_PASS_EMAIL (2026-12-27): the front desk pass is also emailed to the person (server/join.js). On only after the
#   legal reviewer has passed the words and with Jamal's go on the email he has seen.
#   TOUR_TO_ABC (2026-12-28): each accepted tour request is also added to HYPE's ABC as one prospect
#   (server/lead.js sendTourToAbc). It writes to HYPE's ABC: set it "true" only with Jamal's go.
#   META_CAPI_ENABLED (2026-12-28): the server's Meta events (server/joinstore.js sendMetaEvent). bindings() binds it
#   "false" when off, as before. "true" only after General Counsel's answer and with Jamal's go.
SWITCH_ENV = {'JOIN_CARD_DRAFT_SECOND_PASS': 'HYPE_LIVE_JOIN_CARD_DRAFT_SECOND_PASS',
              'JOIN_REFUSED_TO_PROSPECT': 'HYPE_LIVE_JOIN_REFUSED_TO_PROSPECT',
              'DESK_PASS_EMAIL': 'HYPE_LIVE_DESK_PASS_EMAIL',
              'TOUR_TO_ABC': 'HYPE_LIVE_TOUR_TO_ABC',
              'META_CAPI_ENABLED': 'HYPE_LIVE_META_CAPI_ENABLED'}
# Set together or not at all (insurance falls back to tour in server/lead.js).
LEAD_REQUIRED = ('LEAD_FROM', 'LEAD_TO_TOUR', 'LEAD_TO_RENTAL_DH', 'LEAD_TO_RENTAL_WAYNE')
LEAD_OFF_NOTE = ('No lead-form settings (HYPE_LIVE_LEAD_*) are set: the tour, rental and insurance forms will answer '
                 '503 not_configured and show their call and email buttons.')
# server/join.js HYPE_SENDER_RE, the same rule: the member email goes from HYPE's own domain.
HYPE_SENDER = re.compile(r'^(?:[^<>@]*<)?[A-Za-z0-9._%+-]+@hypeathletics\.org>?$')
# Only @hypeathletics.org senders (hypeathletics.org verified in Resend, 2026-12-27; the interim xrev.co sender is gone).


def sender_ok(v):
    """An @hypeathletics.org sender."""
    return bool(HYPE_SENDER.match(v))


SENDER_RULE = 'HYPE_LIVE_LEAD_FROM must be an @hypeathletics.org sender (no xrev.co or onboarding@resend.dev in production)'
EMAIL = re.compile(r'^[^\s@<>,]+@[^\s@<>,]+\.[A-Za-z]{2,}$')
TERMS_COLUMNS = ('terms_version', 'terms_label', 'terms_agreed_at', 'confirm_text', 'confirm_tries', 'confirm_sent', 'confirm_status')
OPEN_GYMS = ('9554', '9553')
NOINDEX_META = '<meta name="robots" content="noindex'
# Names that open test-site-only paths. Never bound, never a secret, never in the environment of a live deploy.
SANDBOX_NAMES = ('JOIN_SANDBOX', 'JOIN_SANDBOX_WRITES', 'JOIN_SANDBOX_KEY', 'JOIN_PREVIEW', 'JOIN_TEST_DATE', 'LEAD_TEST', 'DAYPASS_DEMO',
                 'JOIN_DESK_PASS_PREVIEW')
MUST_BE_EMPTY = ('ABC_AGREEMENTS_ENABLED', 'ABC_PROSPECTS_ENABLED', 'JOIN_ENABLED')
JOINING_SWITCHES = ('ABC_AGREEMENTS_ENABLED', 'JOIN_ENABLED')   # "true" only with release --joining-on
PROSPECTS_SWITCHES = ('ABC_PROSPECTS_ENABLED', 'JOIN_ENABLED')   # "true" only with release --joining-prospects
INTERNAL_TABLE = re.compile(r'^(sqlite_|_cf_|d1_)')
TABLE_NAME = re.compile(r'^[A-Za-z_][A-Za-z0-9_]*$')
# Never source (integrations/build-stamp.mjs SKIP_DIRS and SKIP_FILE: the same lists).
SKIP_DIRS = {'node_modules', 'dist', '.astro', '.git', '__pycache__'}


def skip_file(name):
    return name == '.DS_Store' or name.endswith('.bak')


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

def refusals(env, index_html, bindings=(), secret_names=(), joining=False, prospects=False):
    """Every reason this deploy must not go on ([] when none). joining: `release --joining-on`, where JOIN_ENABLED and
    ABC_AGREEMENTS_ENABLED are bound "true" by bindings() itself; ABC_PROSPECTS_ENABLED stays refused, and none of the
    three may ever be a secret. prospects (`release --joining-prospects`): JOIN_ENABLED and ABC_PROSPECTS_ENABLED may be
    "true", ABC_AGREEMENTS_ENABLED stays refused, and ABC_PAYPAGE_OFF must be bound "true"."""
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
        allowed = (joining and b.get('name') in JOINING_SWITCHES and str(b.get('text', '')) == 'true') or (
            prospects and b.get('name') in PROSPECTS_SWITCHES and str(b.get('text', '')) == 'true')
        if b.get('name') in MUST_BE_EMPTY and str(b.get('text', '')).strip() and not allowed:
            out.append(f'{b["name"]} is set: write switches and online joining stay off'
                       + ('' if joining or prospects else ' (only release --joining-on turns the checkout on)'))
    if prospects and not any(b.get('name') == 'ABC_PAYPAGE_OFF' and b.get('type') == 'plain_text' and b.get('text') == 'true' for b in bindings):
        out.append('--joining-prospects needs ABC_PAYPAGE_OFF bound "true": no card form may load in this mode')
    for n in secret_names:
        if n in SANDBOX_NAMES or n in MUST_BE_EMPTY:
            out.append(f'the Worker has a secret named {n}: delete it first')
        elif n in LEAD_ENV:
            out.append(f'the Worker has a secret named {n}: it is bound as a plain value from {LEAD_ENV[n]}; '
                       f'delete the secret first')
        elif n in SWITCH_ENV:
            out.append(f'the Worker has a secret named {n}: it is bound as a plain value from {SWITCH_ENV[n]}; '
                       f'delete the secret first')
    return out


def switch_env(env):
    """The on/off switches from this environment: ({name: '' or 'true'}, problems). Unset or empty is off ('')."""
    vals, out = {}, []
    for name, var in SWITCH_ENV.items():
        v = str(env.get(var, '')).strip()
        if v not in ('', 'true'):
            out.append(f'{var} must be empty (off) or "true", got {v[:40]!r}')
            v = ''
        vals[name] = v
    return vals, out


def lead_env(env):
    """The lead-form plain values from this environment: (values that are set, problems, note). None set: nothing is
    bound and note says the forms answer not_configured. Any set (LEAD_FROM alone included): LEAD_REQUIRED together,
    every address checked. --joining-on also requires all of LEAD_REQUIRED (joining_problems)."""
    vals = {name: str(env.get(var, '')).strip() for name, var in LEAD_ENV.items()}
    given = {k: v for k, v in vals.items() if v}
    if not given:
        return {}, [], LEAD_OFF_NOTE
    out = []
    miss = [LEAD_ENV[k] for k in LEAD_REQUIRED if k not in given]
    if miss:
        out.append(f'lead-form settings are partly set: also set {", ".join(miss)} (HYPE_LIVE_LEAD_FROM, _TO_TOUR, '
                   f'_TO_RENTAL_DH and _TO_RENTAL_WAYNE go together), or unset them all')
    if 'LEAD_FROM' in given and not sender_ok(given['LEAD_FROM']):
        out.append(SENDER_RULE)
    for k, v in given.items():
        if k == 'LEAD_FROM':
            continue
        # Strict: an empty entry (a stray or doubled comma) is refused, since it usually means a missing address.
        if not all(EMAIL.match(t.strip()) for t in v.split(',')):
            out.append(f'{LEAD_ENV[k]} must be a comma list of email addresses (no empty entries)')
    return given, out, ''


def hash_lines(rec):
    """sha256 over "path<TAB>sha256\\n" lines sorted by path (integrations/build-stamp.mjs hashLines, the same text)."""
    return hashlib.sha256(''.join(f'{k}\t{rec[k]}\n' for k in sorted(rec)).encode('utf-8')).hexdigest()


def source_hash(build, root=None):
    """The source hash of `build` as git has it: git archive of the project folder at that commit, with the same
    files left out as the build stamp leaves out. Any git error stops the deploy."""
    root = root or ROOT
    try:
        git = lambda *a: subprocess.run(['git', *a], cwd=root, capture_output=True, text=True, check=True).stdout.strip()
        top, prefix = git('rev-parse', '--show-toplevel'), git('rev-parse', '--show-prefix').rstrip('/')
        # From the repo top: git archive run inside a subfolder archives that subfolder's path within the named tree,
        # which inside <commit>:<prefix> does not exist, and gives an empty tar with exit 0 (CoS, 2026-12-19).
        raw = subprocess.run(['git', 'archive', '--format=tar', f'{build}:{prefix}' if prefix else build],
                             cwd=top, capture_output=True, check=True).stdout
    except (OSError, subprocess.CalledProcessError) as e:
        raise SystemExit(f'git archive of {build} failed ({type(e).__name__}): run this from the real repo. Nothing was uploaded.')
    rec = {}
    with tarfile.open(fileobj=io.BytesIO(raw)) as tar:
        for m in tar.getmembers():
            parts = m.name.split('/')
            if not m.isfile() or any(p in SKIP_DIRS for p in parts[:-1]) or skip_file(parts[-1]):
                continue
            rec[m.name] = hashlib.sha256(tar.extractfile(m).read()).hexdigest()
    if not rec:   # an empty archive must never give a usable hash
        raise SystemExit(f'git archive of {build} held no source files. Nothing was uploaded.')
    return hash_lines(rec)


def stamp_problems(stamp, build, files, src_hash):
    """dist/ must be the real-site build of this commit's source, unchanged since the build. The commit name alone
    proves nothing (an export sets it from HYPE_BUILD_ID): the source hash must match git archive of the commit."""
    if not isinstance(stamp, dict):
        return ['.astro/build-stamp.json is missing: run npm run build (no PUBLIC_PREVIEW) on this commit']
    out = []
    if stamp.get('preview'):
        out.append('the build stamp says test-site build')
    if not re.fullmatch(r'\d{4}-\d{2}-\d{2}', str(stamp.get('privacyDate') or '')):
        out.append('the build stamp has no privacy effective date: build with HYPE_PRIVACY_EFFECTIVE_DATE=YYYY-MM-DD '
                   '(or set PRIVACY_EFFECTIVE_DATE in src/lib/privacy-date.mjs)')
    if stamp.get('commit') != build:
        out.append(f'dist/ was built from {stamp.get("commit") or "an unknown commit"}, not {build}')
    if not stamp.get('sourceHash') or stamp.get('sourceHash') != src_hash:
        out.append(f'the source the build saw is not {build} as committed (sourceHash differs: a changed, new or '
                   f'missing file{"" if stamp.get("clean") else "; the build was also not git-clean"})')
    want = stamp.get('files') if isinstance(stamp.get('files'), dict) else {}
    diff = same_release(want, files)
    if diff:
        out.append(f'{len(diff)} files in dist/ differ from the build (e.g. {diff[:5]})')
    return out


def joining_off_problems(stamp):
    """stage, cutover and a release without --joining-on: never a joining-on build (Join buttons to /join/)."""
    if isinstance(stamp, dict) and stamp.get('joinOnline') is True:
        return ['the build stamp says joining on (PUBLIC_JOIN_ONLINE=1): stage and cutover go with joining off; '
                'only release --joining-on --jamal-said-go takes this build']
    return []


def joining_env(env):
    """The plain values --joining-on binds, from this environment: (values, problems)."""
    vals = {name: str(env.get(var, '')).strip() for name, var in JOIN_ENV.items()}
    out = []
    for name, var in JOIN_ENV.items():
        if not vals[name]:
            out.append(f'{var} is not set (the Worker\'s {name})')
    # Strict, like the lead lists (reviewer, 2026-12-19): an empty entry (stray or doubled comma) is refused.
    if vals['JOIN_ALERT_TO'] and not all(EMAIL.match(t.strip()) for t in vals['JOIN_ALERT_TO'].split(',')):
        out.append('HYPE_LIVE_JOIN_ALERT_TO must be a comma list of email addresses (no empty entries)')
    # --joining-on binds whatever HYPE_LIVE_LEAD_FROM holds, so the same rule (@hypeathletics.org only) applies here.
    if vals['LEAD_FROM'] and not sender_ok(vals['LEAD_FROM']):
        out.append(SENDER_RULE)
    cap, res = vals['ABC_DAILY_CAP'], vals['ABC_SALE_RESERVE']
    if cap and not re.fullmatch(r'[1-9]\d{0,5}', cap):
        out.append('HYPE_LIVE_ABC_DAILY_CAP must be a whole number above 0')
    if res and not re.fullmatch(r'\d{1,6}', res):
        out.append('HYPE_LIVE_ABC_SALE_RESERVE must be a whole number')
    if re.fullmatch(r'[1-9]\d{0,5}', cap or '') and re.fullmatch(r'\d{1,6}', res or '') and int(res) >= int(cap):
        out.append('HYPE_LIVE_ABC_SALE_RESERVE must be below HYPE_LIVE_ABC_DAILY_CAP')
    vals['JOIN_MIN_AGE'] = JOIN_MIN_AGE
    return vals, out


def joining_problems(stamp, code, secret_names, d1_tables, env_problems=(), leads=None):
    """Every reason `release --joining-on` must not turn the checkout on ([] when none). code: what the source says
    (code_facts: termsVersion and OPEN_PLANS); d1_tables: {table: [columns]} as read from D1; leads: the set values
    from lead_env(). The checkout never goes live while the lead forms would show their fallback (reviewer, 2026-12-19):
    LEAD_FROM, LEAD_TO_TOUR, LEAD_TO_RENTAL_DH and LEAD_TO_RENTAL_WAYNE must all be set."""
    out = list(env_problems)
    for n in LEAD_REQUIRED:
        if not (leads or {}).get(n):
            out.append(f'--joining-on needs the lead forms working: {LEAD_ENV[n]} is not set (the Worker\'s {n})')
    stamp = stamp if isinstance(stamp, dict) else {}
    if stamp.get('joinOnline') is not True:
        out.append('the build stamp does not say joining on: build with PUBLIC_JOIN_ONLINE=1 (Join buttons to /join/)')
    tv = str(stamp.get('termsVersion') or '')
    if not re.fullmatch(r'[0-9a-f]{64}', tv):
        out.append('the build stamp has no key-terms version (termsVersion)')
    elif tv != str((code or {}).get('termsVersion') or ''):
        out.append('the build stamp\'s key-terms version is not the code\'s (server/join-flow.mjs termsVersion)')
    plans = (code or {}).get('openPlans') if isinstance((code or {}).get('openPlans'), dict) else {}
    for gym in OPEN_GYMS:
        entries = plans.get(gym) if isinstance(plans.get(gym), dict) else {}
        if not entries:
            out.append(f'OPEN_PLANS lists no plan for gym {gym}')
        for pid, note in entries.items():
            if not isinstance(note, str) or not note.strip():
                out.append(f'OPEN_PLANS {gym} {pid} has no note')
    for n in JOIN_SECRETS:
        if n not in secret_names:
            out.append(f'the Worker has no secret {n}')
    for n in JOIN_ENV:
        if n in secret_names:
            out.append(f'the Worker has a secret named {n}: --joining-on binds it as a plain value; delete the secret first')
    have = set((d1_tables or {}).get('join_attempts') or [])
    miss = [c for c in TERMS_COLUMNS if c not in have]
    if miss:
        out.append(f'D1 join_attempts lacks the terms columns {", ".join(miss)} (run deploy/join-migrate.sh)')
    return out


def code_facts(root=None):
    """termsVersion and OPEN_PLANS as the source computes them (node, from this checkout; sourceHash already ties it
    to the commit). Any failure stops the deploy."""
    script = ("Promise.all([import('./server/join-flow.mjs'), import('./server/abc.js')]).then(async ([f, a]) => "
              "console.log(JSON.stringify({ termsVersion: await f.termsVersion(), openPlans: a.OPEN_PLANS })))")
    try:
        raw = subprocess.run(['node', '--input-type=module', '-e', script], cwd=root or ROOT, capture_output=True, text=True, check=True).stdout
        return json.loads(raw.strip().splitlines()[-1])
    except (OSError, subprocess.CalledProcessError, ValueError, IndexError) as e:
        raise SystemExit(f'Could not read the key-terms version and OPEN_PLANS from the source ({type(e).__name__}). Nothing was uploaded.')


def age_problem(built_at, now=None, max_hours=MAX_AGE_HOURS):
    """The build day drives which programs show, so a build made too long ago is built and staged again instead."""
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
    """The D1 database has exactly the tables and columns deploy/join-schema.sql makes."""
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
    """The staging hostname may only carry this Worker's own Custom Domain record, nothing else."""
    if attached_here(domains, host):
        return []
    hits = [f'{r.get("type")} {r.get("name")}' for r in records or [] if r.get('name') == host]
    return [f'{host} already has DNS records ({", ".join(hits)}): choose another staging hostname'] if hits else []


def web_records(records, names=(DOMAIN, WWW)):
    """The apex and www records cutover replaces: A, AAAA and CNAME only. Mail and verification records stay."""
    return [r for r in records or [] if r.get('name') in names and r.get('type') in WEB_TYPES]


def plan_rows(records):
    """What a plan names for each record to delete: enough to see it and to notice any change before the go."""
    return sorted(({'id': r.get('id'), 'type': r.get('type'), 'name': r.get('name'), 'content': r.get('content')} for r in records),
                  key=lambda r: (r['name'] or '', r['type'] or '', r['content'] or '', r['id'] or ''))


def zone_problems(text, to_delete):
    """The saved zone must be a BIND file (an SOA line), not an API error, and must hold every record cutover deletes."""
    try:
        if isinstance(json.loads(text), dict):
            return ['the zone export is an API reply, not a BIND file']
    except ValueError:
        pass
    lines = []
    for raw in str(text).splitlines():
        line = raw.split(';', 1)[0].strip()
        t = line.split()
        if 'IN' in t:
            i = t.index('IN')
            if len(t) > i + 2:   # name [ttl] IN type content...
                lines.append((t[0].rstrip('.').lower(), t[i + 1].upper(), ' '.join(t[i + 2:]).rstrip('.').lower()))
    out = []
    if not any(typ == 'SOA' for _, typ, _ in lines):
        out.append('the zone export has no SOA line: it is not a BIND zone file')
    for r in to_delete:
        want = (str(r.get('name', '')).lower(), str(r.get('type', '')).upper(), str(r.get('content', '')).rstrip('.').lower())
        if want not in lines:
            out.append(f'the zone export lacks {want[1]} {want[0]} {want[2]}')
    return out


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


def bindings(build, site_ns, daypass_ns, d1_id, joining=None, leads=None, switches=None, paused=False, prospects=False):
    """joining: None (joining off: JOIN_ENABLED and ABC_AGREEMENTS_ENABLED bound empty, so a release without the flag
    turns the checkout back off), or the values from joining_env() for `release --joining-on`. leads: the set values
    from lead_env(), bound as plain text joining on or off (LEAD_FROM once: --joining-on binds its own).
    paused (`release --joining-paused`, 2026-12-27): everything --joining-on binds, except JOIN_ENABLED ''.
    prospects (`release --joining-prospects`, 2026-12-27): everything --joining-on binds, except ABC_AGREEMENTS_ENABLED
    '', plus ABC_PROSPECTS_ENABLED and ABC_PAYPAGE_OFF "true": the front desk pass, no card form."""
    out = [
        {'type': 'kv_namespace', 'name': 'SITE', 'namespace_id': site_ns},
        {'type': 'kv_namespace', 'name': 'DAYPASS', 'namespace_id': daypass_ns},
        {'type': 'd1', 'name': 'JOIN_DB', 'id': d1_id},
        {'type': 'plain_text', 'name': 'SITE_URL', 'text': f'https://{DOMAIN}'},
        # Online joining (src/data/site.ts joinOnlineEnabled, server/join.js): off unless release --joining-on.
        {'type': 'plain_text', 'name': 'JOIN_ENABLED', 'text': 'true' if joining and not paused else ''},
        {'type': 'plain_text', 'name': 'ABC_AGREEMENTS_ENABLED', 'text': 'true' if joining and not prospects else ''},
        # Meta Conversions API off until General Counsel answers (as on the test site), unless switch_env read "true".
        {'type': 'plain_text', 'name': 'META_CAPI_ENABLED', 'text': 'true' if (switches or {}).get('META_CAPI_ENABLED') == 'true' else 'false'},
        {'type': 'plain_text', 'name': 'JOIN_BUILD_ID', 'text': build},
    ]
    # The on/off switches (SWITCH_ENV), always bound: '' (off) unless switch_env read exactly "true".
    for name in SWITCH_ENV:
        if name == 'META_CAPI_ENABLED':   # bound once, above ("false" when off)
            continue
        out.append({'type': 'plain_text', 'name': name, 'text': 'true' if (switches or {}).get(name) == 'true' else ''})
    if joining:
        for name in ('JOIN_ALERT_TO', 'LEAD_FROM', 'ABC_DAILY_CAP', 'ABC_SALE_RESERVE', 'JOIN_MIN_AGE'):
            out.append({'type': 'plain_text', 'name': name, 'text': str(joining[name])})
    if joining and prospects:
        out.append({'type': 'plain_text', 'name': 'ABC_PROSPECTS_ENABLED', 'text': 'true'})
        out.append({'type': 'plain_text', 'name': 'ABC_PAYPAGE_OFF', 'text': 'true'})
    for name in LEAD_ENV:
        if (leads or {}).get(name) and not (joining and name == 'LEAD_FROM'):
            out.append({'type': 'plain_text', 'name': name, 'text': str(leads[name])})
    return out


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
    """No Worker yet means no secrets; once it exists, its secrets are read, and any error stops the deploy."""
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


def api_delete(url, text=None):
    """A Cloudflare DELETE whose success may come back as an empty body (2026-12-19: the Workers custom domain detach
    answered 2xx with no body, and json.loads stopped the cutover after the detach had worked). curl appends the HTTP
    status on its own last line. A 2xx with an empty body is success; a JSON body must say success, as dp.api demands;
    anything else (no status, a non-2xx, a body that is not JSON) stops with the status."""
    out = (text or dp.api_text)('DELETE', url, '-w', '\n%{http_code}')
    body, _, code = out.rpartition('\n')
    code = code.strip()
    if not code.isdigit():
        raise SystemExit(f'DELETE {url} failed: no HTTP status in the reply')
    ok = 200 <= int(code) < 300
    if ok and not body.strip():
        return None
    try:
        data = json.loads(body)
    except ValueError:
        raise SystemExit(f'DELETE {url} failed: HTTP {code}, a reply that is not JSON')
    if not ok or not isinstance(data, dict) or not data.get('success'):
        raise SystemExit(f'DELETE {url} failed: HTTP {code} {data.get("errors") if isinstance(data, dict) else data}')
    return data.get('result')


def detach(cfg, hostname, delete=None):
    for d in domains(cfg, hostname):
        if d.get('service') == SCRIPT:
            (delete or api_delete)(f'{cfg["api"]}/workers/domains/{d["id"]}')
            print(f'  detached https://{hostname}/')


def robots_header(url):
    req = urllib.request.Request(url, headers={'user-agent': 'hype-live-deploy-check', 'cache-control': 'no-cache'})
    with urllib.request.urlopen(req, timeout=15) as r:
        return r.headers.get('x-robots-tag') or ''


def load_stamp(path=None):
    try:
        return json.load(open(path or STAMP))
    except (OSError, ValueError):
        return None


# ---------------------------------------------------------------- upload steps

def prepare(cfg, step, restored=False, joining=False, paused=False, prospects=False):
    """Every check before an upload (stage or release). Uploads nothing. Returns what the upload needs.
    joining: `release --joining-on` (technical reviewer, 2026-12-19): the checkout and ABC writes on, only after every
    joining check passes; without it the build must be joining off, and the release binds both switches empty."""
    if not os.path.exists(os.path.join(DIST, 'index.html')):
        raise SystemExit('dist/ is empty. Run a real-site build: npm run build (no PUBLIC_PREVIEW). Nothing was uploaded.')
    build = dp.build_id()
    stamp = load_stamp()
    files = file_record()
    index_html = open(os.path.join(DIST, 'index.html'), encoding='utf-8').read()
    bad = stamp_problems(stamp, build, files, source_hash(build)) + refusals(os.environ, index_html)
    if joining and step != 'release':
        bad.append('--joining-on is for release only (stage and cutover go with joining off)')
    # --joining-paused: a joining-on build with every joining check and binding, but JOIN_ENABLED '' (sign-ups stay
    # paused). Never with --joining-on, never outside release (main() and release() refuse both too).
    if paused and (not joining or step != 'release'):
        bad.append('--joining-paused is for release only, on its own (not with --joining-on)')
    # --joining-prospects (2026-12-27): a joining-on build with every joining check, but the front desk pass in place
    # of the card checkout (bindings: ABC_AGREEMENTS_ENABLED '', ABC_PROSPECTS_ENABLED and ABC_PAYPAGE_OFF "true").
    if prospects and (not joining or paused or step != 'release'):
        bad.append('--joining-prospects is for release only, on its own (not with --joining-on or --joining-paused)')
    if not joining:
        bad += joining_off_problems(stamp)
    join_vals, join_env_bad = joining_env(os.environ) if joining else (None, [])
    lead_vals, lead_bad, lead_note = lead_env(os.environ)
    bad += lead_bad
    if step == 'release' and not bad:
        if restored:
            # A kept release put back by `restore`: the age limit is waived only for exactly those files.
            kept = load_stamp(os.path.join(cfg['releases'], build, 'record.json'))
            if not kept or kept.get('build') != build or same_release(kept.get('files', {}), files):
                bad.append(f'--restored: dist/ is not the kept release {build} (run: deploy-live.py restore {build})')
        else:
            old = age_problem(stamp.get('builtAt'))
            if old:
                bad.append(old)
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
    # The database first: a schema refusal stops before any KV namespace is made.
    db = d1_id(cfg)
    actual = d1_schema(cfg, db)
    bad = schema_problems(expected_schema(), actual)
    switch_vals, switch_bad = switch_env(os.environ)
    bad += switch_bad
    if joining:
        bad += joining_problems(stamp, code_facts(), secrets, actual, join_env_bad, leads=lead_vals)
    if bad:
        raise SystemExit('Refused: ' + '; '.join(bad) + '. Nothing was uploaded.')
    site_ns, daypass_ns = namespace_id(cfg, SITE_NS_TITLE), namespace_id(cfg, DAYPASS_NS_TITLE)
    binds = bindings(build, site_ns, daypass_ns, db, joining=join_vals, leads=lead_vals, switches=switch_vals, paused=paused, prospects=prospects)
    bad = refusals(os.environ, index_html, binds, secrets, joining=joining and not prospects, prospects=prospects)
    # The schedules this release sets must fit in the account's cron triggers, checked before anything is uploaded.
    counts = account_cron_counts(cfg)
    # Printed, so a person can compare them with a read by hand (technical reviewer, 2026-12-19).
    print('Cron triggers in the account now: ' + (', '.join(f'{n} {c}' for n, c in sorted(counts.items())) or 'none')
          + f' (limit {ACCOUNT_CRON_LIMIT})')
    room = cron_capacity_problem(counts, crons(joining))
    if room:
        bad.append(room)
    if bad:
        raise SystemExit('Refused: ' + '; '.join(bad) + '. Nothing was uploaded.')
    if lead_note:
        print(lead_note)
    return {'build': build, 'stamp': stamp, 'files': files, 'binds': binds, 'site_ns': site_ns, 'daypass_ns': daypass_ns, 'd1': db,
            'joining': bool(joining), 'paused': bool(paused), 'prospects': bool(prospects)}


def crons(joining):
    """The Worker's schedules: the weekly purge always; the 15-minute follow-up only with joining on."""
    return [{'cron': PURGE_CRON}] + ([{'cron': RECON_CRON}] if joining else [])


# Cron triggers the whole Cloudflare account may hold: 5 on the free plan (the account stays on it). Learned from
# Cloudflare error 10072 on the release of 2026-12-19, when the test Worker held '*/15' and this one could not get it.
ACCOUNT_CRON_LIMIT = 5


def cron_capacity_problem(counts, wanted, script=SCRIPT, limit=ACCOUNT_CRON_LIMIT):
    """counts: {worker name: how many schedules it has now}. This Worker's own are replaced, so they don't count."""
    others = sum(n for name, n in counts.items() if name != script)
    if others + len(wanted) <= limit:
        return ''
    held = ', '.join(f'{name} {n}' for name, n in sorted(counts.items()) if name != script and n)
    return (f'the account holds {others} cron triggers on other Workers ({held or "none"}) and this release needs '
            f'{len(wanted)} ({", ".join(c["cron"] for c in wanted)}); the account allows {limit}')


def account_cron_counts(cfg):
    """How many schedules each Worker in the account has now (read only)."""
    counts = {}
    for s in dp.api('GET', f'{cfg["api"]}/workers/scripts') or []:
        name = s.get('id') or s.get('name') or ''
        if not name:
            continue
        got = dp.api('GET', f'{cfg["api"]}/workers/scripts/{name}/schedules') or {}
        counts[name] = len(got.get('schedules') or []) if isinstance(got, dict) else len(got)
    return counts


def check_terms_version(base, want, read=None):
    """After a --joining-on upload: the live Worker accepts the key-terms version the build's /join/ page sends."""
    read = read or (lambda u: json.load(urllib.request.urlopen(urllib.request.Request(
        u, headers={'user-agent': 'hype-live-deploy-check', 'cache-control': 'no-cache'}), timeout=15)))
    got = str((read(f'{base}/api/join/version') or {}).get('termsVersion') or '')
    if got != want:
        raise SystemExit(f'{base}/api/join/version answers key-terms version {got or "none"}, not the build\'s {want}. '
                         f'Run release again WITHOUT --joining-on (Jamal\'s go) to turn the checkout off.')


def check_lead_from(binds, read):
    """After a release upload (CTO, 2026-12-27): the Worker's LEAD_FROM, read back from its settings, equals what this
    release bound (both absent when the lead forms are off and joining is off). read() returns the settings result."""
    want = next((b.get('text') for b in binds if b.get('name') == 'LEAD_FROM'), None)
    got_b = next((b for b in ((read() or {}).get('bindings') or []) if b.get('name') == 'LEAD_FROM'), None)
    got = None if got_b is None else (got_b.get('text') if got_b.get('type') == 'plain_text' else f'<{got_b.get("type")}>')
    if got != want:
        raise SystemExit(f'the Worker\'s LEAD_FROM reads back as {got!r}, not the bound {want!r}. Fix it by hand and read it back.')
    print(f'  LEAD_FROM reads back as bound: {got!r}')


def og_problem(rec, stamp, files):
    """Why rec can't be the share photo record of this release ('' when it can)."""
    if not isinstance(rec, dict) or not isinstance(rec.get('pages'), dict) or not rec['pages'] \
            or not re.fullmatch(r'\d{4}-\d{2}-\d{2}', str(rec.get('buildDate') or '')):
        return 'is missing, unreadable or incomplete'
    day = (stamp or {}).get('buildDate')
    if day and rec['buildDate'] != day:
        return f'was made with the build day {rec["buildDate"]}, but the release was built with {day}'
    extra = sorted(set(rec['pages']) - set(files or {}))
    if extra:
        return f'names {len(extra)} pages the release does not have (e.g. {extra[:3]})'
    return ''


def og_how_to(build, stamp, folder):
    """How to make the share photo record of a kept release that has none (every release kept before 2026-12-27's fix)."""
    stamp = stamp or {}
    day = stamp.get('buildDate') or ''
    if not day:   # built with no HYPE_BUILD_DATE: the day it was in Detroit when the build finished
        try:
            from zoneinfo import ZoneInfo
            t = datetime.datetime.fromisoformat(str(stamp.get('builtAt')).replace('Z', '+00:00'))
            day = t.astimezone(ZoneInfo('America/Detroit')).strftime('%Y-%m-%d')
        except Exception:
            day = '<the day it was built, YYYY-MM-DD>'
    privacy = stamp.get('privacyDate') or '<its privacy date, YYYY-MM-DD>'
    join = 'PUBLIC_JOIN_ONLINE=1 ' if stamp.get('joinOnline') is True else ''
    return ('To make it, rebuild that commit first (only this one file is taken from the rebuild; the kept pages stay as they are):\n'
            f'  1. In a separate clean checkout of {build}, with its node_modules:\n'
            f'     HYPE_BUILD_ID={build} HYPE_BUILD_DATE={day} HYPE_PRIVACY_EFFECTIVE_DATE={privacy} {join}npm run build\n'
            f'  2. Copy that checkout\'s .astro/og-sources.json to {os.path.join(folder, "og-sources.json")}\n'
            f'  3. Run again: python3 deploy/deploy-live.py restore {build}')


def keep_release(cfg, ctx, step):
    """dist/ as a tarball, the stamp, the share photo record and the record, in the durable releases folder; the newest
    3 are kept. A release that could not be restored later is refused here, before any upload."""
    og = load_stamp(OG_SOURCES)
    bad = og_problem(og, ctx['stamp'], ctx['files'])
    if not bad and os.path.abspath(str(og.get('dist') or '')) != os.path.abspath(DIST):
        bad = f'is from another build folder ({og.get("dist")})'
    if bad:
        raise SystemExit(f'Refused: .astro/og-sources.json {bad}, so this release could not be put back later. Build again. Nothing was uploaded.')
    folder = os.path.join(cfg['releases'], ctx['build'])
    os.makedirs(folder, exist_ok=True)
    json.dump(og, open(os.path.join(folder, 'og-sources.json'), 'w'), indent=1)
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
    print(f'  {dp.upload_files(cfg["api"], ctx["site_ns"], max_writes=LIVE_MAX_WRITES)} files written')
    print('Uploading worker…')
    src = dp.worker_source(False, noindex_host=cfg['staging'], canonical_host=DOMAIN)
    meta = {'main_module': 'worker.js', 'compatibility_date': '2025-01-01', 'bindings': ctx['binds'], 'keep_bindings': ['secret_text']}
    dp.put_worker(SCRIPT, src, meta, ctx['build'], api_base=cfg['api'])
    # Once the Worker is up, a failed step after it does not stop the rest: the next steps and the checks still run,
    # and the step that failed is reported at the end (finish). Returns what failed.
    failed = []
    for name, step in [
        ('schedules', lambda: dp.api('PUT', f'{cfg["api"]}/workers/scripts/{SCRIPT}/schedules', '-H', 'content-type: application/json',
                                     '--data', json.dumps(crons(ctx.get('joining'))))),
        ('workers.dev address off', lambda: dp.api('POST', f'{cfg["api"]}/workers/scripts/{SCRIPT}/subdomain', '-H',
                                                   'content-type: application/json', '--data', '{"enabled": false}')),
    ]:
        try:
            step()
        except (SystemExit, Exception) as e:   # dp.api stops with SystemExit; curl or a bad reply raise others
            print(f'  FAILED: {name}: {e}. Going on with the next steps and the checks.')
            failed.append(f'{name}: {e}')
    return failed


KILL_JOINING = 'env -u CLOUDFLARE_API_TOKEN python3 deploy/join-switch.py live off'


def no_followup_warning(failed, joining):
    """Joining on and the schedules step failed: sign-ups take money with no 15-minute follow-up of unsettled ones.
    Said first, with the exact command to turn sign-ups off. Never run by itself: a person decides (technical reviewer,
    2026-12-19)."""
    if joining and any(f.startswith('schedules:') for f in failed):
        return (f'Sign-ups are ON without the 15-minute follow-up. To turn sign-ups off (a person decides): '
                f'{KILL_JOINING}\n')
    return ''


def run_checks(checks, failed, joining=False):
    """The after-upload checks, in order. If one fails, the message names it, every check it skipped, and every
    upload step that had already failed."""
    for i, (name, check) in enumerate(checks):
        try:
            check()
        except (SystemExit, Exception) as e:
            skipped =[n for n, _ in checks[i + 1:]]
            raise SystemExit(no_followup_warning(failed, joining) + f'{name} failed: {e}'
                             + (f' Skipped because of it: {", ".join(skipped)}.' if skipped else '')
                             + (f' Also failed during the upload: {"; ".join(failed)}.' if failed else ''))


def finish(failed, done, joining=False):
    """The end of stage or release: done, unless an upload step failed (then it says which, and stops non-zero)."""
    if failed:
        raise SystemExit(no_followup_warning(failed, joining) + f'{done} But these steps failed and were NOT done: {"; ".join(failed)}. '
                         f'Every check ran and passed. Fix them by hand, then read them back.')
    print(done)


def stage():
    cfg = settings()
    ctx = prepare(cfg, 'stage')
    print(f'Staging build {ctx["build"]} on https://{cfg["staging"]}/ (noindex)')
    keep_release(cfg, ctx, 'stage')
    failed = upload(cfg, ctx)

    def staging_host():
        if not attached_here(domains(cfg, cfg['staging']), cfg['staging']):
            attach(cfg, cfg['staging'])
        print('Checking the new Worker answers…')

    def noindex():
        if 'noindex' not in robots_header(f'https://{cfg["staging"]}/'):
            raise SystemExit(f'https://{cfg["staging"]}/ answered without x-robots-tag noindex. Detach the staging domain by hand now.')
    run_checks([('staging hostname', staging_host),
                ('check_new_worker', lambda: dp.check_new_worker(f'https://{cfg["staging"]}', ctx['build'])),
                ('noindex check', noindex)], failed)
    finish(failed, f'Staged. Review https://{cfg["staging"]}/ ; then cutover --plan, and cutover only with Jamal\'s go, '
                   f'within {MAX_AGE_HOURS} hours of the build.')


def check_paused(base, build, read_settings, read=None, tries=12, sleep=None):
    """After a --joining-paused upload (2026-12-27): the Worker's JOIN_ENABLED reads back '' (plain text), the sign-up
    API answers 404 (/api/join/plans?club=9554), and /api/join/version answers this build. Any difference stops."""
    got_b = next((b for b in ((read_settings() or {}).get('bindings') or []) if b.get('name') == 'JOIN_ENABLED'), None)
    if not got_b or got_b.get('type') != 'plain_text' or got_b.get('text') != '':
        shown = None if not got_b else (got_b.get('text') if got_b.get('type') == 'plain_text' else f'<{got_b.get("type")}>')
        raise SystemExit(f'the Worker\'s JOIN_ENABLED reads back as {shown!r}, not \'\': sign-ups may be open. '
                         f'Stop them now (a person decides): {KILL_JOINING}')

    def default_read(u):
        try:
            with urllib.request.urlopen(urllib.request.Request(u, headers={'user-agent': 'hype-live-deploy-check', 'cache-control': 'no-cache'}), timeout=15) as r:
                return r.status, json.loads(r.read().decode('utf-8') or '{}')
        except urllib.error.HTTPError as e:
            return e.code, {}
    read = read or default_read
    sleep = sleep or __import__('time').sleep
    status, _ = read(f'{base}/api/join/plans?club=9554')
    if status != 404:
        raise SystemExit(f'{base}/api/join/plans?club=9554 answered {status}, not 404: sign-ups may be open. '
                         f'Stop them now (a person decides): {KILL_JOINING}')
    status, body = read(f'{base}/api/join/version')
    got = str((body or {}).get('build') or '')
    # check_paused runs FIRST (CTO, 2026-12-27), before check_new_worker, so the new Worker may still be spreading:
    # the version is read again, a few times, until it answers this build. The two sign-ups-off proofs above are not
    # waited for: the Worker live before this release is paused too, so they hold the whole time or it stops.
    for _ in range(tries - 1):
        if status == 200 and got == build:
            break
        sleep(10)
        status, body = read(f'{base}/api/join/version')
        got = str((body or {}).get('build') or '')
    if status != 200 or got != build:
        raise SystemExit(f'{base}/api/join/version answered {status} with build {got or "none"}, not {build}.')
    print(f'  joining paused: JOIN_ENABLED \'\', /api/join/plans 404, /api/join/version {build}')


PROSPECTS_SETTINGS = {'JOIN_ENABLED': 'true', 'ABC_AGREEMENTS_ENABLED': '', 'ABC_PROSPECTS_ENABLED': 'true', 'ABC_PAYPAGE_OFF': 'true'}
STREAK = 3   # check_prospects: answers in a row, for the version and for each probe


def check_prospects(base, build, read_settings, read=None, post=None, tries=12, sleep=None):
    """After a --joining-prospects upload (2026-12-27): the four switches read back exactly as PROSPECTS_SETTINGS
    (plain text), /api/join/version answers this build (waited for, as check_paused), then the card paths are shut:
    POST /api/join/agreement answers 503 not_enabled and POST /api/join/paypage 503 paypage_not_ready (no ABC call
    either way: both answer before any). Any difference stops, with the command that turns sign-ups off."""
    got = {b.get('name'): b for b in ((read_settings() or {}).get('bindings') or [])}
    for name, want in PROSPECTS_SETTINGS.items():
        b = got.get(name)
        shown = None if not b else (b.get('text') if b.get('type') == 'plain_text' else f'<{b.get("type")}>')
        if shown != want:
            raise SystemExit(f'the Worker\'s {name} reads back as {shown!r}, not {want!r}. '
                             f'Stop sign-ups now (a person decides): {KILL_JOINING}')

    def default_read(u):
        try:
            with urllib.request.urlopen(urllib.request.Request(u, headers={'user-agent': 'hype-live-deploy-check', 'cache-control': 'no-cache'}), timeout=15) as r:
                return r.status, json.loads(r.read().decode('utf-8') or '{}')
        except urllib.error.HTTPError as e:
            return e.code, {}

    def default_post(u, body):
        req = urllib.request.Request(u, data=json.dumps(body).encode(), method='POST',
                                     headers={'user-agent': 'hype-live-deploy-check', 'content-type': 'application/json'})
        try:
            with urllib.request.urlopen(req, timeout=15) as r:
                return r.status, json.loads(r.read().decode('utf-8') or '{}')
        except urllib.error.HTTPError as e:
            try:
                return e.code, json.loads(e.read().decode('utf-8') or '{}')
            except ValueError:
                return e.code, {}
    read, post = read or default_read, post or default_post
    sleep = sleep or __import__('time').sleep
    # The new Worker spreads over a minute or two, and the one before it (paused) may still answer some requests (the
    # 0bedc50 release, 2026-12-27: version new once, then a probe met the old Worker's 404). So (CTO, 2026-12-27):
    # 1. /api/join/version must answer this build STREAK times in a row (a miss starts the count again), within `tries`
    #    reads 10 s apart;
    # 2. then each probe must give its 503 STREAK times in a row, within `tries` posts 10 s apart (about 2 minutes).
    #    A 404 not_found is the old paused Worker: wait (the count starts again). A 2xx stops AT ONCE (a card path may
    #    be open). Anything else stops: the version is settled by then.
    streak, status, v = 0, None, ''
    for i in range(tries):
        if i:
            sleep(10)
        status, body = read(f'{base}/api/join/version')
        v = str((body or {}).get('build') or '')
        streak = streak + 1 if status == 200 and v == build else 0
        if streak == STREAK:
            break
    if streak < STREAK:
        raise SystemExit(f'{base}/api/join/version answered {status} with build {v or "none"}, not {build} '
                         f'{STREAK} times in a row within {tries} reads.')
    for path, error in (('agreement', 'not_enabled'), ('paypage', 'paypage_not_ready')):
        streak = 0
        for i in range(tries):
            if i:
                sleep(10)
            status, body = post(f'{base}/api/join/{path}', {'club': '9554'})
            got = (body or {}).get('error')
            if 200 <= status < 300 or not (status == 503 and got == error or status == 404 and got == 'not_found'):
                raise SystemExit(f'POST {base}/api/join/{path} answered {status} {got!r}, not 503 {error!r}: '
                                 f'a card path may be open. Stop sign-ups now (a person decides): {KILL_JOINING}')
            streak = streak + 1 if status == 503 else 0   # 404 not_found: the old Worker still answering
            if streak == STREAK:
                break
        if streak < STREAK:
            raise SystemExit(f'POST {base}/api/join/{path} did not answer 503 {error!r} {STREAK} times in a row within '
                             f'{tries} tries (last {status} {got!r}). Stop sign-ups now (a person decides): {KILL_JOINING}')
    print(f'  front desk passes: {", ".join(f"{k} {v!r}" for k, v in PROSPECTS_SETTINGS.items())}; '
          f'/api/join/agreement and /api/join/paypage shut; /api/join/version {build}')


def release():
    need_go('release')
    restored = '--restored' in sys.argv
    joining = '--joining-on' in sys.argv
    paused = '--joining-paused' in sys.argv
    prospects = '--joining-prospects' in sys.argv
    if joining + paused + prospects > 1:
        raise SystemExit('Refused: only one of --joining-on, --joining-paused and --joining-prospects. Nothing was uploaded.')
    cfg = settings()
    ctx = prepare(cfg, 'release', restored=restored, joining=joining or paused or prospects, paused=paused, prospects=prospects)
    print(f'Releasing build {ctx["build"]} to https://{DOMAIN}/' + (' (a kept release, put back)' if restored else '')
          + (' with JOINING PAUSED: a joining-on build and its settings, JOIN_ENABLED empty (reopen: join-switch.py live restore)' if paused
             else ' with FRONT DESK PASSES: sign-ups on, no card form, no ABC agreement, ABC prospects on' if prospects
             else ' with JOINING ON: the checkout, ABC writes and the 15-minute follow-up' if joining else ' with joining off'))
    if not restored:
        keep_release(cfg, ctx, 'release')
    failed = upload(cfg, ctx)
    read_settings = lambda: dp.api('GET', f'{cfg["api"]}/workers/scripts/{SCRIPT}/settings')
    # Paused: the sign-ups-off proof goes FIRST (CTO, 2026-12-27), so another check failing can never skip it.
    # Prospects: the card-paths-shut proof goes first, for the same reason.
    run_checks(([('check_paused', lambda: check_paused(f'https://{DOMAIN}', ctx['build'], read_settings))] if paused else [])
               + ([('check_prospects', lambda: check_prospects(f'https://{DOMAIN}', ctx['build'], read_settings))] if prospects else [])
               + [('check_new_worker', lambda: dp.check_new_worker(f'https://{DOMAIN}', ctx['build'])),
                  ('check_lead_from', lambda: check_lead_from(ctx['binds'], read_settings))]
               + ([('check_terms_version', lambda: check_terms_version(f'https://{DOMAIN}', ctx['stamp']['termsVersion']))]
                  if joining or paused or prospects else []),
               failed, joining=joining or prospects)   # paused: sign-ups are off, so no "ON without the follow-up" warning
    # prospects: sign-ups are ON (front desk passes), so a failed schedules step warns too (CTO, 2026-12-27).
    finish(failed, f'Live: https://{DOMAIN}/ (build {ctx["build"]}). Kept releases: {cfg["releases"]}.\n' + release_rollback_steps(cfg),
           joining=joining or prospects)


def restored_release_steps(build, stamp):
    """The release command for a kept release just put back, from its stamp (CTO, 2026-12-27). A joining-on build is
    refused without a sign-up mode, and the stamp can't say which one it was released with, so both are printed."""
    cmd = f'  HYPE_BUILD_ID={build} python3 deploy/deploy-live.py release --restored'
    if (stamp or {}).get('joinOnline') is True:
        return ('This build has online sign-ups in it, so the release needs one of these (Jamal picks):\n'
                f'{cmd} --joining-prospects --jamal-said-go\n'
                '    (sign-ups on: front desk passes, no card)\n'
                f'{cmd} --joining-paused --jamal-said-go\n'
                '    (sign-ups off)')
    return f'{cmd} --jamal-said-go'


def release_rollback_steps(cfg):
    kept = sorted(n for n in (os.listdir(cfg['releases']) if os.path.isdir(cfg['releases']) else [])
                  if os.path.isfile(os.path.join(cfg['releases'], n, 'dist.tar.gz')))
    return ('To go back to an earlier release (Jamal\'s go): python3 deploy/deploy-live.py restore <commit>, then\n'
            '  the release command it prints (a build with online sign-ups needs a sign-up mode too)\n'
            f'  Kept: {", ".join(kept) or "none"}')


def restore():
    """Local only: put a kept release back into dist/ and .astro/. Changes nothing online."""
    build = (sys.argv[2] if len(sys.argv) > 2 else '').strip().lower()
    if not dp.BUILD_ID_RE.match(build):
        raise SystemExit('Usage: deploy-live.py restore <the full 40-character commit of a kept release>')
    folder = os.path.join(releases_dir(), build)
    tar_path, stamp_path = os.path.join(folder, 'dist.tar.gz'), os.path.join(folder, 'build-stamp.json')
    if not (os.path.isfile(tar_path) and os.path.isfile(stamp_path)):
        raise SystemExit(f'No kept release {build} in {releases_dir()}. Nothing changed.')
    # Before anything is touched: without the share photo record the built-site tests would stop the release later.
    stamp, og = load_stamp(stamp_path), load_stamp(os.path.join(folder, 'og-sources.json'))
    bad = og_problem(og, stamp, (stamp or {}).get('files'))
    if bad:
        raise SystemExit(f'The kept release {build} can\'t be put back yet: its share photo record (og-sources.json) {bad}. '
                         f'Nothing changed.\n{og_how_to(build, stamp, folder)}')
    if os.path.isdir(DIST):
        shutil.rmtree(DIST)
    os.makedirs(os.path.dirname(DIST), exist_ok=True)
    with tarfile.open(tar_path) as tar:
        for m in tar.getmembers():   # only dist/<files>, never a path that leaves it
            if not (m.isfile() or m.isdir()) or not (m.name == 'dist' or m.name.startswith('dist/')) or '..' in m.name.split('/'):
                raise SystemExit(f'{tar_path} holds {m.name!r}: not a kept dist/. Nothing more was changed.')
        try:
            tar.extractall(os.path.dirname(DIST), filter='data')
        except TypeError:   # Python without extraction filters; the member check above already ran
            tar.extractall(os.path.dirname(DIST))
    os.makedirs(os.path.dirname(STAMP), exist_ok=True)
    shutil.copyfile(stamp_path, STAMP)
    # The record names the dist/ folder it was built in, and the tests compare it: now it is this checkout's.
    json.dump({**og, 'dist': DIST + os.sep}, open(OG_SOURCES, 'w'), indent=1)
    print(f'Put back {build} into {DIST}, with {STAMP} and {OG_SOURCES}. Next, with Jamal\'s go:\n'
          + restored_release_steps(build, stamp))


# ---------------------------------------------------------------- cutover and its rollback

def rollback_steps(cfg, build):
    return (f'Rollback (Jamal\'s go): python3 deploy/deploy-live.py rollback --jamal-said-go\n'
            f'  It detaches {DOMAIN} and {WWW} from {SCRIPT} and re-creates the apex and www records saved in '
            f'{os.path.join(cfg["releases"], build, "dns-before-cutover.json")} (full zone export beside it).')


def cutover_plan(cfg, build):
    """Every check cutover makes, read-only. Returns the plan, the zone text and the apex/www records."""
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
    # Cutover is always with joining OFF (technical reviewer, 2026-12-19): never a joining-on build.
    kept = load_stamp(os.path.join(folder, 'build-stamp.json'))
    bad = joining_off_problems(kept or {})
    if bad:
        raise SystemExit('Refused: ' + '; '.join(bad) + '. Nothing changed.')
    index_html = open(os.path.join(DIST, 'index.html'), encoding='utf-8').read()
    bad = refusals(os.environ, index_html, secret_names=worker_secret_names(cfg))
    if bad:
        raise SystemExit('Refused: ' + '; '.join(bad) + '. Nothing changed.')
    # The Worker on staging still answers this commit (nobody staged another since).
    dp.check_new_worker(f'https://{cfg["staging"]}', build, tries=3, need=1)
    before = dns_records(cfg, DOMAIN) + dns_records(cfg, WWW)
    to_delete = web_records(before)
    zone = dp.api_text('GET', f'{cfg["zapi"]}/dns_records/export')
    bad = zone_problems(zone, to_delete)
    if bad:
        raise SystemExit('Refused: ' + '; '.join(bad) + '. Nothing changed.')
    plan = {'build': build, 'delete': plan_rows(to_delete), 'attach': [DOMAIN, WWW], 'detach': [cfg['staging']]}
    return folder, plan, zone, before


def plan_text(plan):
    lines = [f'Cutover plan for {plan["build"]}:']
    lines += [f'  delete DNS record {r["type"]} {r["name"]} -> {r["content"]}' for r in plan['delete']] or ['  delete no DNS records']
    lines += [f'  attach https://{h}/ to {SCRIPT}' for h in plan['attach']]
    lines += [f'  detach https://{h}/ (staging) after the site answers' for h in plan['detach']]
    return '\n'.join(lines)


def cutover():
    if '--plan' in sys.argv:
        cfg = settings()
        build = dp.build_id()
        folder, plan, _, _ = cutover_plan(cfg, build)
        json.dump(plan, open(os.path.join(folder, 'cutover-plan.json'), 'w'), indent=1, sort_keys=True)
        print(plan_text(plan) + f'\nSaved as {os.path.join(folder, "cutover-plan.json")}. Nothing changed. '
              f'Cutover runs only on Jamal\'s go on exactly this plan: cutover --jamal-said-go')
        return
    need_go('cutover')
    cfg = settings()
    build = dp.build_id()
    folder, plan, zone, before = cutover_plan(cfg, build)
    approved = load_stamp(os.path.join(folder, 'cutover-plan.json'))
    if not approved:
        raise SystemExit(f'No saved plan for {build}: run cutover --plan and show it to Jamal first. Nothing changed.')
    if approved != plan:
        raise SystemExit('The live DNS records or hostnames differ from the plan Jamal approved:\n'
                         f'APPROVED\n{plan_text(approved)}\nNOW\n{plan_text(plan)}\nRun cutover --plan again. Nothing changed.')
    # Save the zone and the exact apex and www records before anything changes, and read them back.
    open(os.path.join(folder, 'zone-before-cutover.txt'), 'w').write(zone)
    saved_path = os.path.join(folder, 'dns-before-cutover.json')
    json.dump(before, open(saved_path, 'w'), indent=1, sort_keys=True)
    kept = {r.get('id'): r for r in json.load(open(saved_path))}
    missing = [r for r in plan['delete'] if r['id'] not in kept or plan_rows([kept[r['id']]])[0] != r]
    if missing or zone_problems(open(os.path.join(folder, 'zone-before-cutover.txt')).read(), plan['delete']):
        raise SystemExit(f'The saved records in {folder} do not hold every record to delete. Nothing changed.')
    print(f'Cutover of {build}. Saved the zone and {len(before)} apex/www records in {folder}.')
    done, step = [], 'start'
    try:
        for r in plan['delete']:
            step = f'delete {r["type"]} {r["name"]} -> {r["content"]}'
            dp.api('DELETE', f'{cfg["zapi"]}/dns_records/{r["id"]}')
            done.append(step)
            print(f'  {step}')
        for h in plan['attach']:
            step = f'attach {h}'
            attach(cfg, h)
            done.append(step)
        # Certificate issuance can take minutes. Bounded wait (about 10 minutes).
        step = f'wait for https://{DOMAIN}/ to answer {build}'
        dp.check_new_worker(f'https://{DOMAIN}', build, tries=60, wait=10, need=3)
        done.append(step)
        step = f'check https://{DOMAIN}/ has no x-robots-tag'
        hdr = robots_header(f'https://{DOMAIN}/')
        if hdr:
            raise SystemExit(f'https://{DOMAIN}/ answers x-robots-tag {hdr!r}')
        done.append(step)
        for h in plan['detach']:
            step = f'detach {h}'
            detach(cfg, h)
            done.append(step)
    except (SystemExit, Exception) as e:
        raise SystemExit(f'CUTOVER STOPPED at: {step} ({type(e).__name__}: {e})\n'
                         f'Done before the failure: {"; ".join(done) if done else "nothing"}\n'
                         f'STATE: check https://{DOMAIN}/ by hand; the old records are saved in {saved_path}.\n' + rollback_steps(cfg, build))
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
    failed = []
    for h in (DOMAIN, WWW):
        try:
            detach(cfg, h)
        except (SystemExit, Exception) as e:
            failed.append(f'detach {h} ({e})')
    for r in saved:
        try:
            dp.api('POST', f'{cfg["zapi"]}/dns_records', '-H', 'content-type: application/json', '--data', json.dumps(restore_body(r)))
            print(f'  restored {r.get("type")} {r.get("name")} -> {r.get("content")}')
        except (SystemExit, Exception) as e:
            failed.append(f're-create {r.get("type")} {r.get("name")} -> {r.get("content")} ({e})')
    try:
        now = dns_records(cfg, DOMAIN) + dns_records(cfg, WWW)
        state = '; '.join(f'{r.get("type")} {r.get("name")} {r.get("content")}' for r in now) or 'none'
        have = {(r.get('type'), r.get('name'), r.get('content')) for r in now}
        still = [f'{r.get("type")} {r.get("name")} -> {r.get("content")}' for r in saved if (r.get('type'), r.get('name'), r.get('content')) not in have]
    except (SystemExit, Exception) as e:
        state, still = f'could not be read ({e})', ['unknown: read the zone by hand']
    print(f'Apex and www records now: {state}')
    if failed or still:
        raise SystemExit('ROLLBACK INCOMPLETE.\n  Failed: ' + ('; '.join(failed) or 'none') + '\n  Still missing: '
                         + ('; '.join(still) or 'none') + f'\n  The saved records and the zone export are in {folder}.')
    print('Rollback complete.')


if __name__ == '__main__':
    steps = {'stage': stage, 'cutover': cutover, 'release': release, 'restore': restore, 'rollback': rollback}
    step = sys.argv[1] if len(sys.argv) > 1 else ''
    if step not in steps:
        raise SystemExit('Usage: deploy-live.py stage | cutover --plan | cutover --jamal-said-go | release --jamal-said-go '
                         '[--restored] [--joining-on | --joining-paused | --joining-prospects] | restore <commit> | rollback --jamal-said-go')
    if '--joining-on' in sys.argv and step != 'release':
        raise SystemExit('--joining-on is for release only: stage and cutover go with joining off. Nothing changed.')
    if '--joining-paused' in sys.argv and step != 'release':
        raise SystemExit('--joining-paused is for release only: stage and cutover go with joining off. Nothing changed.')
    if '--joining-prospects' in sys.argv and step != 'release':
        raise SystemExit('--joining-prospects is for release only: stage and cutover go with joining off. Nothing changed.')
    steps[step]()
