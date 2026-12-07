---
kind: bug
status: open
updated: 2026-12-07
priority: P2
challenge: B
scores: 1,1,2,2,1
area: inference
plan: model-facts
---

# Local-light model id, image input and cache path guards are tested

## What

Add cases for the three local-light security guards the audit found untested: `isHubModelId` refusing a path or URL model id before the worker starts, `requireImageBytes` refusing a string image so the worker cannot fetch past the egress firewall, and `cacheDirError` keeping the host path out of the user-visible message.

## Why

Each guard carries a security comment and none has a test, so a regression would let a model id reach the filesystem, an image fetch bypass the firewall, or a host path leak to the client. Found by the production-side audit, report three in `reports/test-audit/2026-12-07/`.

## Done when

Each guard has a case through `clients.embed`, `clients.imageEmbed` or the kernel harness that goes red when the guard is removed, with the refusal kind and message stated.

## Evidence

Filled at landing: what ran and where its output is.
