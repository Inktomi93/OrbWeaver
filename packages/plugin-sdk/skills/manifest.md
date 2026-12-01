---
name: manifest
description: Every manifest.json field, what the install funnel checks, and how capabilities become the user's consent.
covers: PluginCapability, manifest:id, manifest:name, manifest:version, manifest:hostVersion, manifest:entry, manifest:uiEntry, manifest:description, manifest:author, manifest:capabilities, manifest:surfaces, manifest:providers, manifest:netHosts, manifest:matchAutomationEvents, manifest:builtAgainst
---

# The manifest

`manifest.json` sits at the root of `/work`. The install funnel parses it with the host's own schema, and `check`
runs the same parse, so a manifest `check` accepts installs.

```json
{
  "id": "mood-ring",
  "name": "Mood Ring",
  "version": "1.0.0",
  "hostVersion": 1,
  "entry": "main.js",
  "description": "Shows the room's mood as a badge beside the chat.",
  "capabilities": ["chat.read", "ui.surface"]
}
```

| Field | Rule |
| - | - |
| `id` | the slug: lower-case words joined by hyphens. Tool and macro names derive from it |
| `name` | the display name |
| `version` | the plugin's own semver. Raise it on every change you ship; the host refuses a downgrade |
| `hostVersion` | the host membrane major. Use `1` |
| `entry` | always `"main.js"` |
| `uiEntry` | `"ui.js"` when the plugin has a `ui.ts`; it requires `ui.surface`. A `ui.ts` without it, or the reverse, is refused |
| `description` | one or two plain sentences the user reads on the consent screen |
| `author` | optional |
| `capabilities` | the closed `PluginCapability` list the plugin asks for (load `capabilities`) |
| `surfaces` | the surfaces you register: one `{ id, anchor, title }` per `ui.register`/`ui.registerFrame` call, with the call's own id, anchor and title. The approval screen names each one's place; `check` refuses an entry the source does not register as declared (load `ui-surfaces`) |
| `netHosts` | the exact host names `net.fetch` and `net.fetchAsset` may reach; required with either capability, refused without one |
| `providers` | model provider definitions the plugin adds while enabled; a fixed `baseUrl` needs `net.fetch` and that host in `netHosts` |
| `matchAutomationEvents` | `true` lets `events.on` receive facts other plugins or rules caused, up to the host's depth cap |
| `builtAgainst` | optional `engineVersion` and `engineCommit` provenance; shown, never a gate |

## Capabilities are a request

Declaring a capability asks for it. The user sees each one on the consent screen and may grant fewer. `host.grants` is
what was granted, so guard every registration with it. A plugin update that asks for a new capability or a new host
stops for a fresh approval, so ask only for what the plugin uses now.

Every host call in `main.ts` and `ui.ts` must have its capability in `capabilities`; `check` names the call that lacks it.
