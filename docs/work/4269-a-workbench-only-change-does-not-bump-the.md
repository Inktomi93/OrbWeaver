---
kind: tooling
status: doing
updated: 2026-12-02
priority: P3
challenge: C
scores: 1,0,0,1,1
area: tooling
lane: tooling-p3
plan: buddy
---

# A workbench-only change does not bump the plugin authoring release

## What

Add the workbench package folder (built by 4247) to the plugin-authoring component's exclude paths in the release-please config.

## Why

A workbench change bumps the plugin-authoring version and cuts a release with no author-facing change.

## Done when

The release-please config excludes the workbench package from that component, and a dry run over a workbench-only commit proposes no plugin-authoring bump.

## Evidence

Filled at landing: what ran and where its output is.
