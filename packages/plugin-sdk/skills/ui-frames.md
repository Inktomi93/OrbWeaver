---
name: ui-frames
description: Ship your own HTML and CSS in an isolated frame, call the host from it safely, theme it with the injected variables and show bundled images.
covers: OrbPluginFrameCall, OrbPluginFrameResult, orbPluginAssetUrl, tier:frame, capability:ui.frame
---

# Frames

A frame is the plugin's own document in an isolated frame: an opaque origin with no network. Use it only when the
declarative nodes cannot express the interface, such as a game board or a canvas. Everything else is better as a
surface, because the host's own components already follow the user's theme, text size and accessibility settings.

## Registering

```ts
if (host.grants.includes("ui.frame")) {
  host.ui.registerFrame({ id: "board", anchor: "page", title: "Board", html: BOARD_HTML, css: BOARD_CSS });
}
```

`html` and `css` are taken verbatim and each is length-capped. The number of frames is capped. The script comes from
`frame.ts`, compiled with DOM types and embedded into `main.js` at the `/* @orb-frame-script */` marker. The
pocket-arcade example in `/examples` shows the whole shape.

## Calling the host

There is no `orb` in a frame. Post an `OrbPluginFrameCall` to the parent and wait for the matching
`OrbPluginFrameResult`:

```ts
parent.postMessage({ orbPluginFrameCall: { callId, fn: "storage.get", args: ["best"] } } satisfies OrbPluginFrameCall, "*");

window.addEventListener("message", (event) => {
  if (event.source !== parent) return;
  const data: unknown = event.data;
  // match data.orbPluginFrameResult.callId, then read ok and value
});
```

- `fn` is one of the functions the scripted UI proxy offers. Each call is re-checked against the plugin's grants.
- A refusal answers `{ callId, ok: false, error: "refused" }` with no reason. Design for it: a frame without
  `storage.kv` still has to work.
- Only a capped number of calls may be in flight.
- Check `event.source === parent` before you obey any message. Other frames on the page can post to yours.

## Theming

The host injects concrete values as CSS variables, re-resolved when the user switches theme or light and dark:

| Variable | Use |
| - | - |
| `--sandbox-bg`, `--sandbox-fg` | the surface and its text |
| `--sandbox-muted`, `--sandbox-muted-fg` | a recessive surface and its text |
| `--sandbox-accent`, `--sandbox-accent-fg` | the one accent and the text on it |
| `--sandbox-border` | rules and edges |
| `--sandbox-radius` | the corner radius |
| `--sandbox-font-mono` | the mono family; the body already uses the UI font |
| `--sandbox-root-size` | the user's text scale on the frame root |

Paint only with these variables. A hard-coded colour breaks in one of the themes. Size text and spacing in `rem`, so
the user's text size reaches the frame.

## Bundled images

Ship flat raster images under `ui/assets/`. In a frame, `orbPluginAssetUrl("ui/assets/cover.png")` returns the URL for
one; the name is resolved through the installed plugin, never a path or a web address. A surface node names the same
file with `bundleAsset`.
