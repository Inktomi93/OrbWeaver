---
kind: work
status: open
updated: 2026-11-30
priority: P2
challenge: C
area: sessions
---

# An owner who forgot a local password gets back in, in Docker too

## What

On a password sign-in install the only recovery is `AUTH_FALLBACK=owner` with `AUTH_BREAK_GLASS=true` and a browser on the same machine, then resetting the password from the Users list. No test covers that path, and in Docker the browser is not a loopback peer, so an owner who changed the generated password has no way back in.

## Why

Losing the owner password locks a self-hosted owner out of their own data, and the container is the main way people install.

## Done when

An int test boots local sign-in with the fallback owner and break-glass and resets the owner's password, the operator docs state the path, and a Docker owner has a documented recovery that works from inside the container.

## Evidence

Filled at landing: what ran and where its output is.
