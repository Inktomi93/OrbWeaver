---
kind: tooling
status: doing
updated: 2026-12-03
priority: P3
challenge: A
scores: 2,2,2,2,2
area: tooling
lane: engine-ports
plan: buddy
---

# Orbweaver reserves engine ports for a runtime it stopped shipping

## What

`tooling/src/floor/host/ports.ts` reserves 8701 embed / 8702 rerank / 8703 generate as `ENGINE_PORTS` with the reason "adopted by every stack, offset by none". Orbweaver no longer ships or starts a vLLM; the operator runs llama-swap on its own port and the app reaches it as an ordinary OpenAI-compatible connection.

The fossil still steers real surfaces: `tooling/src/floor/http/local-engine.ts` builds `LOCAL_ENGINE_BASE_URL` from the reserved port, the live e2e harness binds its local-engine row to it, and `docker/README.md` tells a user to add a vLLM connection at `host.docker.internal:8703/v1`. On this box nothing binds 8703 except a leftover proxy from an old session.

## Why

A reserved port is a promise that the product owns it. The product does not, and a user following the README points a connection at a port nothing listens on. The live harness should name the engine it tests against, the way it already names the lane.

## Done when

`ENGINE_PORTS` and its three reserved rows are gone; the local engine's URL is an explicit input a live run names (refused when unnamed, beside the existing model refusal); the docs tell a user to use their own engine's base URL with no reserved number; the affected tests and the port table's coupled cases pass.

## Evidence

Filled at landing: what ran and where its output is.
