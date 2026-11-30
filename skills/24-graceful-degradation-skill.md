# Skill 24: Graceful Degradation Analyzer

**Status**: RUNS in `blindspots/scan.mjs` (2026-11-30). Empty catches, swallowed promise errors, documented best-effort fallbacks, Python bare except-pass. Success metrics hiding quality loss stay GAP. Not promoted to Brain.  
**Source**: Blind Spot 5 — `DNA_BLIND_SPOTS_ANALYSIS.md`  
**Output**: `24_degradation.json`  
**Needs**: catch-all fallbacks + success metrics that hide quality loss.

Flags silent stale cache, skipped validation under load, timeout-as-success, client retry masking server failure.

## Contract

- A green success rate is not evidence of healthy behavior.
- GAP over guess.
- Fail closed. No auto-promote.
- Activate / Engage language only.
