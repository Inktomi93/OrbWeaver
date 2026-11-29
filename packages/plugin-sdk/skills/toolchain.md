---
name: toolchain
description: What the strict compiler and the manifest check refuse, how state and dialog references are linked, and the orb-plugin command line.
covers: manifest:entry, tier:static
---

# The toolchain

`check` and `build` in the workbench run the plugin toolchain over `/work` against `/sdk`. Outside Orbweaver the same
toolchain is the `orb-plugin` command.

## What the compiler refuses

- An `import` or `export` in any entry: each runtime runs one self-contained script.
- Node globals, and browser globals in a QuickJS entry. Network APIs inside a frame.
- Any strict TypeScript error. Fix the type instead of casting it away; a cast hides the mistake the check exists to
  find.

## What it links

In `main.ts`:

- A literal `setState` or `openDialog` target must name a surface `main.ts` registers. An `openDialog` target must be a
  `dialog` surface.
- A literal `{ $state }` path in a static spec must be one a `setState` call for that surface can publish. A
  `tool-card` spec binds the tool call record instead.
- A `ui.register`, `ui.registerFrame` or `ui.registerCommand` definition runs through the host's registration schemas.
- A value the checker cannot resolve to a literal is not checked, so prefer literals in registrations.

## What it checks in the manifest

- The manifest passes the host's schema and names a `hostVersion` the host serves.
- `uiEntry` and a `ui.ts` agree in both directions.
- Every host call in `main.ts` and `ui.ts` has its capability declared.

## Output

`main.ts` becomes `main.js`, `ui.ts` becomes `ui.js`, and `frame.ts` is embedded into `main.js`. The output is
deterministic. Orbweaver installs only the emitted JavaScript, the manifest and the admitted assets.

## The command line

| Command | Does |
| - | - |
| `orb-plugin build [dir] --source-dir <dir> --out-dir <dir>` | compile and write the entries |
| `orb-plugin check [dir] --source-dir <dir> --out-dir <dir>` | compile without writing; refuse missing or stale output |
| `orb-plugin pack [dir] --source-dir <dir> --out <bundle.zip>` | compile in memory and write an installable zip |
| `orb-plugin support [--format markdown or json] [--write or --check <path>]` | print the supported capabilities, hooks, anchors and placements |

Each command resolves the installed `@orb/plugin-sdk`, or takes `--sdk <dir>`.
