---
kind: adr
status: active
updated: 2026-12-04
---

# The agent-sdk wire takes an API-key provider row

## Context

The agent-sdk wire ran only on the subscription token, so its behaviour could not be tested live without spending the subscription. An Anthropic API key authorizes the same bundled runtime.

## Decision

The agent-sdk wire takes two built-in provider rows: `claude-sub` with `auth: oauthToken` and `claude-api` with `auth: apiKey`. The row's `auth` chooses the child's credential; the secret's shape never does. The child gets exactly its connection's credential: the token in `CLAUDE_CODE_OAUTH_TOKEN` or the key in `ANTHROPIC_API_KEY`. The child env is built only from allowlists: the host baseline and the preset hatch's closed knob list `CLAUDE_RUNTIME_ENV_KNOBS`. Every credential, identity, routing and host-credential variable the bundled runtime reads (`CLAUDE_CHILD_PINNED_ENV_KEYS`, read from its binary) is then pinned unset, and the connection's own credential is written last. A preset that names any other variable is refused at the write door; a stored or imported preset that carries one loads with that name dropped, and an import names it. A `claude-api` child keeps its writable state in a directory per credential, `<USER_RUNTIME_DIR>/<owner>/claude-api/<credentialId>`, because the runtime writes per-organization caches there. A directory is released by its own sign-in: a key's directory goes with a replace or a remove of that key, and the owner's `claude` directory goes once no subscription key shares it. The daemon model catalog is held per owner and per key, never per process and never per shared directory, because two subscription tokens can be two accounts. A replace or a remove of a key drops that key's held answer and stored snapshot, even while its directory stays shared. A connection may name a key only on the provider the key was saved for. A row on the wire with any other `auth` is refused at spawn. D67 is unchanged: the `anthropic` row stays on the anthropic-messages wire. Homes: `AGENT_SDK_AUTHS` in `packages/contracts/src/inference/provider-schema.ts`, the hatch list and pin list in `packages/contracts/src/preset/index.ts`, `packages/inference/src/backends/agent-sdk/env.ts`, `agentSdkCatalogKey` in `packages/inference/src/contract/catalog-keys.ts`, `packages/server/src/domain/credentials/persistence/runtime-scope.ts` and `packages/server/src/domain/connection/substrate/admission.ts`.

## Consequences

The verify check expects the key source its row's `auth` names, and the client's sign-in verdict reads per `auth`. A `claude-api` turn records its provider metadata in the untyped form, because the typed agent-sdk metadata is the subscription's. A `claude-api` row is metered.

## Alternatives rejected

A preset hatch open to the whole `CLAUDE_*` namespace: the runtime reads credential, host-file and backend-switch variables there, and a preset crosses users by gift and by import. A credential-mode field on the connection: it repeats the row's `auth` and needs a declared-schema change, a form field and an admission rule. Reading the mode from the secret's prefix: a guess that a new key format breaks without a signal. A runtime directory per connection: a draft catalog read spawns the child before a connection exists, and a re-keyed connection would keep another organization's caches.
