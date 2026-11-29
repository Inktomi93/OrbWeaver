---
name: capabilities
description: Each capability, the host calls it opens, which ones spend the user's money, and which need host authority.
covers: capability:chat.read, capability:chat.variables.write, capability:chat.quick_reply, capability:chat.transform, capability:worldinfo.read, capability:worldinfo.write, capability:global_vars, capability:storage.kv, capability:notify, capability:ui.surface, capability:ui.frame, capability:turn.trigger, capability:imagery.generate, capability:assets.read, capability:llm.quiet, capability:databank.ingest, capability:search.query, capability:character.ingest, capability:character.card_state, capability:events.subscribe, capability:plugin_events, capability:tools.register, capability:net.fetch, capability:net.fetch_asset
---

# Capabilities

A capability opens a group of host calls. Ask for the smallest set that does the job. The user sees every one, and a
short list is easier to approve.

| Capability | Opens | Skill |
| - | - | - |
| `chat.read` | `chat.current`, `chat.listMessages`, `chat.getVariables`, `chat.listCharacters` | `chat` |
| `chat.variables.write` | `chat.applyVariableOps`; needs host authority | `chat` |
| `chat.quick_reply` | `chat.surfaceQuickReply`; needs host authority | `chat` |
| `chat.transform` | `transforms.register`, `transforms.registerDisplay`, `macros.register` | `prompt-transforms` |
| `worldinfo.read` | `worldInfo.listBooks`, `worldInfo.listEntries` | `content` |
| `worldinfo.write` | `worldInfo.upsertEntry`; without host authority it becomes a confirm card | `content` |
| `global_vars` | `variables.get`, `variables.set`, `variables.delete` | `storage` |
| `storage.kv` | `storage.get`, `storage.set`, `storage.delete`, `storage.list`, `storage.compareAndSet` | `storage` |
| `notify` | `notifications.post` | `chat` |
| `ui.surface` | `ui.register`, `ui.setState`, `ui.registerCommand`, `ui.toast`, `ui.openDialog` | `ui-surfaces`, `ui-commands` |
| `ui.frame` | `ui.registerFrame` | `ui-frames` |
| `turn.trigger` | `chat.requestTurn`; spends | `chat` |
| `imagery.generate` | `imagery.generatePicture`; spends | `content` |
| `assets.read` | `assets.read` | `content` |
| `llm.quiet` | `llm.quiet`; spends | `content` |
| `databank.ingest` | `databank.ingest` | `content` |
| `search.query` | `search.documents`; may spend on a hosted embedding provider | `content` |
| `character.ingest` | `character.ingest`, `character.ingestAsset` | `content` |
| `character.card_state` | `character.setCardData`, `character.getCardData`, `character.findCardData` | `content` |
| `events.subscribe` | `events.on` | `events` |
| `plugin_events` | `pubsub.emit`, `pubsub.on` | `events` |
| `tools.register` | `tools.register` | `tools-and-network` |
| `net.fetch` | `net.fetch`; needs `netHosts` | `tools-and-network` |
| `net.fetch_asset` | `net.fetchAsset`; needs `netHosts` | `tools-and-network` |

## Host authority

Some writes change a room for everyone in it. They need host authority: the plugin's installer hosts the room. Without
it, `chat.applyVariableOps` and `chat.surfaceQuickReply` are refused, and `worldInfo.upsertEntry`, `chat.requestTurn` and
`imagery.generatePicture` turn into a confirm card and reject with `PluginSuggestedError`. Treat that rejection as "the
user was asked", not as a failure.

## Spend

`chat.requestTurn`, `imagery.generatePicture` and `llm.quiet` run on the installer's own connections and cost them
tokens or money. Call them only because the user asked for the result, never in a loop or on every event.

## The scripted UI

A `ui.js` guest reaches only `chat.listMessages`, `chat.getVariables`, `variables.*` and `storage.*`, each re-checked
on the server against the stored grant (load `ui-scripted`).
