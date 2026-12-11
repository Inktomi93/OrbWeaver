---
kind: bug
status: open
updated: 2026-12-11
priority: P3
challenge: B
scores: 1,2,1,1,1
area: inference
plan: inference-flow
---

# Find what the sign-up seed embeds live on local-light despite the packaged vectors

## What

From the 0292 lane (deja:bf25abe9-2547-406e-bdac-86038ecedfb0; `reports/lanes/2026-12-11-qprio.md` on the lane branch). With the query worker off, queries sent just after sign-up waited 3.4 to 9.4 s behind live encoder calls on the shared worker, though the sign-up seed is meant to use packaged vectors. Lead: during a seed the shared worker spent 3.4 to 3.9 s of CPU with the query worker off but 0.47 to 0.51 s with it on; check first what runs on the shared worker only when queries share it.

## Why

A new account's first searches should not wait on live seed embeds, and any embed the packaged vectors should cover costs CPU on small hosts.

## Done when

- [ ] Each live encoder call the sign-up seed makes is named, and each is served from the packaged vectors with a red-first test or justified in this item.

## Evidence

Filled at landing: what ran and where its output is.
