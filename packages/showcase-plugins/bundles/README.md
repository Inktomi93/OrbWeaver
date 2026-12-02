# Writing an Orbweaver plugin

This directory holds the nine checked example plugins every Orbweaver user is given, one per **archetype**.
Each has its own README; reading an example's source is the documentation for the capabilities it uses. The
reusable project templates and their generator are separate #0233 work. The authoring architecture is ruled
by [D266](../../../docs/adr/0266-plugin-build-artifact-boundary.md); its mechanism and acceptance map live
in the [plugin system law](../../../docs/law/plugin-system.md).

```
research-familiar/     event reactor      watches the room, reaches the network, files lore + databank clips
oracle-deck/           tool provider      gives the model tools — plus the whole UI plane in one file:
                                          tool card, page, dialog, typed-arg commands, toasts, a macro,
                                          a pubsub announcement
affinity-tracker/      quiet thinker      asks the model privately, keeps private state, notifies;
                                          authors a scripted (browser-side) surface in ui.ts
draft-polish/          text pipeline      one capability, two seams: prompt transform + display transform
scene-chips/           room surface       quick-reply chips the room can see; subscribes to a sibling's
                                          pubsub channel (install it with oracle-deck and watch)
story-clocks/          room mechanics     writes CHAT VARIABLES (the member-visible plane), host controls
                                          in the room band, a model tool, a turn on a filled clock
keepsake-camera/       spend pipeline     llm.quiet with a SCHEMA → imagery.generate, designed around the
                                          host-call deadline; an ARM-C bound-grid album page
pocket-arcade/         escape hatch       ui.frame — its own pixels (a playable 2048) in an isolated frame
card-atlas/            hub browser        the flagship: search the community card hubs, preview, and import
                                          cards with provenance stamps — the product-sized template
```

---

## Start from a template and install its Git repository

Choose the server plugin template for tools and static house UI, or the visual plugin template for scripted
house UI and isolated frames. On GitHub, select **Use this template**, edit `src/main.ts` and the manifest,
and use the template's build command to refresh the checked root `main.js` and optional `ui.js`. Commit the
source and generated runtime entries together. The template action typechecks every runtime and refuses a
push whose committed JavaScript is missing, stale, or obsolete.

Copy the public Git repository URL into **Settings → Plugins → Install from Git**. Orbweaver downloads and
validates the prebuilt root entries while the server is running; after you approve its capabilities and
enable it, the plugin works without a restart. Bump the manifest version and push the rebuilt entries when
you change the plugin so installed copies can see the update. A GitHub Release is not required.

The template owns the SDK and toolchain versions in its lockfile and workflow. Ordinary authors never need
to publish packages, install an Orbweaver checkout, or manage the two author-tool tarballs.

The reusable template repositories and their workflows are separate #0233 work. Until they land, these nine
showcases are the canonical source examples; the commands below are the maintainer loop inside this repo.

## Maintainer build and pack loop

```bash
cp -r packages/showcase-plugins/bundles/oracle-deck packages/showcase-plugins/bundles/my-plugin
# edit manifest.json and the authored main.ts (plus ui.ts or frame.ts when that realm exists)
pnpm --filter @orb/showcase-plugins build
pnpm plugin:pack my-plugin ./out
# → ./out/<manifest-id>-<manifest-version>.zip
```

Then open **Settings → Plugins**, drop the zip on the install card, tick the capabilities you are willing to
allow, and turn it on. This zip loop is optional for template authors; their normal distribution path is
the public Git repository with checked built root entries.

`main.ts`, optional `ui.ts`, and optional `frame.ts` are the authored files. The build gives each realm only
its own `@orb/plugin-sdk` declarations, rejects imports and unavailable globals, and deterministically packs
the emitted `main.js` and optional `ui.js` into one ignored `dist/bundles/<slug>.zip`. `frame.ts` is
DOM-checked separately and injected into Pocket Arcade's frame HTML marker. Commit source, manifests, assets,
and prose. Generated JavaScript and zips are ignored release output for the first-party showcase package.
Standalone templates deliberately commit generated root JavaScript because the Git installer consumes it
without running untrusted build commands.

