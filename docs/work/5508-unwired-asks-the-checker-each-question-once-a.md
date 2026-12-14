---
kind: tooling
status: open
updated: 2026-12-14
priority: P2
challenge: B
scores: 2,1,1,1,1
area: tooling
blocked: on 5505
plan: unwired-tool
---

# Unwired asks the checker each question once: a memo keyed on handle ids and a read-ahead in large batches

## What

Owner asked to learn from tools built on the TypeScript 7.1 API (deja:97933d8c-900f-4f62-977c-25fff656bf66); evidence in `reports/scout/2026-12-14-peer-jsii-tsrs.md`. Borrow from jsii's 7.1 port: clone with `git clone --depth 1 --branch preview/v7.1 https://github.com/aws/jsii-compiler` into a scratch folder and read only, never run it. Read `withMemoizedTypeAtLocation`, `memoize` and its `readAhead` in `src/compiler-host.ts`, and the `_prefetchMembersOfTypes`, `_prefetchSignatures` and `_visitRegisteredTypes` methods in `src/assembler.ts`. Their shape: wrap the checker so a question keyed on its handle ids is asked once; before a walk, dedupe the questions it will ask, drop the answered ones, send the rest in chunks of 5000 through `api.batch`, and chain dependent reads (a signature, its return type, its parameters' types) with `.gen` and `yield*` so they cost one round trip. In ours, find where each pass asks the checker in `tooling/src/unwired/engine/native.ts` and `tooling/src/unwired/engine/session.ts`, count how often the same question repeats with a counter on a real slice run, then apply the memo and read-ahead to the passes with the most repeats.

## Why

Two thirds of a real-tree run is Node time and the checker answers one request at a time, so every repeated or unbatched question is time the run cannot get back.

## Done when

A test asks the same question twice through the engine and the checker receives it once; a pass with read-ahead sends at least ten times fewer rounds on a planted tree than without; the real-tree walk's rounds and wall time are reported before and after.

## Evidence

Filled at landing: what ran and where its output is.
