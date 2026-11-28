---
kind: work
status: open
updated: 2026-11-28
priority: P3
challenge: C
area: connection
plan: unwired-code
---

# The admin provider editor edits a row's endpoint features

## What

The admin Providers dialog has no editor for a row's EndpointFeatures; edits preserve the stored value and a new row has none.

## Why

An admin cannot set a deployment-wide row's feature overrides from the product.

## Done when

The dialog edits features through the endpointFeaturesSchema fields with plain labels, an edit round-trips them through the admin verbs, and a CT covers it.

## Evidence

Filled at landing: what ran and where its output is.
