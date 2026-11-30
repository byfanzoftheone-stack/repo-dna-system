#!/usr/bin/env node
// DNA blind-spot skills 20–30, as running analyzers.
//
// Contract (skills/20–30): GAP over guess. Evidence paths required. Fail closed. No auto-promote.
// "A markdown file is not a running analyzer." So every skill here either reports findings with
// file:line evidence measured from code and git, or reports status "gap" with the exact data it
// would need. Nothing is inferred from slogans, nothing is written to the Brain.
//
// Read-only: lists tracked files with git, reads them, never writes into the scanned repo.
//
// Usage:
//   node blindspots/scan.mjs <repo-dir> [--out <dir>]            one repo → 20_…json … 30_…json
//   node blindspots/scan.mjs --portfolio <root> [--out <dir>]    every checkout under <root>,
//                                                                 plus cross-repo version drift (21)
// Node 22, built-ins only.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCHEMA = 'repo-dna.blindspots/1';
const CODE_EXT = new Set(['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.py']);
const SKIP = [/(^|\/)(node_modules|dist|build|\.next|vendor|\.cargo|\.npm|\.cache|coverage)\//, /\.min\.js$/, /(^|\/)package-lock\.json$/];
const MAX_BYTES = 400 * 1024;
const MAX_EVIDENCE = 25;

const git = (cwd, ...a) => { try { return execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 }).trim(); } catch { return ''; } };
const isTest = (p) => /(^|\/)(tests?|__tests__|spec|fixtures?)\/|\.(test|spec)\.[a-z]+$/i.test(p);
const isClient = (p) => /\.(tsx|jsx)$/.test(p) || /(^|\/)(src\/(components|rooms|pages|app)|public|frontend|client)\//.test(p) && !/(^|\/)(api|server|functions)\//.test(p);

/** Tracked source files of one repo, with text loaded lazily and capped. */
export function loadRepo(dir) {
  const files = git(dir, 'ls-files', '-z').split('\0').filter(Boolean).filter((p) => !SKIP.some((re) => re.test(p)));
  const read = (p) => {
    try {
      const st = fs.statSync(path.join(dir, p));
      if (!st.isFile() || st.size > MAX_BYTES) return null;
      const t = fs.readFileSync(path.join(dir, p), 'utf8');
      return t.includes('\u0000') ? null : t;
    } catch { return null; }
  };
  return { dir, name: path.basename(dir), files, read };
}

function scanLines(repo, filter, rules) {
  const hits = [];
  for (const p of repo.files) {
    if (!filter(p)) continue;
    const text = repo.read(p);
    if (!text) continue;
    const lines = text.split('\n');
    for (const rule of rules) {
      lines.forEach((line, i) => {
        if (rule.re.test(line) && (!rule.unless || !rule.unless(lines, i, text))) hits.push({ path: p, line: i + 1, kind: rule.kind });
      });
    }
  }
  return hits;
}

const result = (skill, name, status, extra = {}) => ({
  schema: SCHEMA, skill, name, status, canonicalWrite: false, promoted: false,
  evidence: [], gaps: [], ...extra,
});
const cap = (ev) => ({ evidence: ev.slice(0, MAX_EVIDENCE), evidenceTotal: ev.length });

// ── 20 Runtime behavior ─────────────────────────────────────────────────────
export function skill20(repo) {
  return result(20, 'runtime_behavior', 'gap', { gaps: ['Needs live traces, heap snapshots, GC and queue metrics. A static tree cannot show a leak, so none is reported.'] });
}

// ── 21 Temporal dependencies ────────────────────────────────────────────────
export function manifests(repo) {
  const out = [];
  for (const p of repo.files.filter((f) => /(^|\/)package\.json$/.test(f))) {
    try {
      const j = JSON.parse(repo.read(p) ?? '{}');
      for (const [field, deps] of [['dependencies', j.dependencies], ['devDependencies', j.devDependencies]]) {
        for (const [name, range] of Object.entries(deps ?? {})) out.push({ path: p, name, range: String(range), field });
      }
    } catch { /* invalid manifest is skill 6's job */ }
  }
  return out;
}
const major = (range) => { const m = String(range).match(/(\d+)\./) ?? String(range).match(/^[\^~>=<\s]*(\d+)$/); return m ? Number(m[1]) : null; };

