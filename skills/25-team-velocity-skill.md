# Skill 25: Team Velocity Analyzer

**Status**: RUNS in `blindspots/scan.mjs` (2026-11-30). Commits per 4 weeks over 12 periods, last-commit age, longest gap, dormant and slowdown flags. GAP on shallow clones or fewer than 5 commits. Not promoted to Brain.  
**Source**: Blind Spot 6 — `DNA_BLIND_SPOTS_ANALYSIS.md`  
**Output**: `25_velocity.json`  
**Needs**: commit time series. A commit count is not velocity.

Flags month-over-month slowdowns, hotfix bursts, silent repos, key-person concentration.

Solo-builder note: one author is not a “team risk” by default. Report concentration, do not invent a bench.

## Contract

- Evidence: git log, not stories.
- Family / personal content off core Brain.
- Fail closed. No auto-promote.
- Activate / Engage language only.
