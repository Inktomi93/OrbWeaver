---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: D
scores: 1,0,0,1,0
area: client
plan: model-facts
---

# Stats charts name their columns and the cost chart names Familiar spend

## What

P3s from the price-and-usage lane's visual review, boarded under the owner's ruling (deja:46c4a72e-b143-4127-90fd-269d7193fc55). (1) The `@orb/ui` Histogram hard-codes its screen-reader table columns as Bucket and Count, whatever the chart shows. (2) The Time tab's Daily cost chart includes Familiar spend without saying so, so a day with cost and no replies looks wrong. (3) The analytics page skips from h1 to h3, and Lighthouse reports `label-content-name-mismatch` and `crawlable-anchors` there.

## Why

The lane's done lines are met; these are reader-clarity leftovers.

## Done when

Histogram table columns take names from the caller; the cost chart's copy names Familiar spend; the analytics page's headings step without gaps and the two Lighthouse audits pass.

## Evidence

Filled at landing: what ran and where its output is.
