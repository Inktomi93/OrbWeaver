---
kind: bug
status: doing
updated: 2026-12-12
priority: P2
challenge: B
scores: 2,1,2,1,2
area: security
lane: wt/agent-a0ba3a819406e8c06
plan: inference-flow
---

# A key check never revokes the key of the user's own offline server named by host or IPv6

## What

`isLocalEndpoint` in `packages/server/src/domain/connection/verbs/diagnostics.ts` judges a raw `URL.hostname` without resolving names or stripping IPv6 brackets, so an offline server reached as `gpu-box.lan` or `[::1]` feeds the strike counter and its saved key is revoked. Loopback and bracket handling also has hand copies in `admission.ts`, `bind.ts`, `tls-terminator.ts` and `certificate-refusal.ts` beside the kit's `isLoopbackHost` and the egress `unbracket`. Source: `reports/code-reviewer/2026-12-11-inference-read-11-server-connection.md` P2-1, L6.

## Why

The owner ruling in `packages/contracts/src/credentials/index.ts` says an offline loopback or LAN box never feeds the strike counter; today it does and the user loses their key.

## Done when

Repeated failed checks against an offline server named by host or bracketed IPv6 never revoke its key, proven through the composed root red first, and every hostname judgment goes through one unbracketing helper.

## Evidence

Filled at landing: what ran and where its output is.
