---
name: ui-commands
description: Register a command with typed arguments and placements, replace the composer draft on request, show a toast and open a dialog.
covers: PluginCommandPlacementTarget, PluginCommandPlacement, PluginCommandArgSpec, PluginCommandArgSpecBase, PluginCommandArgDeclaration, PluginCommandArgValue, PluginCommandArgValueOf, PluginCommandValuesFor, PluginToastLevel, placement:composer-action, placement:composer-media, placement:topbar
---

# Commands, toasts and dialogs

All of these need `ui.surface`.

## Commands

`ui.registerCommand({ name, describe, args, group, placements, onRun })` adds `/plugin <slug> <name>`, a palette entry,
and any placements you name.

- `args` declares typed arguments: `PluginCommandArgSpec` with `type` `string`, `number`, `boolean` or `enum`
  (`enumValues` required). `required`, `describe` and `default` are optional; a `default` must match its type.
- `onRun` receives `values`, typed from the literal declaration (`PluginCommandValuesFor`): required arguments are
  present, optional ones may be absent, an enum is narrowed to its members. The raw remainder arrives as `args`.
- Inside a room the invocation carries it; read it with `chat.current()`.

```ts
host.ui.registerCommand({
  name: "roll",
  describe: "Roll dice into the room",
  args: [{ name: "sides", type: "enum", enumValues: ["6", "20"], required: true }],
  onRun: async ({ values }) => {
    const face = 1 + Math.floor(host.random.next() * Number(values.sides));
    await host.ui.toast("info", `Rolled ${String(face)}`);
  },
});
```

## Placements

`placements` is a list of `PluginCommandPlacement`: a `target`, a short `label` and an optional curated `icon`.
`PluginCommandPlacementTarget` is one of:

| Target | Where |
| - | - |
| `composer-action` | a button beside the chat composer |
| `composer-media` | the composer's media menu |
| `topbar` | the app's top bar |

Each target appears at most once per command. A command with no placement is still reachable through the slash command
and the palette.

## Replacing the composer draft

A command with `composerDraft: true` declares only a `composer-action` placement and no typed arguments. `onRun` gets
the visible draft as `input.draft` and returns the replacement string. The client replaces the draft only while that
click still owns it, and offers Undo until the next edit. Ordinary commands never see the draft.

## Toasts and dialogs

- `ui.toast(level, message)` shows a short house toast prefixed with the plugin's name. `level` is a
  `PluginToastLevel`: `info`, `success`, `warn` or `error`. It has a cooldown, and it reaches only the person who just
  acted. For a durable notice use `notifications.post`.
- `ui.openDialog(surfaceId)` opens one of your own `dialog` surfaces, only as the result of something the person just
  did. An unknown id is dropped.
