---
name: ui-surfaces
description: Register a surface at an anchor, pick its tier, build the declarative node tree, bind it to published state and handle actions.
covers: PluginSurfaceAnchor, PluginSurfaceTier, PluginSurfaceNode, PluginSurfaceSpec, PluginNodeVisibility, PluginStateBinding, PluginBoundString, PluginBoundNumber, PluginBoundBoolean, PluginOneSource, PluginOptionalSource, PluginStackNode, PluginRowNode, PluginSectionNode, PluginTextNode, PluginBadgeNode, PluginMeterNode, PluginKeyValueNode, PluginKeyValueRow, PluginListNode, PluginImageNode, PluginImageAspect, PluginMarkdownNode, PluginTextFieldNode, PluginNumberFieldNode, PluginToggleNode, PluginSelectNode, PluginSelectOption, PluginTabsNode, PluginSliderNode, PluginButtonNode, PluginConfirmButtonNode, PluginGridNode, PluginGridTile, PluginBoundGridTile, PluginMasterDetailNode, PluginPageStage, PluginPageStageKind, PluginPageHero, PluginSearchBarNode, PluginActionIdsOf, PluginSurfaceActionId, PluginSpecDeclaresNoAction, anchor:settings, anchor:chat-flank, anchor:chat-settings-section, anchor:tool-card, anchor:message-footer, anchor:page, anchor:dialog, tier:static, tier:scripted, tier:frame
---

# UI surfaces

A surface is UI the host renders for the plugin with its own components. The plugin describes it with a tree of
nodes; it cannot write HTML or CSS, draw host chrome, open a modal on its own or take focus. Load `ui-design` before
you lay one out.

## Registering

```ts
if (host.grants.includes("ui.surface")) {
  host.ui.register({
    id: "mood",
    anchor: "chat-flank",
    title: "Mood",
    tier: "static",
    spec: {
      kind: "stack",
      gap: "row",
      children: [
        { kind: "badge", text: { $state: "mood" }, intent: "info" },
        { kind: "button", actionId: "refresh", label: "Read the room again" },
      ],
    },
    onAction: async ({ actionId, chat }) => {
      if (actionId === "refresh" && chat !== null) {
        await host.ui.setState("mood", { mood: "calm" }, chat);
      }
    },
  });
}
```

An invalid spec is refused at registration and logged; the plugin still activates without that surface.

## Declaring what you register

Every surface you register is also a line in `manifest.json` under `surfaces`, with the same `id`, `anchor` and
`title` you pass to `ui.register` or `ui.registerFrame`:

```json
"surfaces": [
  { "id": "dice", "anchor": "page", "title": "Two Dice" },
  { "id": "mood", "anchor": "chat-flank", "title": "Mood" }
]
```

The person who approves the plugin reads one line per entry in the app's own words — a page under **Plugin pages**, a
panel in a chat's side panel, a card on a tool call — so a plugin they can find is one they approved knowing where to
look. The manifest needs `ui.surface` (or `ui.frame` for a frame-only plugin) to declare any. Keep an entry in step
with its call when you rename or move a surface: `check` refuses a declared surface the source never registers, or one
whose anchor or title differs from the call. A plugin that declares none installs and shows no placement line.

## Anchors

| `PluginSurfaceAnchor` | Where it shows |
| - | - |
| `settings` | the plugin's section in Settings |
| `chat-flank` | the plugin column beside a chat |
| `chat-settings-section` | a section in the chat's own settings |
| `tool-card` | the card for one of the plugin's tool calls; name the tool with `toolName` |
| `message-footer` | under every committed message; static only, small, no bindings and no interactive kinds |
| `page` | a full page of its own |
| `dialog` | mounts nowhere by itself; `ui.openDialog` opens it after the person acts |

## Choosing an anchor

Pick by how the person reaches the plugin, not by where it is easiest to draw.

- A standalone app, game, dashboard or tool the person opens on its own → `page`. It gets its own row under **Plugin
  pages**, so it is found with no chat open. Minesweeper, a dice table with a screen, a counter, a dashboard: `page`.
- A helper that lives inside a conversation → `chat-flank`, or `chat-settings-section` for a section of the room's own
  settings.
- Detail for one tool call → `tool-card`; something small under every message → `message-footer`.
- The plugin's own settings → `settings`.
- A confirm or edit flow opened from a control → `dialog`.

Never put a standalone tool only on `chat-flank`: with no chat open, nothing shows it and the person believes it is
missing. When torn between `page` and `chat-flank`, ask whether the person would look for it outside a chat. If yes, it
is a `page`.

## Tiers

`PluginSurfaceTier` says who computes the tree:

- `static`: the spec above, with `{ $state }` bindings filled from published state. Start here.
- `scripted`: `ui.js` publishes whole trees and reacts to every keystroke locally (load `ui-scripted`).
- `frame`: the plugin's own document in an isolated frame, through `ui.registerFrame` and `ui.frame` (load
  `ui-frames`). Not at `chat-settings-section` or `message-footer`.

## State and bindings

`ui.setState(surfaceId, state, chat?)` publishes the state bindings read. With `chat` it is that room's own state;
without it one row serves the whole plugin. Each call replaces the whole state, and its size is capped.

A `PluginStateBinding` is `{ $state: "path" }`. It can stand wherever a field takes a `PluginBoundString`,
`PluginBoundNumber` or `PluginBoundBoolean`. A missing path renders nothing, never an error. `check` links each literal
`$state` path to a `setState` call that can publish it.

Every node takes `when` (`PluginNodeVisibility`): a literal, or a binding that hides the node only when the path holds
`false`. The root takes no `when`; publish nothing for a surface you want gone.

## Node kinds

`PluginSurfaceNode` is closed. Load `/sdk/shared.d.ts` for every field.

| Kind | Use |
| - | - |
| `stack`, `row` | vertical and horizontal groups; `gap` takes a `PluginGapToken` |
| `section` | a named group under a `kicker` |
| `text`, `markdown` | words; `voice` is `body`, `gloss` or `label` |
| `badge`, `meter`, `icon` | a status word, a bounded number, a glyph |
| `keyValue` | a fact sheet: `rows` declared, or `rowsFrom` bound |
| `list` | a short list of strings |
| `image` | one of `assetId`, `assetFrom` or `bundleAsset`, plus `alt` and an `aspect` |
| `textField`, `numberField`, `toggle`, `select`, `slider`, `tabs` | inputs; their values arrive in `values` by `name` |
| `button`, `confirmButton` | actions; a destructive one uses `confirmButton` and the host's own confirm dialog |
| `grid` | media tiles: `tiles` declared, or `tilesFrom` bound with one `tileAction` |
| `searchBar` | the page's one query, with optional `filters` |
| `masterDetail` | page stages, `browse` or `detail`, with `active` bound to state |

`PluginOneSource` and `PluginOptionalSource` are why a node takes exactly one (or at most one) of its source fields,
such as `options` or `optionsFrom`.

## Actions

`onAction` receives `{ actionId, values, chat }`. `values` holds every input by `name` as a string; a grid tile adds
`values.tile`. The type of `actionId` is the literal union of the spec's own `actionId` and `tileAction` values
(`PluginSurfaceActionId`), so a typo fails `check`. A spec with no action types it as `PluginSpecDeclaresNoAction`, and
any comparison fails.

A `toggle`, `select` or `tabs` that names an `actionId` fires it on change. A grid shows `loading` while you fetch and
`empty` when there are no tiles; bind both.
