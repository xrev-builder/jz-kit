// deploy/offer-slot.py (CTO, 2026-12-27): free or keep one spot of a limited offer, by hand. Run here on a real SQLite
// database made from deploy/join-schema.sql and filled by the site's own claim (server/joinstore.js startOfferPass), so
// the script, the claim and the table are tested together. No network: the script's database call is replaced.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startOfferPass } from '../server/joinstore.js';

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const SCRIPT = at('deploy/offer-slot.py');
const noPy = spawnSync('python3', ['--version']).status !== 0 && 'no python3';
const hex = (n) => n.toString(16).padStart(32, '0');
const LIMIT = 3;

// The claim's two statements for one person, as the site builds them.
async function claim(n, tx = hex(n)) {
  let sent;
  const db = { prepare: (sql) => ({ bind: (...a) => ({ sql, a }) }), batch: async (list) => { sent = list; return [{ meta: { changes: 1 } }, { meta: { changes: 1 } }]; } };
  await startOfferPass(db, { tx, club: '9554', planId: 'a'.repeat(32), planName: 'Couple, New Year special', dueToday: 8700, code: 'AAAA-AAAA', now: new Date('2026-12-28T15:00:00Z'),
    member: { firstName: 'Zelda', lastName: 'Quimby', email: `zelda${n}@example.com`, cellPhone: `313555010${n}` } }, { offer: 'ny2027', limit: LIMIT });
  return sent.map(({ sql, a }) => [sql, a]);
}
const PY = `
import contextlib, importlib.util, io, json, sqlite3, sys
job = json.load(sys.stdin)
spec = importlib.util.spec_from_file_location('slot', job['script']); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
db = sqlite3.connect(':memory:', isolation_level=None); db.row_factory = sqlite3.Row; db.executescript(job['schema'])
sent = []; before_write = []
def query(sql):
    sent.append(sql)
    if not sql.startswith('SELECT') and before_write: db.execute(before_write.pop())
    return [dict(r) for r in db.execute(sql).fetchall()]
def claim(k):
    db.execute('BEGIN'); n = [db.execute(sql, a).rowcount for sql, a in job['claims'][k]]; db.execute('COMMIT'); return n
def state(): return [db.execute('SELECT COUNT(*) FROM offer_slots').fetchone()[0], db.execute('SELECT COUNT(kept_at) FROM offer_slots').fetchone()[0], db.execute('SELECT COUNT(*) FROM join_attempts').fetchone()[0]]
def cli(*argv):
    out = io.StringIO(); err = ''; sent.clear()
    with contextlib.redirect_stdout(out):
        try: m.main(list(argv), query)
        except SystemExit as e: err = str(e.code)
    return {'out': out.getvalue(), 'err': err, 'state': state(), 'writes': [s for s in sent if not s.startswith('SELECT')]}
o = {}
exec(job['body'])
print(json.dumps(o))
`;
async function py(body, claims = {}) {
  const r = spawnSync('python3', ['-I', '-c', PY], { encoding: 'utf8', input: JSON.stringify({ script: SCRIPT, schema: readFileSync(at('deploy/join-schema.sql'), 'utf8'), body, claims }) });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').at(-1));
}
const [A, B, C, D] = [1, 2, 3, 4].map(hex);
const CLAIMS = async () => ({ a: await claim(1), b: await claim(2), c: await claim(3), d: await claim(4), a_new: await claim(1, hex(9)) });
const FILL = "for k in 'abc': claim(k)\n";

