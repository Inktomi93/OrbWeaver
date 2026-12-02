---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tests
lane: mutation-followup-2
plan: buddy
---

# loop.ts open-state and build-message rendering survives mutation

## What

Assert the data each report line renders (session name, why, stop reason, caps) or record an equivalence for copy; prefer asserting the data/decision over the sentence. Survivor sites: packages/server/src/domain/buddy/verbs/loop.ts:136:65, 136:70, 139:42, 139:68, 140:10, 140:33, 140:118, 148:12 (three mutants), 148:34, 148:59, 150:18, 150:80, 163:5, 165:25, 165:55, 170:9, 171:29, 171:53, 172:10, 748:34, 821:17, 822:10 (three mutants), 822:33, 1143:24, 1160:19.

## Why

Twenty-nine survivors in the open-state report and the build's message; the displayed session, limit, check output, reply and stop reason can all change without a red, so the model's view of its own state is unpinned.

## Done when

Each listed line is killed by a case that asserts the data/decision, or has a stated equivalence recorded in the item.

## Evidence

Filled at landing: what ran and where its output is.
