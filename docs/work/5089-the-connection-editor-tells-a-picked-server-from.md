---
kind: work
status: doing
updated: 2026-12-08
priority: P3
challenge: C
scores: 1,1,1,1,1
area: client
lane: wt/agent-ac6053beec218070f
plan: custom-endpoints
---

# The connection editor tells a picked server from a detected one and offers the protocol pin

## What

- The editor's "Detected: X" line shows the picked server type once one is stated, because `behaveAs` returns the picked row before detection runs. Have the capability read say whether the row was picked or detected, and label it in the editor.
- The editor has no Protocol pin control. The add dialog has one. Add the same control to the editor, reusing the add dialog's component.

## Why

These are leftovers from 5080. A user cannot tell a guess from their own choice, and cannot change the pin after adding the connection.

## Done when

A component case shows "Detected" and "Picked" as distinct labels, and shows the pin changing from the editor. Both are proved red first.

## Evidence

Filled at landing: what ran and where its output is.
