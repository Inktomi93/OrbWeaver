---
kind: tooling
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,2,0,3,1
area: tooling
lane: tooling-p3
plan: buddy
---

# A snap eval can wait on a long server call

## What

A snap session `--eval` that awaits a long server call, such as an image generation of 15 to 60 seconds, is killed by the load-scaled eval budget and the page context is destroyed.

## Why

Live proofs of long verbs cannot run through snap and fall back to hand-written loopback scripts that skip the page.

## Done when

An eval can declare a longer budget, or snap offers a non-page call path, and a 60 second call completes under load.

## Evidence

Filled at landing: what ran and where its output is.
