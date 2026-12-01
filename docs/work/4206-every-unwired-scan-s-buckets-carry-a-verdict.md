---
kind: work
status: open
updated: 2026-12-01
priority: P2
challenge: B
scores: 2,2,0,1,2
area: tooling
plan: unwired-code
---

# Every unwired scan's buckets carry a verdict, not only the member rows

## What

The judge pass covered only the graph's member buckets. The graph also reports type-only, doc-link-cross-scope, ambient-unused, test-direct-only, operator-only, union-slice-of-a-home, message-receiver-unpaired, variant-value-unused, consumer-only, dead and doc-link-stale rows, and the separate codes, columns, procedures, unions, shapes, params and ports scans have not run since the tool fixes landed.

## Why

Unwired is finished only when every row any scan reports carries a verdict, and a stale report hides what the fixed tool now finds or no longer finds.

## Done when

After the open unwired merges land, every scan runs fresh on main; each non-member row is sorted as delete, wire, show, keep with a cited ruling, or tool false positive, with draft items grouped per package and kind and true product calls listed for the owner; a final run of every scan shows no unjudged row.

## Evidence

Filled at landing: what ran and where its output is.
