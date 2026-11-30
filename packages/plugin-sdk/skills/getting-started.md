---
name: getting-started
description: The shape of a plugin, its three runtimes, the workspace you build in and the first steps of every build.
covers: orb, PluginHostV1
---

# Getting started

An Orbweaver plugin is a small sandboxed program the user installs and approves. It runs in a QuickJS guest with no
module loader, no `Date`, no `Math.random`, no timers and no network of its own. Everything it can do goes through one
global, `orb`, and only for the capabilities the user granted.

## The files of a plugin

| File | Holds |
| - | - |
| `manifest.json` | identity, version and the capabilities the plugin asks for (load `manifest`) |
| `main.ts` | the server guest, compiled to `main.js`; required |
| `ui.ts` | the scripted UI guest, compiled to `ui.js`; only with `uiEntry` (load `ui-scripted`) |
| `frame.ts` | script for an isolated frame, embedded into `main.js` at the `/* @orb-frame-script */` marker (load `ui-frames`) |
| `ui/assets/<name>.png` | flat raster images a surface or frame may show |

Each source file is one self-contained script. An `import` or `export` is refused before emit.

## The three runtimes

| Runtime | Entry | Door | Reads |
| - | - | - | - |
| server guest | `main.ts` | `orb.host(1)`, a `PluginHostV1` | `/sdk/main.d.ts` |
| scripted UI guest | `ui.ts` | `orb.ui(1)`, a `PluginUiV1` | `/sdk/ui.d.ts` |
| isolated frame | `frame.ts` | `parent.postMessage` | `/sdk/frame.d.ts` |

## Activation

`main.js` runs top to bottom when the plugin activates. Every registration happens then. An ungranted host call throws,
so guard each registration with the grants the user actually gave:

```ts
const host = orb.host(1);
if (host.grants.includes("storage.kv")) {
  // register what needs storage
}
host.log.info("ready");
```

Handlers must never throw. Catch, log with `host.log`, and return. A plugin whose invocations keep crashing is disabled.
Time comes from `host.clock.nowEpochMs()`, entropy from `host.random.next()`, ids from `host.ids.mint()`, and a token
estimate from `host.tokens.count(text)`.

## The workspace

- `/work` is the session's plugin. Everything you write there is kept when the run ends.
- `/sdk` holds the declaration files and the SDK README. Read them for exact types: `grep -n "storage" /sdk/shared.d.ts`.
- `/skills` holds these skills. `/examples/<slug>/` holds the shipped showcase plugins, source included.
- `/sdk`, `/skills` and `/examples` are read-only.
- `check` compiles `/work` strictly against `/sdk` and prints the compiler's diagnostics.
- `build` runs the same compile and writes its output to `/work/.orb-plugin/build/`. The user can install the plugin
  only while that output is what the current source compiles to, so build again after every edit.
- `run` compiles `/work` and starts the plugin once, for you alone, then prints what it registered and logged.
  `run tool <name> '<json args>'` and `run command <name>` also call one of its handlers. A dev run can read; every
  write, plugin storage, notification, network call and spend is refused, and it installs nothing.
- `logs plugin` prints the log of the user's installed plugin with the manifest's `id`.
- `js <file>` (or `node`, or a script on stdin) runs a script once in the plugin guest runtime, with no grants and no
  host bridge. It runs plain JavaScript and does not strip TypeScript types, so a test it runs is a `.js` file.
  `console.log` prints to stdout. Use it to try a pure function; judge the plugin only by `check`.
- Your work is saved as you go: every file write or edit, and every shell run that changes `/work`, is saved as a
  snapshot. You never need to commit, and `git commit` after a save answers "nothing to commit", which means the work
  is already kept.
- `git status`, `git diff`, `git log` and `git checkout <snapshot-id>` read and restore history. Undo is a checkout of
  an earlier snapshot. `git add` and `git commit -m "<message>"` only label changes a script makes before it ends.
- A long or repeated output reaches you shortened, and ends with `[full output: logs <id>]`. `logs <id>` prints that
  run's full output. Output that shows a `/work` file's text is never shortened, so edit only against text you read.
- The shell has the usual text tools (`ls`, `cat`, `rg`, `sed`, `jq` and more) and no network.

## A first build

1. Read the closest example: `ls /examples` and `cat /examples/<slug>/main.ts`.
2. Write `manifest.json` with only the capabilities the plugin needs.
3. Write `main.ts` with a grant guard around each registration.
4. Run `check` and fix every diagnostic it prints.
5. Run `run`, then `run tool` or `run command` for each handler, and fix what fails.
6. Run `build`. When `check` passes and `build` succeeds, the plugin is done and already saved.
