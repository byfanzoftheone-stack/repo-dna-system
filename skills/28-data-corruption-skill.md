# Skill 28: Data Corruption Analyzer

**Status**: GAP in `blindspots/scan.mjs` (2026-11-30). Always GAP until transform paths and stored samples exist. Not promoted to Brain.  
**Source**: Blind Spot 9 — `DNA_BLIND_SPOTS_ANALYSIS.md`  
**Output**: `28_data_flow.json`  
**Needs**: transform paths + stored samples. A `db.save` is not proof of integrity.

Flags lossy transforms, timezone bugs, encoding, null-as-zero, cascade-delete, cross-repo drift.

## Contract

- Evidence paths required.
- GAP if no stored samples.
- Fail closed. No auto-promote.
- Activate / Engage language only.
