---
kind: adr
status: active
updated: 2026-12-04
---

# The agent-sdk wire takes an API-key provider row

## Context

The agent-sdk wire ran only on the subscription token, so its behaviour could not be tested live without spending the subscription. An Anthropic API key authorizes the same bundled runtime.

## Decision

The agent-sdk wire takes two built-in provider rows: `claude-sub` with `auth: oauthToken` and `claude-api` with `auth: apiKey`. The row's `auth` chooses the child's credential; the secret's shape never does. The child gets exactly its connection's credential: the token in `CLAUDE_CODE_OAUTH_TOKEN` or the key in `ANTHROPIC_API_KEY`. The other name and every other auth variable are pinned unset after every other layer, so no host variable and no preset can reach them. A `claude-api` child keeps its writable state in a directory per credential, `<USER_RUNTIME_DIR>/<owner>/claude-api/<credentialId>`, because the runtime writes per-organization caches there. Replacing or removing the credential removes that directory. A row on the wire with any other `auth` is refused at spawn. D67 is unchanged: the `anthropic` row stays on the anthropic-messages wire. Homes: `AGENT_SDK_AUTHS` in `packages/contracts/src/inference/provider-schema.ts`, `packages/inference/src/backends/agent-sdk/env.ts` and `packages/server/src/infra/storage/user-runtime-dir.ts`.

## Consequences

The verify check expects the key source its row's `auth` names, and the client's sign-in verdict reads per `auth`. A `claude-api` turn records its provider metadata in the untyped form, because the typed agent-sdk metadata is the subscription's. A `claude-api` row is metered.

## Alternatives rejected

A credential-mode field on the connection: it repeats the row's `auth` and needs a declared-schema change, a form field and an admission rule. Reading the mode from the secret's prefix: a guess that a new key format breaks without a signal. A runtime directory per connection: a draft catalog read spawns the child before a connection exists, and a re-keyed connection would keep another organization's caches.
