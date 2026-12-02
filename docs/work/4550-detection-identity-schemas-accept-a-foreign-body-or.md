---
kind: work
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: tests
lane: mutation-sweeps
plan: buddy
---

# Detection identity schemas accept a foreign body or a list of the wrong length

## What

Add cases to the inference detection suites where each identity probe's route answers a foreign 2xx JSON body, and where each vLLM, llama-swap and LM Studio model list carries zero or two rows. Survivor sites: packages/inference/src/catalog/detect.ts:30:43, 32:52, 32:95, 37:9, 39:53, 45:44, 47:9, 47:31.

## Why

Eight survivors: every fixture serves exactly one well-formed body at exactly the right path (or a 404), so dropping a schema's discriminating field, or turning min(1) into max(1), changes no test's answer.

## Done when

pnpm test:mutation packages/inference/src/catalog/detect.ts --tests tests/inference/catalog/detect.int.test.ts tests/inference/catalog/detect-proxy.int.test.ts kills the eight listed mutants; a foreign 2xx body at each probe and a zero-row/two-row list still store server: null.

## Evidence

Filled at landing: what ran and where its output is.
