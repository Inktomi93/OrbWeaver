---
kind: work
status: open
updated: 2026-12-10
priority: P3
challenge: D
scores: 1,0,0,1,0
area: client
plan: model-facts
---

# Connection add dialog detection follow-ups from the fix review

## What

A server type the add dialog detected saves as detected, not as the user's pick, so the editor never says 'Picked' for a field the user left alone. Say why detection was skipped when the proxy's model is not loaded. Run detection once per server, not on every pick of a non-proxy server. Put the detected note and the value it describes at one label size. Move the doc comment `add-connection-provider-fields.tsx` inserted between `ProviderFields` and its own doc. Keep the phone close button off scrolled content.

## Why

The wrap-up fix reviews (`reports/ux-reviewer/2026-12-10-wrapup-fixes.md`, `reports/code-reviewer/2026-12-10-wrapup-fixes.md`) found them; the first undoes what 5089 exists for.

## Done when

Each finding is fixed, and an editor CT shows 'Detected' for a server type the add dialog pre-selected and the user did not change.

## Evidence

Filled at landing: what ran and where its output is.
