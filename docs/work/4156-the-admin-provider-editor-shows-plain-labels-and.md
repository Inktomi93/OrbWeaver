---
kind: work
status: open
updated: 2026-11-28
priority: P3
challenge: C
area: connection
plan: unwired-code
---

# The admin provider editor shows plain labels and edits endpoint features

## What

The admin Providers add and edit dialog shows raw schema words in its wire, auth, API and task selects, and offers no editor for the row's EndpointFeatures, which edits preserve.

## Why

Admins read internal identifiers instead of names, and a row's feature overrides can only be set by hand elsewhere.

## Done when

Each select shows its plain label from the contracts' label home, and the dialog edits features through the endpointFeaturesSchema fields, with a CT.

## Evidence

Filled at landing: what ran and where its output is.
