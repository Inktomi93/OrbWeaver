---
kind: bug
status: open
updated: 2026-12-01
priority: P3
challenge: C
scores: 1,0,0,0,2
area: docs
---

# The background-removal model in the docker config is removed or built

## What

The model-weights comment in `docker/orbweaver.env` and the "Where your data lives" section of `docker/README.md` describe a background-removal model that downloads at first use. No such task, slot or code path exists (`packages/contracts/src/inference/tasks.ts`). Delete both passages.

## Why

An operator plans disk and egress for a feature the app does not have.

## Done when

Neither file mentions a background-removal model, and a search of the docker files for it finds nothing.

## Evidence

Filled at landing: what ran and where its output is.
