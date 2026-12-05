---
kind: bug
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# A replaced endpoint key keeps its old secret's model list

## What

Replacing an `auth: endpoint` or hosted key never invalidates the endpoint catalog mirrors stored under that credential id, so the picker keeps listing what the old secret could reach until the mirror ages out. Release the credential's mirrors on replace and remove, the way the agent-sdk catalog now does, and tie a warm's write to the secret it listed with. Source: the 4777 lane report.

## Why

A replaced key can list models the new secret cannot reach.

## Done when

A case replaces an endpoint key and the next listing reflects the new secret, red without the release.

## Evidence

Filled at landing: what ran and where its output is.
