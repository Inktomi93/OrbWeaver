---
kind: plan
status: active
updated: 2026-12-14
rank: 12
---

# The unwired tool builds fast, finishes on the real tree, and reads its facts from one home

## Goal

Owner: unwired is the lifeblood of codemods, and "these hour long things are killing me" (deja:97933d8c-900f-4f62-977c-25fff656bf66). One `pnpm unwired all` run builds once, runs every scan, finishes on the real tree, and answers exactly; a failure shows within minutes, not after an hour. The cleanup work the tool finds lives in the `unwired-code` plan, not here.

## Shape

Work in this order. 1. The fast loop (5505): progress stalls named, the build dump survives a crash, one scan reruns on a ledger-free slice, a growth test per scan. 2. Measure before changing: server timing per phase (5512), and a CPU profile of the `flows.link` tail (5513), the largest single cost of a real-tree run. 3. Cut our own Node time: identity keys and bounded answers (5514), node creation by kind (5509). 4. Ask fewer questions: read-ahead in large batches (5508), the name prefilter (5510), failure halving and two-view held (5511). 5. Finish the real tree: the dom reach (5503) and the bulk build (5454), whose done line becomes the measured target from step 2. 6. One home for the facts the tool reads: worlds (5487), program openers (5488), layout (5489), lint populations (5490), the plugin surface (5501, then 5502). 7. Scan correctness and remaining ports (5485, 5463, 5492, 5438). Evidence for every lever is in `reports/scout/2026-12-14-engine-cost.md` and the `reports/scout/2026-12-14-peer-*.md` reports; each item names the peer repository and the clone command to read it. Rules for every leg: no baselines, no ignore entries, no alias for an old name, no hand list of a fact shared facts holds; fix the mechanism, never the symptom; a per-item walk over a shared graph is a defect, so share the walk across items and batch each level; record numbers before and after every speed change.

## Rejected

One line per option and the reason it lost.

## Coupled sites

Every file a lane must touch, one line each.

## Test plan

Each scan has a growth test: a generated planted tree at size N and 2N, where total work (compiler requests plus walk steps) at most about doubles. A pinned real slice runs every scan in minutes. A whole-tree run is the final check, and only it writes the ledger.
