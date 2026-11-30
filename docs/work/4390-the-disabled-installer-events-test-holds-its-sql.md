---
kind: bug
status: open
updated: 2026-11-30
priority: P3
challenge: D
area: tests
plan: buddy
---

# The disabled-installer events test holds its SQL with the issuer column

## What

`disabled-installer-events` times out because its SQL hold no longer matches once `users.external_issuer` exists.

## Why

A test that times out on a schema change hides the behaviour it was written to prove.

## Done when

The test's hold matches the current users schema and the suite passes.

## Evidence

Filled at landing: what ran and where its output is.
