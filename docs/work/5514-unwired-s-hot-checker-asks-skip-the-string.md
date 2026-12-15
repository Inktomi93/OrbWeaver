---
kind: tooling
status: open
updated: 2026-12-15
priority: P2
challenge: B
scores: 2,1,1,1,1
area: tooling
blocked: on 5505
plan: unwired-tool
---

# Unwired's hot checker asks skip the string request key

## What

Evidence in `reports/scout/2026-12-14-engine-cost.md` (deja:97933d8c-900f-4f62-977c-25fff656bf66). `requestKey` in `tooling/src/unwired/engine/native.ts` builds a JSON string key for every ask, hit or miss, about 37M times in a real-tree walk, and an array request's key can exceed 100 KB. Give the asks the flow walk makes on every step (`getAwaitedType`, `getAliasSymbol`, `getSymbol`, `getTypeArguments`, `getCallSignatures`, from the step code in `tooling/src/unwired/engine/flows.ts`) identity-keyed tables like the existing `#symbolTypes`, cleared through `releaseAnswers`; key array requests by the list's identity instead of each element's text; and release or bound `#answers` inside a pass, since it grows to millions of entries and adds gigabytes of heap in `flows.files`. The answer memo itself already exists, so 5508's part is the read-ahead.

## Why

The run spends most of its time in Node, and each ask pays a string build and a long-string map lookup even when the answer is cached.

## Done when

A counter shows string keys built per real-tree walk before and after, the walk's Node time and peak heap drop with the numbers recorded, and the unwired suites pass unchanged.

## Evidence

A CPU profile of the scan stage of a `--from` run on ce4b2bfc96 (`reports/ds-5454-cpu/` in main's checkout) puts `requestKey` at about 2% of self time (17 s of 882 s) and the garbage collector at 21%. The key build is a modest share there; the memo's churn, and the decoded answers it holds, are the larger share to measure before and after.