export function skill21(repo) {
  const deps = manifests(repo);
  const shallow = git(repo.dir, 'rev-parse', '--is-shallow-repository') === 'true';
  const lockCommits = shallow ? 0 : Number(git(repo.dir, 'rev-list', '--count', 'HEAD', '--', 'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml') || 0);
  const r = result(21, 'temporal_deps', deps.length ? 'ran' : 'gap', { dependencies: deps.length, lockfileCommits: lockCommits });
  if (!deps.length) r.gaps.push('No package.json found. Other ecosystems are not covered yet.');
  if (shallow) r.gaps.push('Shallow clone: lockfile history over time needs a full clone (git fetch --unshallow).');
  // Within-repo drift: the same package pinned to different majors in different manifests.
  const by = new Map();
  for (const d of deps) { const m = major(d.range); if (m === null) continue; (by.get(d.name) ?? by.set(d.name, []).get(d.name)).push({ ...d, major: m }); }
  const drift = [...by.entries()].filter(([, v]) => new Set(v.map((x) => x.major)).size > 1);
  r.findings = drift.map(([name, v]) => ({ package: name, majors: [...new Set(v.map((x) => x.major))].sort((a, b) => a - b), where: v.map((x) => `${x.path}:${x.range}`) }));
  Object.assign(r, cap(drift.flatMap(([, v]) => v.map((x) => ({ path: x.path, line: null, kind: `${x.name}@${x.range}` })))));
  return r;
}

/** Portfolio drift: the same package at different majors across repos. */
export function portfolioDrift(perRepoDeps, minRepos = 2) {
  const by = new Map();
  for (const [repo, deps] of Object.entries(perRepoDeps)) {
    for (const d of deps) {
      const m = major(d.range);
      if (m === null || d.field !== 'dependencies') continue;
      const rec = by.get(d.name) ?? by.set(d.name, new Map()).get(d.name);
      (rec.get(m) ?? rec.set(m, []).get(m)).push(repo);
    }
  }
  return [...by.entries()]
    .filter(([, majors]) => majors.size > 1 && [...majors.values()].flat().length >= minRepos)
    .map(([name, majors]) => ({ package: name, majors: Object.fromEntries([...majors.entries()].sort((a, b) => a[0] - b[0]).map(([m, r]) => [m, [...new Set(r)].sort()])) }))
    .sort((a, b) => Object.keys(b.majors).length - Object.keys(a.majors).length || a.package.localeCompare(b.package));
}

