---
kind: bug
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: server
lane: plugin-phase
plan: buddy
---

# A display-phase plugin is refused ui.setState and told it lacks a capability it holds

## What

A reads-only binding runs activation as `display` (`packages/server/src/infra/plugin-host/process-runtime.ts:1382-1384`), and `authorizeBridgeCall` refuses a display-phase write even when the grant is present (`packages/server/src/infra/plugin-host/bridge-rpc.ts:474-476`). The refusal then says `lacks capability ui.surface`, although `ui.setState`'s capability is `ui.surface` (`packages/contracts/src/plugin/host-v1.ts:827`) and the guest printed `grants: ui.surface`.

Both plugins in the live run hit it when setting a page's opening state during `run`.

## Why

Publishing a page's own opening state is not a user-data write, so the phase that blocks it is the wrong one; and the message names a missing grant when the grant is there, which sends the author to fix a manifest that is already right.

## Done when

A display phase may set a page's opening state, or the refusal names the phase as the reason rather than a capability the guest holds; a case proves a display-phase `ui.setState` with the grant behaves as ruled, and a missing grant still refuses by name.

## Evidence

Filled at landing: what ran and where its output is.
