---
kind: work
status: open
updated: 2026-12-01
priority: P3
challenge: C
scores: 1,1,1,1,0
area: share
plan: unwired-code
---

# The ACME order request's profile reaches the CA

## What

Show that `ProfiledOrderRequest.profile` reaches the certificate authority: it is passed to acme-client's `createOrder`, which posts the payload whole, a read the types cannot show.

## Why

The member is either really sent to the CA or dead, and the graph cannot tell which.

## Done when

A test through the ACME door shows the profile in the order request the CA receives, or the member is removed with recorded no-use evidence.

## Evidence

Filled at landing: what ran and where its output is.
