---
kind: work
status: open
updated: 2026-12-13
priority: P3
challenge: B
scores: 1,1,1,2,2
area: client
plan: connection-setup-polish
---

# The refused-key copy names the provider once and allows for a typo

## What

The notice says LiteRouter refused this key. Get a new key; the submit failure repeats it as the provider refused this key.

## Why

A typo is the likelier cause, and two wordings for one fact read as two problems.

## Done when

One statement names the provider, offers check the key or get a new one, and the submit failure points to it.

## Evidence

Filled at landing: what ran and where its output is.
