---
name: errors-and-limits
description: How host calls fail, which failures to retry, the deadlines, rate ceilings and caps, and what disables a plugin.
covers: PluginHostRefusalCode, PluginUiHostCallCode, PluginUiHostCallError, PluginLlmFailureKind, PluginLlmFailure
---

# Errors and limits

Every host call can fail. Branch on the error's `name` and `code`, never on its `message`.

## Failures every host call shares

| `name` | Means | Do |
| - | - | - |
| `PluginHostDeadlineError` | the call passed its fixed time bound; `hostFunction` names it. The work may still finish | treat it as "no answer yet" |
| `PluginHostUnavailable` with `code: "channel_full"` | a channel inside the host was full; only this call was refused | retry soon |
| `PluginHostUnavailable` with no `code` | the host was lost or is restarting | retry later |
| `PluginInstallerDisabledError` | the installer's account is disabled | stop; never a strike |
| `PluginSuggestedError` | a write without host authority became a confirm card | the user was asked; do not retry |
| `PluginPubsubDepthError` | an emit from inside an answer's own delivery | do not chain emits |

A synchronous seam (`clock`, `random`, `ids`) throws `PluginHostUnavailable` instead of rejecting.

## The scripted UI's refusals

A refused `orb.ui(1).host` call rejects with a `PluginUiHostCallError`. `code` is a `PluginUiHostCallCode` when the
refusal is the call's own mistake: the plugin is off, the function is not callable from a UI or not granted, the
arguments are not JSON or do not match, a room call has no room, the result is too large, or `storage.kv` is full.
Any other failure has no `code`. A frame gets only the bare `"refused"`.

## Model failures

`llm.quiet` rejects with a `PluginLlmFailure`. Read `kind` (a `PluginLlmFailureKind` such as `rate_limit`,
`auth_failed`, `billing` or `max_output`) and `retryable`. The provider, the model and the upstream text never cross.

## Limits

- Every host call has a time bound. Call few, call early, and batch reads at startup.
- Rate ceilings are per plugin and per hour. Debounce instead of spending up to them; the host may change them.
- Inputs and outputs are capped: message bodies, KV keys and values, spec size, node count and depth, toast length,
  fetch response size. A call past a cap rejects or clamps. Read the cap names in `/sdk/shared.d.ts`.
- A guest has a memory limit and a CPU window. A loop that never yields is ended.
- A run of consecutive crashed invocations disables the plugin. Catch inside every handler, log, and return.
- `PluginHostUnavailable` and `PluginInstallerDisabledError` are never strikes, even uncaught.
