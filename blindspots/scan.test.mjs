// node --test blindspots/scan.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { scanRepo, portfolioDrift } from './scan.mjs';

function fixture(files, commits = 1) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dna-bs-'));
  const g = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'ignore', env: { ...process.env, GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@example.com', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@example.com' } });
  g('init', '-q');
  for (const [p, body] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), body); }
  g('add', '-A'); g('commit', '-qm', 'one');
  for (let i = 1; i < commits; i++) { fs.appendFileSync(path.join(dir, 'README.md'), `\n${i}`); g('commit', '-qam', `c${i}`); }
  return dir;
}
const by = (res, n) => res.outputs.find((o) => o.skill === n);

test('runtime, perf-cliff and data-flow skills stay GAP: no guessing', () => {
  const res = scanRepo(fixture({ 'README.md': '# x\nA real readme.', 'a.js': 'const m = new Map();' }));
  for (const n of [20, 23, 28]) { assert.equal(by(res, n).status, 'gap'); assert.equal(by(res, n).evidence.length, 0); assert.ok(by(res, n).gaps[0].length > 10); }
  for (const o of res.outputs) { assert.equal(o.canonicalWrite, false); assert.equal(o.promoted, false); }
});

test('29 flags outbound calls without timeouts and the ignored fetch { timeout } option', () => {
  const res = scanRepo(fixture({
    'README.md': '# x\nok',
    'server.js': "const a = await fetch('https://api.example.com/x', { timeout: 5000 });\nconst b = await fetch('https://api.example.com/y');\n",
    'ok.js': "const c = await fetch('https://api.example.com/z', { signal: AbortSignal.timeout(5000) });\n",
    'job.py': "import requests\nrequests.get('https://example.com')\nrequests.get('https://example.com', timeout=5)\n",
  }));
  const k = by(res, 29).findingsByKind;
  assert.equal(k.fetch_timeout_option_ignored, 1);
  assert.equal(k.outbound_call_no_timeout, 1);
  assert.equal(k.python_request_no_timeout, 1);
  assert.ok(by(res, 29).evidence.every((e) => e.path !== 'ok.js'));
});

test('24 finds silent fallbacks; 27 finds browser-side authz and provider calls', () => {
  const res = scanRepo(fixture({
    'README.md': '# x\nok',
    'src/load.js': "try { go() } catch (e) {}\np.catch(() => null)\ntry { x() } catch { /* best effort */ }\n",
    'src/rooms/Admin.tsx': "if (user.role === 'admin') show()\nfetch('https://api.anthropic.com/v1/messages')\n",
    'server/auth.js': "if (user.role === 'admin') allow()\n",
  }));
  assert.deepEqual(by(res, 24).findingsByKind, { empty_catch: 1, swallowed_promise: 1, empty_catch_commented: 1 });
  const k = by(res, 27).findingsByKind;
  assert.equal(k.client_side_authz, 1, 'server-side role checks are not flagged');
  assert.equal(k.provider_call_from_client, 1);
});

test('22 flags placeholder READMEs and a single human author; 25 needs a real series', () => {
  const res = scanRepo(fixture({ 'README.md': '# x\n_TODO: one-paragraph description of what this repo does._', 'a.js': '// HACK: keep\n' }, 3));
  const k22 = by(res, 22);
  assert.ok(k22.evidence.some((e) => e.kind === 'placeholder_readme'));
  assert.ok(k22.evidence.some((e) => e.kind === 'workaround_marker'));
  assert.equal(k22.findings[0].kind, 'single_human_author');
  assert.equal(by(res, 25).status, 'gap', 'three commits are not a velocity series');
  const ok = scanRepo(fixture({ 'README.md': '# x\nok' }, 8));
  assert.equal(by(ok, 25).status, 'ran');
  assert.equal(by(ok, 25).commitsPer4Weeks.length, 12);
});

test('21 portfolio drift: same package at different majors across repos', () => {
  const drift = portfolioDrift({
    a: [{ name: 'react', range: '^18.2.0', field: 'dependencies' }, { name: 'zod', range: '^3.0.0', field: 'dependencies' }],
    b: [{ name: 'react', range: '^19.0.1', field: 'dependencies' }, { name: 'zod', range: '^3.2.0', field: 'dependencies' }],
  });
  assert.deepEqual(drift, [{ package: 'react', majors: { 18: ['a'], 19: ['b'] } }]);
});

test('30 cortex lists what ran and what each GAP needs', () => {
  const res = scanRepo(fixture({ 'README.md': '# x\nok' }));
  const c = by(res, 30);
  assert.ok(c.covered.includes(24) && c.covered.includes(29));
  assert.ok(c.gapSkills.some((g) => g.skill === 20 && /traces/.test(g.needs)));
});

test('22 flags counts typed into code (frozen facts)', () => {
  const res = scanRepo(fixture({ 'README.md': '# x\nok', 'src/a.tsx': "const [atoms, setAtoms] = useState('1,690');\nconst n = d.brain_atoms || '1,684'\nconst ok = d.brain_atoms > 0 ? d.brain_atoms : null\n" }));
  assert.equal(by(res, 22).evidence.filter((e) => e.kind === 'frozen_count').length, 2);
});
