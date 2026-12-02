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

# Detection's one GET is untested for redirect, headers, a non-2xx body and trim

## What

In the detect suites, assert the fetch init (redirect "manual", auth headers, abort signal), serve a 404/3xx carrying a valid identity body, and serve Ollama's root line with surrounding whitespace. Survivor sites: packages/inference/src/catalog/detect.ts:64:72, 69:7 (two mutants), 69:35, 75:12.

## Why

Five survivors: the fixtures answer 404 with an empty body and exact text, so the body guard and .trim() are invisible. redirect: "manual" is the host pin — a redirect must not decide the shared detect cache.

## Done when

The five listed mutants are killed; a redirect or 4xx carrying a valid identity body still stores server: null, and a root line with a trailing newline still names Ollama.

## Evidence

Filled at landing: what ran and where its output is.
