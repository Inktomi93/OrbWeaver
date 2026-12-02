---
kind: tooling
status: doing
updated: 2026-12-02
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tooling
lane: mutation-sweeps
plan: buddy
---

# ARID misses error prose in a super() call inside an Error subclass

## What

Teach the ARID ignorer that a string argument to super(...) in a class extending Error is error prose, and add the case to tests/tooling/mutation-arid/lib/predicate.test.ts under "arid ignorer — error prose".

## Why

packages/inference/src/catalog/detect.ts:124:11 (ProxyModelNotLoaded's message) survives although no test may pin copy. R7 matches only new XxxError(...)/XxxRefusal(...) (tooling/src/mutation-arid/lib/predicate.ts:186-202); this class is ProxyModelNotLoaded and the string goes through super.

## Done when

A detect run no longer scores 124:11, and the ARID self-test covers the super form.

## Evidence

Filled at landing: what ran and where its output is.
