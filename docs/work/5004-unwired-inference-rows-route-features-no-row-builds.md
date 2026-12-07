---
kind: work
status: doing
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,2,1,1,1
area: inference
lane: wt/agent-a8f83e39c6b0c5928
plan: model-facts
---

# Unwired inference rows: route features no row builds, unhandled connection codes and parameters

## What

Judge and close the unreviewed inference rows the unwired scans report. The unions scan lists `DEFAULTED_ROUTE_FEATURES` members that no product literal builds, so every route takes the default. The codes scan lists `CONNECTION_OP_CODES` members no client path handles (buddy disabled, not hatched, off, declared route incoherent). The params scan lists inference parameters that are always the same literal or never supplied. For each row: wire the missing writer or handler, red-first; delete it with recorded no-use evidence; or record the verdict with `pnpm unwired judge`. Then run the whole-tree `pnpm unwired graph` and judge the inference member rows it reports. A narrowed graph walk cannot see consumers outside its scope, so its counts are not usable.

## Why

The package was rewritten, so an unread or unwritten member most likely marks a reader or writer that was never built; the owner rules that missing wiring gets built, not deleted. Scan output is in the scratchpad `unw/` folder and the runs are kept under the unwired state directory.

## Done when

`pnpm unwired review --verdict=unreviewed` lists no inference row for codes, params and unions; the whole-tree graph's inference member rows are judged; each wired gap has a case proved red.

## Evidence

Filled at landing: what ran and where its output is.