test('free: shows first and changes nothing; with --apply that one spot goes, the sign-up record stays, and the offer opens for one more', { skip: noPy }, async () => {
  const o = await py(`${FILL}
o['full'] = claim('d')
o['show'] = cli('free', 'hype-join-live', '${A}')
o['still'] = claim('d')
o['apply'] = cli('free', 'hype-join-live', '${A}', '--apply')
o['rows'] = [r[0] for r in db.execute('SELECT tx FROM offer_slots ORDER BY tx')]
o['old_id'] = claim('a')
o['next'] = claim('d')
o['full_again'] = claim('a_new')
o['twice'] = cli('free', 'hype-join-live', '${A}', '--apply')`, await CLAIMS());
  assert.deepEqual([o.full, o.still], [[0, 0], [0, 0]], 'full before, and still full after only showing');
  assert.deepEqual([o.show.err, o.show.state, o.show.writes], ['', [3, 0, 3], []]);
  assert.match(o.show.out, /Plan: {4}Couple, New Year special\nTaken: {3}2026-12-28T15:00:00\.000Z\nKept: {4}no\nBefore: {2}3 spots taken, 0 of them kept\nAfter: {3}2 spots taken, 0 of them kept\nSHOWN ONLY, nothing was changed\./);
  assert.deepEqual([o.apply.err, o.apply.state, o.apply.writes.length], ['', [2, 0, 3], 1]);
  assert.match(o.apply.out, /Now: {5}2 spots taken, 0 of them kept\nFreed\. The sign-up record is untouched/);
  assert.deepEqual(o.rows, [B, C], 'only that spot');
  assert.deepEqual([o.old_id, o.next, o.full_again], [[0, 0], [1, 1], [0, 0]], 'one more person gets in, exactly one');
  assert.match(o.twice.err, /^Refused: no spot has this id/);
});

test('keep: shows first; with --apply it is marked, and a kept spot can be neither freed nor kept again', { skip: noPy }, async () => {
  const o = await py(`${FILL}
o['show'] = cli('keep', 'hype-join-live', '${B}')
o['apply'] = cli('keep', 'hype-join-live', '${B}', '--apply')
o['kept'] = [list(r) for r in db.execute('SELECT tx, kept_at FROM offer_slots WHERE kept_at IS NOT NULL')]
o['free'] = cli('free', 'hype-join-live', '${B}', '--apply')
o['again'] = cli('keep', 'hype-join-live', '${B}', '--apply')`, await CLAIMS());
  assert.deepEqual([o.show.err, o.show.state, o.show.writes], ['', [3, 0, 3], []]);
  assert.match(o.show.out, /After: {3}3 spots taken, 1 of them kept\nSHOWN ONLY/);
  assert.deepEqual([o.apply.err, o.apply.state], ['', [3, 1, 3]]);
  assert.match(o.apply.out, /Now: {5}3 spots taken, 1 of them kept\nMarked as kept\./);
  assert.equal(o.kept.length, 1); assert.equal(o.kept[0][0], B);
  assert.match(o.kept[0][1], /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.000Z$/);
  assert.match(o.free.err, /^Refused: this spot is marked as kept \(paid\)/);
  assert.match(o.again.err, /^Refused: this spot is already marked as kept/);
  for (const x of [o.free, o.again]) assert.deepEqual([x.writes, x.state], [[], [3, 1, 3]]);
});

test('refused with nothing written: an unknown id, part of an id, anything but an id, an id with two spots, wrong arguments', { skip: noPy }, async () => {
  const bad = [['free', 'db', D], ['free', 'db', A.slice(0, 31)], ['free', 'db', `${A}0`], ['free', 'db', `${A}\n`], ['free', 'db', "x' OR 1=1 --"], ['free', 'db', '%'], ['free', 'DB; x', A],
    ['free', 'db'], ['free', 'db', A, B], ['drop', 'db', A], ['free', 'db', A, '--force'], ['free', 'db', A, '--apply', '--apply'], []];
  const o = await py(`${FILL}
o['bad'] = [cli(*(x + (['--apply'] if len(x) == 3 else []))) for x in json.loads(${JSON.stringify(JSON.stringify(bad))})]
db.execute("INSERT INTO offer_slots (offer, tx, email_hash, phone_hash, taken_at) VALUES ('other', '${A}', 'e', 'p', '2026-12-28')")
o['two'] = cli('free', 'db', '${A}', '--apply')`, await CLAIMS());
  for (const [i, x] of o.bad.entries()) { assert.match(x.err, /^(Refused|usage)/, JSON.stringify(bad[i])); assert.deepEqual([x.writes, x.state], [[], [3, 0, 3]], JSON.stringify(bad[i])); }
  assert.match(o.two.err, /^Refused: 2 spots have this id/);
  assert.deepEqual([o.two.writes, o.two.state[0]], [[], 4]);
});

