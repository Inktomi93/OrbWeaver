---
name: ui-scripted
description: Write ui.ts for scripted surfaces, render whole trees from local state, handle events, and call the small host proxy.
covers: PluginUiV1, PluginUiEvent, orb, manifest:uiEntry, tier:scripted
---

# Scripted surfaces

A scripted surface's tree is computed in the browser by `ui.js`, a QuickJS guest in a worker. Use it when a static spec
and `setState` cannot keep up: a filter that reacts to every keystroke, a view computed from local state.

## Setup

1. Add `"uiEntry": "ui.js"` to the manifest; it needs `ui.surface`.
2. In `main.ts`, register the surface with `tier: "scripted"` and no `spec`.
3. Write `ui.ts` against `/sdk/ui.d.ts`. Its door is `orb.ui(1)`, a `PluginUiV1`.

## The loop

```ts
const ui = orb.ui(1);
let query = "";

function draw(): void {
  ui.render("finder", {
    kind: "stack",
    gap: "row",
    children: [
      { kind: "textField", name: "query", label: "Find", value: query },
      { kind: "text", value: query === "" ? "Type to filter." : `Showing matches for ${query}.`, voice: "gloss" },
    ],
  });
}

ui.onEvent((event) => {
  if (event.event.type === "field" && event.event.name === "query") {
    query = event.event.value;
    draw();
  }
});
draw();
```

- `render(surfaceId, tree)` publishes a whole tree in the same node vocabulary as a static spec. The host diffs it.
- `onEvent(handler)` takes one handler; a second call replaces it. A `PluginUiEvent` carries the `surfaceId`, the
  `event` (an `action` or a `field` change) and every current input in `values`.
- Events arrive locally with no network round trip.

## Rules that keep a surface alive

- Render something at once, before any host call.
- Never block. A hung handler is ended from outside and the surface collapses.
- Batch host calls at startup; each one is a real network round trip.
- There is no `Date` and no `Math.random`. Use `ui.clock` and `ui.random`.

## The host proxy

`ui.host` offers only `chat.listMessages`, `chat.getVariables`, `variables.*` and `storage.*`. Room reads use the room
the surface is mounted in. Every call is re-checked on the server against the stored grant, and `ui.grants` is for
display only. A refusal rejects with a `PluginUiHostCallError` (load `errors-and-limits`). Anything else, such as a
spend or a room write, stays in `main.ts` behind a command or a static surface's action.
