---
kind: bug
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: server
lane: build-strikes
plan: buddy
---

# A build's failed-check strike counts the model's own probe refusals

## What

Three consecutive failing checks end a build (`packages/server/src/domain/buddy/verbs/loop.ts:1085`, `BUDDY_FAILED_CHECKS_MAX = 3`), and a `run` that prints registration refusals is counted as a failing check even when the shell command exits 0 and the plugin's own `check` passes. In the live local run a model probing its own API with an intentionally invalid file accumulated three such strikes and the build ended `failed-checks` with no reply, while `check` on the real entry had already passed.

## Why

A model that explores the API by writing a deliberately broken probe kills its own build, and the person is told the checks failed when the artifact was clean. It also teaches the model to stop probing, which is the opposite of what a build needs.

## Done when

A `run` whose command exits 0 is not a failing check even when its output reports refusals, or the strike counts only checks the build ran against its own files; a case drives a passing check followed by probe refusals and asserts the build continues.

## Evidence

Filled at landing: what ran and where its output is.
