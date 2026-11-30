---
kind: work
status: open
updated: 2026-11-30
priority: P3
challenge: D
area: buddy
plan: buddy
---

# Container security law names the workbench child processes

## What

`docs/law/container-deployment-security.md` has no row for the familiar's workbench bash and checker child processes, where Node's permission model and the signal preload are the boundary once a script escapes the bash interpreter. Add the row with its controls and the accepted residual D363 states.

## Why

The deployment law is where an operator reads what holds each process; the newest untrusted-code process is missing from it.

## Done when

The law names both children, their permission flags, the preload and the accepted residual, citing D363, and the doc check passes.

## Evidence

Filled at landing: what ran and where its output is.
