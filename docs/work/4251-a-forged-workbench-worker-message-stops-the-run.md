---
kind: work
status: open
updated: 2026-11-29
priority: P3
challenge: C
area: buddy
plan: buddy
---

# A forged workbench Worker message stops the run

## What

Add a test that a message on the workbench Worker's port that the host did not request, or that names another principal or command, ends the run with a named reason and runs no host command.

## Why

The message port is the sandbox boundary; a forged request that the host honors would skip the grant re-check.

## Done when

A forged-message case through the workbench door ends the run with no host command run, red when the host's message validation is removed.

## Evidence

Filled at landing: what ran and where its output is.
