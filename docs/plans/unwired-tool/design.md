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

Order chosen so no file is reworked twice; each step's changes land before the next step measures. 1. Instruments (5505, and the timing half of 5512): progress stalls, a dump that survives a crash, ledger-free slice runs, a growth test per scan, and the server timing split on the heartbeat. Every later step is measured with these on a slice run. 2. The request layer in `tooling/src/unwired/engine/native.ts`, as one bundle so `#send`, `requestKey` and `#answers` change once: questions with a plural form move onto plural calls (5512), hot asks take identity keys and answers are bounded inside a pass (5514), read-ahead sits on that memo (5508), a batch that throws is halved (the batch half of 5511), and node creation follows the kinds a pass reads (5509). 3. Profile again, then the pass-level work, each on the new request layer: the `flows.link` tail (5513), the name prefilter (5510), the two-view held (the held half of 5511), and the dom reach (5503). 4. Measure the whole tree and write 5454's done line to the measured result. 5. New scans that use the request layer: the ports census port (5485), then 5463, 5492 and 5438. Independent at any time, in other files: the fact homes (5487, 5488, 5489, 5490, 5501, then 5502). Evidence for every lever: `reports/scout/2026-12-14-engine-cost.md` and the `reports/scout/2026-12-14-peer-*.md` reports; each item names the peer repository and its clone command. Rules for every leg: no baselines, no ignore entries, no alias for an old name, no hand list of a fact shared facts holds; fix the mechanism, never the symptom; a per-item walk over a shared graph is a defect; record numbers before and after every speed change.

## Rejected

One line per option and the reason it lost.

## Coupled sites

Every file a lane must touch, one line each.

## Test plan

Each scan has a growth test: a generated planted tree at size N and 2N, where total work (compiler requests plus walk steps) at most about doubles. A pinned real slice runs every scan in minutes. A whole-tree run is the final check, and only it writes the ledger.
