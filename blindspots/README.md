# DNA blind spots (skills 20–30), running

`scan.mjs` turns the blind-spot skill docs into analyzers that follow their own contract: GAP over guess, evidence paths required, fail closed, no auto-promote.

| Skill | Status | What it measures |
|---|---|---|
| 20 Runtime behavior | GAP | Needs live traces, heap snapshots, GC and queue metrics |
| 21 Temporal deps | Runs | Major-version drift inside a repo and across a portfolio; lockfile history on full clones |
| 22 Knowledge gaps | Runs | Missing or placeholder README, HACK/FIXME/WORKAROUND markers, single human author |
| 23 Performance cliffs | GAP | Needs volume-vs-latency series |
| 24 Graceful degradation | Runs | Empty catches, swallowed promises, documented fallbacks, bare `except: pass` |
| 25 Team velocity | Runs | Commit series over 12 four-week periods, dormancy, slowdown (full clones only) |
| 26 Distributed systems | GAP | Needs cross-service traces; lists service hosts as inventory |
| 27 Security logic | Runs | Browser-side role checks, AI provider calls from browser code, raw HTML injection, wildcard CORS |
| 28 Data corruption | GAP | Needs transform paths and stored samples |
| 29 External resilience | Runs | Outbound calls without timeouts, `fetch(url, { timeout })` (ignored by fetch), Python requests without `timeout=` |
| 30 Cortex | Runs | What ran, what each GAP needs |

```bash
node blindspots/scan.mjs path/to/repo --out dna-blindspots          # 20_runtime_behavior.json … 30_blind_spot_cortex.json
node blindspots/scan.mjs --portfolio ~ --out dna-blindspots         # every checkout + portfolio_21_version_drift.json
node --test blindspots/scan.test.mjs
```

Everything reported is a candidate from code and git, not a verified failure. Secrets are never copied (that is skill 5). Personal and client repos should be excluded by the caller; the Spatial Explorer in Third-Eye-forge does this from its `neverIndex` list.