test('a spot marked as kept between the look and the change is not freed, and the script says so; a database that stops answering is "unknown"', { skip: noPy }, async () => {
  const o = await py(`${FILL}
before_write.append("UPDATE offer_slots SET kept_at = 'x' WHERE tx = '${A}'")
o['raced'] = cli('free', 'db', '${A}', '--apply')
real = query
def query(sql):
    if not sql.startswith('SELECT'): raise RuntimeError('no answer')
    return real(sql)
o['lost'] = cli('free', 'db', '${B}', '--apply')`, await CLAIMS());
  assert.match(o.raced.err, /^NOT freed: the spot is still there and was marked as kept/);
  assert.deepEqual(o.raced.state, [3, 1, 3]);
  assert.equal(o.raced.out.includes('Freed'), false);
  assert.match(o.lost.err, /^UNKNOWN whether it was changed: no answer\. Run it again without --apply/);
});

test('no name, email, phone or hash is ever printed or asked for', { skip: noPy }, async () => {
  const o = await py(`${FILL}
o['all'] = [cli('free', 'db', '${A}'), cli('keep', 'db', '${B}', '--apply'), cli('free', 'db', '${C}', '--apply'), cli('free', 'db', '${B}')]
o['hashes'] = [r[0] for r in db.execute('SELECT email_hash FROM offer_slots UNION SELECT phone_hash FROM offer_slots')]`, await CLAIMS());
  const said = JSON.stringify(o.all);
  for (const x of ['Zelda', 'Quimby', 'example.com', '313555', ...o.hashes]) assert.equal(said.includes(x), false, x);
  const src = readFileSync(SCRIPT, 'utf8').split('"""')[2];
  assert.equal(/SELECT \*|email|phone|first_name|last_name/i.test(src), false);
});

test('the real call: wrangler as join-migrate.sh uses it, --remote unless --local; only a successful reply counts; it is no web route', { skip: noPy }, async () => {
  const o = await py(`
o['cmd'] = [m.wrangler_command('hype-join-live', 'SELECT 1'), m.wrangler_command('hype-join-preview', 'SELECT 1', True)[5]]
o['rows'] = m.parse_rows('noise\\n[{"results": [{"n": 1}], "success": true, "meta": {}}]')
o['bad'] = []
for t in ['', 'no json', '[{"success": false}]', '[]', '[{"success": true}, {"success": true}]']:
    try: m.parse_rows(t); o['bad'].append(t)
    except ValueError: pass`);
  assert.deepEqual(o.cmd, [['npx', 'wrangler', 'd1', 'execute', 'hype-join-live', '--remote', '--json', '--command', 'SELECT 1'], '--local']);
  assert.deepEqual([o.rows, o.bad], [[{ n: 1 }], []]);
  assert.match(readFileSync(at('deploy/join-migrate.sh'), 'utf8'), /npx wrangler d1 execute "\$DB" "\$WHERE" --json --command/);
  for (const f of ['deploy/worker.js', ...readdirSync(at('server')).filter((x) => /\.m?js$/.test(x)).map((x) => `server/${x}`)]) {
    const code = readFileSync(at(f), 'utf8').replace(/(^|\s)\/\/.*$/gm, '');
    assert.equal(/offer-slot|SET kept_at|DELETE FROM offer_slots WHERE (?!taken_at < \?1)/.test(code), false, f);
  }
});
