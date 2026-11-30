---
kind: tooling
status: open
updated: 2026-11-30
priority: P3
challenge: C
area: tooling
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
