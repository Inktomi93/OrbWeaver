---
kind: bug
status: open
updated: 2026-12-14
priority: P1
challenge: B
scores: 1,2,1,1,1
area: tooling
blocked: on 5514
plan: unwired-tool
---

# The flows.link tail is named by a CPU profile and stops walking long single chains

## What

Evidence in `reports/scout/2026-12-14-engine-cost.md` (deja:97933d8c-900f-4f62-977c-25fff656bf66). In the real-tree run, `flows.files` took 680 s of the 1203 s walk, and 98% of its rounds came in its last ~150 s while `link open` fell to a few hundred pairs, `member matches` climbed, compiler wait sat at 1-2% and gc at 33-40%. Run `pnpm unwired all --profile=cpu,wall --trace=flow-walk` on the real tree, read the CPU profile for that window, and name the function. Suspects from code: `#memberMatchOf`, `#deepMembersOf` and `#operandWalkOf` in `tooling/src/unwired/engine/flows.ts`. Fix the mechanism (share or batch the chain walk, or a memo on the shared flights) with verdicts byte-identical.

## Why

One tail is a large share of every whole-tree run.

## Done when

The profile names the hot function in this item's evidence, the real-tree `flows.files` wall drops with the before and after numbers recorded, the graph output is byte-identical or every difference explained, and a cost case shaped like the tail is red before the fix.

## Evidence

Filled at landing: what ran and where its output is.
