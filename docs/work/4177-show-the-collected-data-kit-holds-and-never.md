---
kind: work
status: doing
updated: 2026-11-28
priority: P3
challenge: C
area: kit
lane: wt/agent-ad75902bc6a995206
plan: unwired-code
---

# Show the collected data kit holds and never displays that the unwired judge pass found

## What

- `updateCheckSchema.remote` (packages/kit/src/version-identity/index.ts): the unknown variant carries the upstream head when only the local commit is unknown (version-identity/index.ts:275), and the About verdict's unknown branch (client about-section.tsx:157-160) prints only reason; show what upstream holds there, as the behind and up-to-date variants do at about-section.tsx:142,152

## Why

The app collects this data and never shows it. Data the app collects and never shows is a product item, not a delete (owner ruling).

## Done when

Each listed member is shown on the surface named beside it, with a test that reads it there; a scoped unwired graph run reports none of the listed keys.

## Evidence

Filled at landing: what ran and where its output is.
