---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,0,0,1,1
area: tests
plan: test-foundation
---

# The agent-sdk catalog tenancy cases miss three replace and remove interleavings

## What

The 4777 security review proved three interleavings only with a throwaway probe: a replace after the warm's re-read, a replace during the listing, and a remove before the re-read. Add each to the shared catalog-tenancy fixtures and show each red without the secret check. Source: `reports/code-reviewer/2026-12-04-agent-sdk-api-key-security.md`, the 4777 section, R1.

## Why

A guard whose race windows no suite drives can be weakened green.

## Done when

The three interleavings run in the catalog suites, each storing nothing, each red when the write check is removed.

## Evidence

Filled at landing: what ran and where its output is.