// ── 22 Knowledge gaps ───────────────────────────────────────────────────────
export function skill22(repo) {
  const r = result(22, 'knowledge_gaps', 'ran');
  const ev = [];
  const readme = repo.files.find((f) => /^readme(\.md)?$/i.test(f));
  if (!readme) ev.push({ path: '(root)', line: null, kind: 'missing_readme' });
  else {
    const t = repo.read(readme) ?? '';
    const i = t.split('\n').findIndex((l) => /_?TODO: one-paragraph description|lorem ipsum|coming soon/i.test(l));
    if (i >= 0) ev.push({ path: readme, line: i + 1, kind: 'placeholder_readme' });
  }
  const markers = scanLines(repo, (p) => CODE_EXT.has(path.extname(p)) && !isTest(p), [
    { re: /\b(HACK|FIXME|XXX|WORKAROUND)\b|\bdo not touch\b|\bdon'?t ask\b/i, kind: 'workaround_marker' },
    // A count typed into code freezes a moving fact (fanz-github-mcp ATOM_COUNT.md): flag it.
    { re: /atoms?\b.*?['"\s:=(|]([1-9],\d{3}|[1-9]\d{3})\b/i, kind: 'frozen_count',
      unless: (lines, i) => /^\s*(\/\/|\*|#|\/\*)/.test(lines[i]) || /\b(limit|max|min|timeout|port|chars|ms|size)\b/i.test(lines[i]) || /[<>]=?\s*[1-9],?\d{3}\b/.test(lines[i]) },
  ]);
  ev.push(...markers);
  const authors = git(repo.dir, 'log', '--format=%ae').split('\n').filter(Boolean);
  const unique = [...new Set(authors.map((a) => a.toLowerCase()).filter((a) => !/noreply|bot|actions@/.test(a)))];
  r.authors = unique.length;
  if (unique.length === 1) r.findings = [{ kind: 'single_human_author', note: 'Every human commit comes from one author: bus factor 1.' }];
  if (git(repo.dir, 'rev-parse', '--is-shallow-repository') === 'true') r.gaps.push('Shallow clone: doc-vs-code staleness needs history.');
  r.gaps.push('Team chat and tribal knowledge are out of scope by contract (never ingested).');
  Object.assign(r, cap(ev));
  return r;
}

// ── 23 Performance cliffs ───────────────────────────────────────────────────
export function skill23() {
  return result(23, 'perf_cliffs', 'gap', { gaps: ['Needs volume-vs-latency series from production. Big-O on a file is not a cliff.'] });
}

// ── 24 Graceful degradation (silent fallbacks) ──────────────────────────────
export function skill24(repo) {
  const ev = scanLines(repo, (p) => CODE_EXT.has(path.extname(p)) && !isTest(p), [
    { re: /catch\s*(\(\s*\w*\s*\))?\s*\{\s*\}/, kind: 'empty_catch' },
    { re: /\.catch\(\s*\(\s*\w*\s*\)\s*=>\s*(\{\s*\}|null|undefined|\[\]|\{\}|0|''|"")\s*\)/, kind: 'swallowed_promise' },
    { re: /catch\s*(\(\s*\w*\s*\))?\s*\{\s*\/\*[^*]*\*\/\s*\}/, kind: 'empty_catch_commented' },
    { re: /except(\s+\w+)?\s*:\s*pass\b/, kind: 'python_bare_pass' },
  ]);
  const r = result(24, 'degradation', 'ran', { findingsByKind: count(ev) });
  r.gaps.push('Success metrics that hide quality loss need production data; this run covers code paths that fail silently.');
  Object.assign(r, cap(ev));
  return r;
}

// ── 25 Team velocity ────────────────────────────────────────────────────────
export function skill25(repo, now = Date.now()) {
  const shallow = git(repo.dir, 'rev-parse', '--is-shallow-repository') === 'true';
  const times = git(repo.dir, 'log', '--format=%ct').split('\n').filter(Boolean).map((s) => Number(s) * 1000).sort((a, b) => a - b);
  if (shallow || times.length < 5) {
    return result(25, 'velocity', 'gap', { commits: times.length, gaps: [shallow ? 'Shallow clone: a commit time series needs full history (git fetch --unshallow).' : 'Fewer than 5 commits: no series.'] });
  }
  const week = 7 * 864e5;
  const weeks = Array.from({ length: 12 }, (_, i) => times.filter((t) => t > now - (i + 1) * 4 * week && t <= now - i * 4 * week).length).reverse();
  let longestGapDays = 0;
  for (let i = 1; i < times.length; i++) longestGapDays = Math.max(longestGapDays, (times[i] - times[i - 1]) / 864e5);
  const lastDays = (now - times[times.length - 1]) / 864e5;
  const recent = weeks.slice(-3).reduce((a, b) => a + b, 0), before = weeks.slice(-6, -3).reduce((a, b) => a + b, 0);
  return result(25, 'velocity', 'ran', {
    commits: times.length,
    commitsPer4Weeks: weeks,
    lastCommitDaysAgo: Math.round(lastDays),
    longestGapDays: Math.round(longestGapDays),
    findings: [
      ...(lastDays > 60 ? [{ kind: 'dormant', note: `No commit for ${Math.round(lastDays)} days` }] : []),
      ...(before >= 6 && recent < before / 2 ? [{ kind: 'slowdown', note: `${recent} commits in the last 12 weeks vs ${before} before` }] : []),
    ],
  });
}

// ── 26 Distributed systems ──────────────────────────────────────────────────
export function skill26(repo) {
  const hosts = new Map();
  for (const p of repo.files) {
    if (!CODE_EXT.has(path.extname(p)) || isTest(p)) continue;
    for (const m of (repo.read(p) ?? '').matchAll(/https:\/\/([a-z0-9.-]+\.(?:railway\.app|vercel\.app|onrender\.com|fly\.dev|workers\.dev|supabase\.co|up\.railway\.app))/gi)) {
      hosts.set(m[1].toLowerCase(), (hosts.get(m[1].toLowerCase()) ?? new Set()).add(p));
    }
  }
  return result(26, 'distributed', 'gap', {
    serviceHosts: [...hosts.entries()].map(([host, files]) => ({ host, files: [...files].slice(0, 5) })),
    gaps: ['Needs traces across services. A fetch() in source is not a partition; outbound service hosts are listed as inventory only.'],
  });
}

// ── 27 Security logic ───────────────────────────────────────────────────────
export function skill27(repo) {
  const ev = scanLines(repo, (p) => CODE_EXT.has(path.extname(p)) && !isTest(p), [
    // Authorization decided in the browser: trivially bypassed unless the server checks again.
    { re: /\b(role|isAdmin|is_admin|permissions?)\b\s*(===|==|!==)\s*['"](admin|owner|superuser)['"]|\bisAdmin\s*\)/, kind: 'client_side_authz', unless: (_l, _i, _t) => false },
    // Calling an AI provider straight from browser code exposes the key or the open proxy.
    { re: /fetch\(\s*['"`]https:\/\/(api\.anthropic\.com|api\.openai\.com|generativelanguage\.googleapis\.com|api\.x\.ai)/, kind: 'provider_call_from_client' },
    { re: /dangerouslySetInnerHTML/, kind: 'raw_html_injection' },
    { re: /Access-Control-Allow-Origin['"]?\s*[,:]\s*['"]\*['"]/, kind: 'wildcard_cors' },
  ]).filter((h) => (h.kind === 'client_side_authz' || h.kind === 'provider_call_from_client' || h.kind === 'raw_html_injection') ? isClient(h.path) : true);
  const r = result(27, 'security_logic', 'ran', { findingsByKind: count(ev) });
  r.gaps.push('Full auth-flow tracing across repos needs route maps per service; wildcard CORS is only a risk where routes also accept credentials.');
  r.gaps.push('Committed secrets are skill 5 (secrets quarantine); values are never copied here.');
  Object.assign(r, cap(ev));
  return r;
}

// ── 28 Data corruption ──────────────────────────────────────────────────────
export function skill28() {
  return result(28, 'data_flow', 'gap', { gaps: ['Needs transform paths plus stored samples. A db.save is not proof of integrity, and no samples were provided.'] });
}

// ── 29 External resilience ──────────────────────────────────────────────────
export function skill29(repo) {
  const calls = [];
  for (const p of repo.files) {
    if (!CODE_EXT.has(path.extname(p)) || isTest(p)) continue;
    const text = repo.read(p);
    if (!text) continue;
    const lines = text.split('\n');
    const fileHasTimeout = /AbortSignal\.timeout|AbortController|axios\.create\([^)]*timeout|signal\s*:/.test(text);
    lines.forEach((l, i) => {
      if (/\bfetch\(\s*[`'"]https?:\/\//.test(l) || /\bfetch\(\s*`\$\{/.test(l) || /\baxios\.(get|post|put|delete)\(/.test(l) || /\brequests\.(get|post)\(/.test(l)) {
        const window = lines.slice(i, i + 6).join(' ');
        if (/\{\s*timeout\s*:\s*\d+/.test(window) && /\bfetch\(/.test(window)) calls.push({ path: p, line: i + 1, kind: 'fetch_timeout_option_ignored' });
        else if (/requests\.(get|post)\(/.test(l) && !/timeout\s*=/.test(l)) calls.push({ path: p, line: i + 1, kind: 'python_request_no_timeout' });
        else if (/requests\.(get|post)\(/.test(l)) { /* has timeout= */ }
        else if (!/signal\s*:|timeout/.test(window) && !fileHasTimeout) calls.push({ path: p, line: i + 1, kind: 'outbound_call_no_timeout' });
      }
    });
  }
  const r = result(29, 'external_deps', 'ran', { findingsByKind: count(calls) });
  r.gaps.push('Outage history and retry/circuit-breaker behaviour under failure need runtime data.');
  Object.assign(r, cap(calls));
  return r;
}

// ── 30 Blind-spot cortex ────────────────────────────────────────────────────
export function skill30(outputs) {
  const ran = outputs.filter((o) => o.status === 'ran');
  return result(30, 'blind_spot_cortex', ran.length ? 'ran' : 'gap', {
    skills: outputs.map((o) => ({ skill: o.skill, name: o.name, status: o.status, evidence: o.evidenceTotal ?? o.evidence.length, findings: (o.findings ?? []).length })),
    covered: ran.map((o) => o.skill),
    gapSkills: outputs.filter((o) => o.status === 'gap').map((o) => ({ skill: o.skill, needs: o.gaps[0] })),
    note: 'Synthesis of what ran. Missing runtime data stays GAP. Nothing here is a verified fact or promoted to the Brain.',
  });
}

const count = (ev) => ev.reduce((a, e) => ((a[e.kind] = (a[e.kind] ?? 0) + 1), a), {});

export function scanRepo(dir, now = Date.now()) {
  const repo = loadRepo(dir);
  const outs = [skill20(repo), skill21(repo), skill22(repo), skill23(repo), skill24(repo), skill25(repo, now), skill26(repo), skill27(repo), skill28(repo), skill29(repo)];
  outs.push(skill30(outs));
  for (const o of outs) o.repo = repo.name;
  return { repo: repo.name, outputs: outs, deps: manifests(repo) };
}

const FILES = { 20: '20_runtime_behavior.json', 21: '21_temporal_deps.json', 22: '22_knowledge_gaps.json', 23: '23_perf_cliffs.json', 24: '24_degradation.json', 25: '25_velocity.json', 26: '26_distributed.json', 27: '27_security_logic.json', 28: '28_data_flow.json', 29: '29_external_deps.json', 30: '30_blind_spot_cortex.json' };

function main() {
  const argv = process.argv.slice(2);
  const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  const out = path.resolve(opt('--out') ?? 'dna-blindspots');
  const root = opt('--portfolio');
  const targets = root
    ? fs.readdirSync(root).filter((n) => fs.existsSync(path.join(root, n, '.git'))).sort().map((n) => path.join(root, n))
    : [path.resolve(argv.find((a) => !a.startsWith('--') && a !== out) ?? '.')];
  const perRepoDeps = {};
  const summary = [];
  for (const dir of targets) {
    const { repo, outputs, deps } = scanRepo(dir);
    perRepoDeps[repo] = deps;
    const d = path.join(out, repo);
    fs.mkdirSync(d, { recursive: true });
    for (const o of outputs) fs.writeFileSync(path.join(d, FILES[o.skill]), JSON.stringify(o, null, 2));
    summary.push(outputs[outputs.length - 1]);
    console.log(`  ${repo}: ${outputs.filter((o) => o.status === 'ran').length} ran, ${outputs.filter((o) => o.status === 'gap').length} gap`);
  }
  if (root) fs.writeFileSync(path.join(out, 'portfolio_21_version_drift.json'), JSON.stringify({ schema: SCHEMA, skill: 21, scope: 'portfolio', canonicalWrite: false, drift: portfolioDrift(perRepoDeps) }, null, 2));
  console.log(`blind spots → ${out} (${targets.length} repo${targets.length === 1 ? '' : 's'})`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