A bundle contains **`manifest.json` + `main.js`** at the root, optional **`ui.js`**, and admitted
`ui/assets/<name>` images. The manifest's `uiEntry` and the presence of `ui.js` must agree. TypeScript source
and SDK declarations are author inputs, not runtime bundle entries; QuickJS has no module loader.

External projects install the zero-dependency `@orb/plugin-sdk` declarations and the standalone
`@orb/plugin-toolchain` CLI from a public `plugin-authoring-v<version>` GitHub Release. The SDK has separate
`main`, `ui`, and `frame` entry points; the toolchain selects the matching entry automatically and has no
Orbweaver application dependency. There is no npm-registry publication or credential requirement. The
example pins 0.1.0; use the newest version on the [releases page](https://github.com/Inktomi93/OrbWeaver/releases?q=plugin-authoring\&expanded=true):

```bash
pnpm add -D \
  https://github.com/Inktomi93/orbweaver/releases/download/plugin-authoring-v0.1.0/orb-plugin-sdk-0.1.0.tgz \
  https://github.com/Inktomi93/orbweaver/releases/download/plugin-authoring-v0.1.0/orb-plugin-toolchain-0.1.0.tgz
orb-plugin build . --source-dir src --out-dir .
orb-plugin check . --source-dir src --out-dir .
# optional upload/bundle-URL artifact:
orb-plugin pack . --source-dir src --out dist/my-plugin.zip
```

The Orbweaver repository command `pnpm plugin:author-release [outDir]` builds each `.tgz` twice, refuses
nondeterministic bytes, and writes the two reviewable GitHub Release assets. It does not publish or push.
Those tarballs distribute author infrastructure; ordinary plugin repositories are installed directly from
their checked built root and do not need their own release asset.

The toolchain creates one compiler program per realm: `@orb/plugin-sdk/main` for `main.ts`,
`@orb/plugin-sdk/ui` for `ui.ts`, and `@orb/plugin-sdk/frame` for frame code. It emits no runtime imports;
the installed artifact remains one self-contained JavaScript file per declared entry.

### Tinkering with a plugin that is already installed

The nine here arrive **installed, switched off, and allowed nothing**. Nothing happens until you open the
grant list and say yes — and consent is per-capability: a partial grant runs the plugin on what you allowed
and keeps the ask standing for the rest. To change one: copy its folder, edit, pack, install.

**If you keep the same `id`**, the install is an **upgrade** of your existing row: private storage survives,
grants carry forward — *unless* the new manifest asks for something the old one did not (a new capability, or
a new `netHosts` entry). Widened reach forces the plugin back to disabled and raises a re-consent notice
naming exactly what is new. Narrowing never asks. An older version than the installed one is refused.

**If you change the `id`**, you get a second, independent plugin with its own storage and grants — what you
want while experimenting.

---

## `manifest.json`, field by field

```json
{
  "id": "oracle-deck",
  "name": "Oracle Deck",
  "version": "1.1.1",
  "hostVersion": 1,
  "entry": "main.js",
  "uiEntry": "ui.js",
  "description": "…written for the person deciding whether to allow it…",
  "author": "Orbweaver",
  "capabilities": ["storage.kv", "tools.register"],
  "netHosts": ["en.wikipedia.org"]
}
```

| Field | Rule |
| - | - |
| `id` | Lowercase slug, 2 to `PLUGIN_SLUG_MAX` chars, `[a-z0-9][a-z0-9-]*` (`packages/contracts/src/plugin/manifest.ts`). Unique **per user**; the namespace root for your tools (`plugin_<id_with_each_hyphen_doubled_to___>_<toolname>` — `oracle-deck` ⇒ `plugin_oracle__deck_<toolname>`; the doubling is what keeps two plugins' namespaces from ever colliding), your macro, and your per-card stamp (`plugin_<id>`). Changing it makes a different plugin. |
| `name` | At most `NAME_MAX` chars (`packages/contracts/src/plugin/manifest.ts`). What the pane and every attribution frame call it. |
| `version` | Exactly `major.minor.patch`. Display + downgrade refusal only. |
| `hostVersion` | `1`. The membrane major. A future host that no longer serves 1 refuses your bundle loudly rather than half-running it. |
| `entry` | Always the literal `"main.js"`, emitted from `main.ts`. One runtime file, no module loader. |
| `uiEntry` | Optional, always the literal `"ui.js"` — the browser-side guest for `tier:"scripted"` surfaces. Requires `ui.surface` in `capabilities`. |
| `description` | At most `DESCRIPTION_MAX` chars (same file). Shown beside the grant list; write it for the person deciding. |
| `author` | Optional, at most `AUTHOR_MAX` chars (same file). |
| `capabilities` | A subset of the closed list below. **Declaring is asking**, not receiving. |
| `netHosts` | Exact hostnames, at most `NET_HOSTS_MAX` (same file). Required iff you declare `net.fetch` or `net.fetch_asset`. |
| `matchAutomationEvents` | Optional, default `false`: your event handlers see only human-caused (depth-0) facts. `true` opts into automation-caused ones, under the hard cascade cap. |
| `builtAgainst` | Optional `{engineVersion, engineCommit?}` provenance; displayed, never a gate. |

Caps (`packages/contracts/src/plugin/manifest.ts`): `manifest.json` at most `PLUGIN_MANIFEST_ENTRY_MAX_BYTES`, `main.js` and `ui.js` at most `PLUGIN_SCRIPT_ENTRY_MAX_BYTES` each, the zip at most `PLUGIN_BUNDLE_MAX_BYTES`.

---

## Capabilities: the twenty-four things a plugin can ask for

Nothing is ambient. Every host function is gated at the **function**, by name, against the set the user
actually allowed — which can be narrower than what you declared. Feature-detect with
`host.grants.includes("…")` (see the guard idiom below), or catch `PluginCapabilityError` by `.name`.

| Capability | Unlocks | Notes |
| - | - | - |
| `chat.read` | `chat.current()`, `chat.listMessages()`, `chat.getVariables()`, `chat.listCharacters()` | Needed for `current()` even if all you want is the handle. Reads are clamped to what the INSTALLER may see. `listCharacters` is the room's present CHARACTER seats (id/name/avatar) — never humans, never full cards. |
| `chat.variables.write` | `chat.applyVariableOps()` | The room's member-visible plane (macros/CEL/rules read it). Host authority required — flat refusal without it. |
| `chat.quick_reply` | `chat.surfaceQuickReply()` | Host authority required. Always compose-mode. |
| `chat.transform` | `transforms.register()`, `transforms.registerDisplay()`, `macros.register()` | One capability, three seams: prompt (a short deadline, host-only rooms), display (your own screen), and value macros. |
| `worldinfo.read` | `worldInfo.listBooks()`, `worldInfo.listEntries()` | The room's ATTACHED lore, member-gated. A book id that is not attached (or not visible to you) answers `[]` — indistinguishable from an empty book, by design. A separate consent line from the write. |
| `worldinfo.write` | `worldInfo.upsertEntry()` | Host authority → otherwise a confirm card. Attached books only; at most `PLUGIN_LORE_ENTRIES_PER_BOOK_MAX` entries per book per plugin (`packages/contracts/src/plugin/host-v1.ts`). |
| `global_vars` | `variables.get/set/delete()` | The installing user's `{{getglobalvar}}` namespace. |
| `storage.kv` | `storage.get/set/delete/list()` | Your private KV: at most `PLUGIN_KV_MAX_KEYS` keys and `PLUGIN_KV_VALUE_MAX_BYTES` per value (`packages/contracts/src/plugin/host-v1.ts`), per plugin × owner. |
| `notify` | `notifications.post()` | Participants only. At most `AUTOMATION_NOTICE_MESSAGE_MAX` chars, one notice per `AUTOMATION_NOTICE_COOLDOWN_SECONDS` per room (`packages/contracts/src/notifications/index.ts`). The DURABLE channel (contrast `ui.toast`). |
| `ui.surface` | the whole declarative UI plane: `ui.register`, `ui.setState`, `ui.registerCommand`, `ui.toast`, `ui.openDialog` | See "The UI plane" below. Renders only for the installer. |
| `ui.frame` | `ui.registerFrame()` | The escape hatch: your own pixels in an isolated frame. Its consent line names the WebRTC residual out loud. See pocket-arcade. |
| `turn.trigger` | `chat.requestTurn()` | **Spend.** Host authority → otherwise a confirm card. |
| `imagery.generate` | `imagery.generatePicture()` | **Spend.** Host authority → otherwise a confirm card. Same args vocabulary as the automation `generate_image` arm. |
| `assets.read` | `assets.read(assetId)` | Read back one of the installer's OWN CAS assets (e.g. the id `generatePicture` just returned) as base64 + mime. Foreign/absent → `null`, leak-free; owned-but-over-1-MiB → metadata with `dataBase64: null`, never a truncated read. |
| `llm.quiet` | `llm.quiet(prompt, opts?)` | **Spend.** `PLUGIN_QUIET_LLM_PER_HOUR` calls per hour per plugin (`packages/server/src/domain/plugin/substrate/rate-floor.ts`). `opts.schema` = structured output on the `structured` role (see keepsake-camera); `opts.imageAssetIds` attaches your installer's own CAS images for vision-capable models. Writes nothing — you get a string. |
| `databank.ingest` | `databank.ingest({name, text})` | A canon write into the installer's OWN databank. Content-hash deduped; the indexer auto-runs. No host authority — your shelves are yours. |
| `search.query` | `search.documents(queryText, opts?)` | Semantic search over the installer's OWN indexed corpus — including what your `databank.ingest` wrote. Query text may go to your configured hosted embedding provider and cost money. `PLUGIN_SEARCH_QUERY_PER_HOUR` calls per hour per plugin (`packages/server/src/domain/plugin/substrate/rate-floor.ts`); ranked hits, at most `PLUGIN_SEARCH_RESULTS_MAX` per call (`packages/contracts/src/plugin/host-v1.ts`). |
| `character.ingest` | `character.ingest(card)` | Import a V2/V3 card (plain JSON) into the installer's OWN library. Byte-identical re-ingests dedupe (`created: false`). |
| `character.card_state` | `character.setCardData()`, `getCardData()`, `findCardData()` | Your plugin's OWN portable blob on one of the installer's OWN characters (`data.extensions.plugin_<slug>` — host-stamped, unforgeable, survives export→import). `findCardData(values)` finds the distinct blobs on the installer's characters that hold any of up to `PLUGIN_CARD_DATA_FIND_MAX` strings, with one holder each. Imported cards carry blobs too, so treat a match as data, not proof. |
| `events.subscribe` | `events.on(type, handler)` | The closed trigger taxonomy (`messageCommitted`, `chatOpened`, `turnCompleted`, …). Installed plugins only. |
| `plugin_events` | `pubsub.emit()`, `pubsub.on()` | The PRIVATE plane between YOUR OWN plugins: `plugin:<slug>:<name>` channels, installer-scoped, never a domain event, never automation. `PLUGIN_PUBSUB_EMIT_PER_HOUR` emits per hour per plugin (`packages/server/src/domain/plugin/substrate/rate-floor.ts`). See oracle-deck (emit) + scene-chips (listen). |
| `tools.register` | `tools.register()` | Into the one tool registry the model already uses. |
| `net.fetch` | `net.fetch()` | Requires `netHosts`. `PLUGIN_EGRESS_PER_HOUR` calls per hour per plugin (`packages/server/src/domain/plugin/substrate/rate-floor.ts`), the host-call deadline, a `PLUGIN_NET_MAX_BYTES` response cap (`packages/server/src/infra/plugin-host/budgets.ts`), SSRF-guarded, GET/POST. |
| `net.fetch_asset` | `net.fetchAsset()` | Requires `netHosts`. Downloads a validated remote image into your OWN asset storage and returns its id. A separate `PLUGIN_ASSET_EGRESS_PER_HOUR` calls per hour per plugin; shares the allowlist and SSRF guard with `net.fetch`, not its rate budget. |

### The postures — why a call can "succeed" without doing anything

Room-state writes need **host authority** — the installer must host the room the invocation is in. Where
they do not:

- **`worldInfo.upsertEntry`, `chat.requestTurn`, `imagery.generatePicture`** become an **ask**: a card the
  room's host confirms, and your call throws `PluginSuggestedError`. Not a failure — "it became a question".
  Do not retry; retrying only replaces your own pending card.
- **`chat.applyVariableOps` and `chat.surfaceQuickReply`** stay a **flat refusal** — a variable delta is not
  a human-weighable question, and a chip approved after being read is just the chip, delivered late.
- The **library writes** (`databank.ingest`, `character.ingest`, `card_state`) and **`llm.quiet`** need no
  host authority at all — they touch the installer's own things, not room state.

### THE GUARD IDIOM (the one bug every new author writes)

Registrations run at ACTIVATION, and an ungranted host call **throws** — so one unguarded
`host.ui.register(…)` takes your whole plugin down (no tools, no handlers) over a decoration the user simply
did not tick. Every registration in every example sits behind a feature-detect:

```js
if (host.grants.includes("ui.surface")) {
  host.ui.register({ /* … */ });
}
```

Guard at activation, always; feature-detect at USE for capabilities a handler spends (see keepsake-camera);
and when nothing is granted, log ONE clear dormant line so the person can find out why nothing happens.

---

## The realm your code runs in

`orb.host(1)` is the only thing in scope. No `fetch`, no `require`, no `import`, no timers, no `process` —
and **no `Date`**: `new Date()`, `Date.now()`, `Math.random` and `performance.now` all **throw**. Time and
entropy arrive as injected seams (`host.clock.nowEpochMs()`, `host.random.next()`, `host.ids.mint()`), so the
same plugin under the same inputs behaves identically every run — which is what makes plugin behavior
testable. Need a date caption? Arithmetic over epoch ms (see keepsake-camera's `ago()`). The free band also
carries `host.tokens.count(text)` — the host's own token-count estimator, synchronous, no capability, same
answer in both realms (a budgeting heuristic, not the model's tokenizer).

Budgets you cannot see but will meet:

- an invocation has a CPU deadline and a settlement deadline — a handler that never resolves is ended;
- **every HOST CALL rejects after `HOST_FN_DEADLINE_MS`** (`packages/server/src/infra/plugin-host/budgets.ts`), however long the underlying work takes. Design slow calls so
  their real deliverable does not depend on the answer (keepsake-camera is the worked example);
- at most `HOST_CALLS_IN_FLIGHT_MAX` host calls in flight per invocation (same file); invocations on one plugin are serialized;
- the log ring is bounded; flooding it drops lines, it does not error;
- **`PLUGIN_CRASH_DISABLE_THRESHOLD` consecutive crashed invocations auto-disable your plugin** (`packages/server/src/domain/plugin/activation/crash-policy.ts`) and notify the installer.

That last number is the most important one in this document. **A handler must never throw.** Wrap the body,
log the failure, return. A flaky network, a model having a bad minute, a refusal you expected — none are
defects, and all look identical to a crash if you let them escape.

---

## The UI plane (`ui.surface`)

You never touch the DOM. A surface is a **declarative spec** — a tree of house nodes the APP draws, inside a
frame that names your plugin, themed and accessible for free. Registered at activation like everything else:

```js
host.ui.register({ id, anchor, title, tier, spec, onAction });
```

**Anchors** — where a surface may mount:

| Anchor | What it is | Shown in |
| - | - | - |
| `settings` | your panel in the Plugins pane | affinity-tracker |
| `chat-flank` | a widget beside the transcript | affinity-tracker, story-clocks |
| `chat-settings-section` | the room's HOST-controls band (mounts only for the host) | story-clocks |
| `tool-card` | how one of your tools' calls renders (`toolName` links it) | oracle-deck |
| `page` | a full page behind the app's one **Plugin pages** rail entry | oracle-deck, keepsake-camera, card-atlas |
| `dialog` | a house modal, opened only by `host.ui.openDialog` from your own action/command | oracle-deck |
| `message-footer` | one STATIC decoration strip under every committed message — static-only, no bindings, at most `PLUGIN_FOOTER_MAX_NODES` nodes; say one thing quietly | none shipped |

**Tiers** — who computes the tree: `static` (the spec lives server-side; values bind with `{ $state }` to
state you publish via `host.ui.setState`) · `scripted` (your `ui.js` computes whole trees in the browser at
native latency — see below) · `frame` (not this plane at all — `ui.registerFrame`, its own capability).

**Nodes** (the full set is `PLUGIN_NODE_KINDS` in `packages/contracts/src/plugin/ui.ts`): `stack`/`row`/`section`
(layout) · `text`/`badge`/`meter`/`keyValue`/`list`/`image`/`markdown`/`icon` (display; `icon` takes a curated
glyph name) · `textField`/`numberField`/`toggle`/`select`/`slider` (form — values are client-side until an
action submits the whole bag) · `button`/`confirmButton` (actions; `confirmButton` gets the HOUSE confirm
dialog — you cannot draw your own) · `grid`/`masterDetail`/`searchBar`/`tabs` (the browse genre, with `tabs` as a
one-of-N strip — card-atlas is the tour). Bounds: `PLUGIN_SPEC_MAX_BYTES`, `PLUGIN_SPEC_MAX_NODES` and `PLUGIN_SPEC_MAX_DEPTH` per spec (`packages/contracts/src/plugin/ui.ts`); strings capped; no HTML, no CSS, no host chrome — the
impersonation walls are unspellable, not policed.

**Bindings and state.** Any display value may be `{ $state: "path.in.state" }`, resolved against what you
last published. `setState(surfaceId, state)` publishes plugin-wide; `setState(surfaceId, state, chatHandle)`
publishes PER ROOM — pick the scope that matches what the data is about (story-clocks vs keepsake-camera's
album). A bound surface renders NOTHING until its state lands, so publish once at activation if an empty
state is honest. Two BOUND-COLLECTION arms make cardinality data instead of structure: a grid's
`tilesFrom: { $state }` (an array of `{id, title, subtitle?, badge?, assetId?, alt?}`, validated and clamped
at resolve) with one grid-level `tileAction`, and an image's `assetFrom: { $state }`. State-sourced asset ids
pass the same format wall and the same owner-scoped resolve as declared ones — a foreign id paints nothing.
Any node below the root may carry `when: true | false | { $state }` to drop out of the layout: a bound
`when` hides the node only while its path holds `false`, so a missing path shows it (card-atlas hides its
pager on a one-page result). A grid's `empty` line may bind too, so it can say why the grid is empty.

**Commands** (`ui.registerCommand`) ride `/plugin <your-slug> <name> …` and the command palette. Declare typed `args` (string/number/enum/boolean, required?) and the platform collects,
autocompletes and validates them on both surfaces before `onRun` sees the typed `values` bag; the raw `args`
remainder always arrives too. The SDK infers `values` from a literal `args` declaration: a required arg is
present, an enum value narrows to its members, and an undeclared name is a type error. An enum arg must name
its `enumValues`. A static surface's `onAction` receives only the action ids its spec declares, and the
toolchain refuses a `setState` or `openDialog` target that names no registered surface. Optional `group` nests a command inside its attributed placement; optional
`placements` exposes it at most once in each closed target (`composer-action`, `composer-media`, `topbar`) with
a bounded label and curated icon. `topbar` shows one icon button, and the top bar shows nothing for a plugin that places nothing there. **Toasts** (`ui.toast`) are transient, app-stamped with your name, rate-floored
(one per `PLUGIN_TOAST_COOLDOWN_SECONDS` per plugin, `packages/contracts/src/plugin/ui.ts`), and delivered on the round-trip the person just made — durable notices are `notify`.
**Dialogs** open only via `ui.openDialog(id)` of your OWN registered `dialog` surface, only as a round-trip
outcome: spontaneous modals are unspellable.

### The scripted tier (`ui.js`, Tier C)

For surfaces that must THINK between keystrokes (a filter box, local sorting), ship `ui.js`: it runs in a
sandboxed interpreter in the user's browser. `orb.ui(1)` gives you `render(surfaceId, tree)` (publish a whole
tree — same vocabulary), `onEvent(handler)` (receives `{surfaceId, event, values}`, where `event` is
`{type:"action", actionId}` or `{type:"field", name, value}`), the same `log`/`clock`/`random` seams, and
`host.*` — a READ-ONLY-ish relay of the functions in `UI_PROXYABLE_HOST_FUNCTIONS`
(`packages/contracts/src/plugin/host-v1.ts`: `chat.listMessages`, `chat.getVariables`, the `variables` plane and
the `storage` plane including `storage.compareAndSet`), each re-gated server-side per call. No fetch, no writes, no registrations
— effects belong to the server half. The affinity-tracker's `ui.js` is the annotated template, including the
three rules that keep a scripted surface alive (render immediately; never block; batch host calls).

---

## The other seams, each with its worked example

- **Tools** (`tools.register`) — oracle-deck. Your name is prefixed to `plugin_<slug>_<name>`; the returned
  STRING is what the model reads, verbatim; return a JSON document if you also draw a card from it.
  Set `displayName` to the transcript label and include a `summary` string in JSON results for a readable generic card.
  Completed calls replay from the active swipe on later tool-capable turns. Set `replayHistory: false` for transient results.
  Hiding or deleting a card removes its replay without undoing its effects. The history budget trims exchanges with their message row.
  RPG turn-tool display records remain display-only.
- **Prompt transforms** (`transforms.register`) — draft-polish. A short deadline, no I/O, rooms you host. Return the
  rewritten draft string, or `{ abort: "reason" }` to end the turn before any provider call: no later transform runs, and
  you read "your plugin's name stopped this turn: your reason", the reason cut to 200 characters, and anyone else in the
  room reads only that the room's plugin stopped it. A throw, a deadline overrun, a blank string or any other value skips
  the transform and the draft passes on unchanged.
- **Display transforms** (`transforms.registerDisplay`) — draft-polish. Your own screen only, after your
  macros and display regex, before markdown; skip-on-failure.
- **Macros** (`macros.register`) — oracle-deck. A VALUE macro: no arguments, resolved once per turn,
  host-namespaced to `plugin_<slug>_<name>`, degrades to `""`.
- **Events** (`events.on`) — research-familiar, scene-chips, story-clocks. Delivery is pre-filtered to what
  the INSTALLER may see; `chatOpened` is the hydration moment for per-room surfaces.
- **The private event plane** (`pubsub.emit`/`on`) — oracle-deck announces, scene-chips listens. Installer-
  scoped, absence-tolerant, payload-complete (a subscriber has no chat scope).
- **The library writes** — research-familiar (`databank.ingest`), card-atlas (`character.ingest` +
  `card_state` provenance stamps).

## Debouncing is your job

Four capabilities carry separate host-side hourly floors, each a constant in `packages/server/src/domain/plugin/substrate/rate-floor.ts`:
`net.fetch` (`PLUGIN_EGRESS_PER_HOUR`), `net.fetchAsset` (`PLUGIN_ASSET_EGRESS_PER_HOUR`), `llm.quiet`
(`PLUGIN_QUIET_LLM_PER_HOUR`) and `search.query` (`PLUGIN_SEARCH_QUERY_PER_HOUR`). Event delivery has no rate belt. The floors are backstops, not budgets. Every example debounces
differently on purpose: the desk plugin's explicit marker + memory + gap; the tracker's every-Nth counter; the
chips' claimed-before-spent cooldown. Claim a budget BEFORE you spend it — two deliveries can be in flight.

## What plugins cannot do (stated so you do not design around it)

- **No host DOM, ever.** The declarative plane + the frame hatch ARE the UI story.
- **No arbitrary pixels in the vocabulary** — that is what `ui.frame` is for, behind its own consent line
  (and with no network inside; its host calls ride `postMessage`, see pocket-arcade). A surface expressible
  in the vocabulary must ship in the vocabulary.
- **No remote images.** An `image`/tile cover is an asset in the installer's own CAS — a URL is unspellable.
- **No stable room identity in a tool handler** (the handle is per-invocation; key tool state per install).
- **No fetching transform** (a prompt transform's deadline is far shorter than the host-call deadline — structurally incompatible), and no timers anywhere: time-driven
  behavior rides automation rules, not sleeping guests.
- **No cross-plugin or cross-user reach.** Storage, surfaces, channels and stamps are all keyed to you and
  your installer; the pubsub plane reaches only the same installer's plugins.
- **No module system at runtime.** One file per entry; bundle ahead of time.

---

## Where these files live, and why they are not in a top-level `examples/`

The per-user seeder resolves this workspace package and reads only the release-built zip tree. `pnpm build`,
Docker builds, and bare-metal launch preflights materialize that ignored tree before a server starts; the
server does not load TypeScript or the author toolchain. A source change must bump that plugin's manifest
version, and `pnpm check:showcase-release` enforces the input-to-version edge so pristine seeded installs
receive the new bytes through the existing upgrade verb. The public SDK has its own package because external
authors must install the same realm declarations without copying repository files.
