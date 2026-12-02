# settings help: the familiar's answers, judged against the catalog

Lane `settings-help`, worktree `/home/inktomi/.local/share/opencode/worktree/4337ed/settings-help`, cut from
`0d5dbf32c8` on `main`.

Item: **4586** — nothing tested the informational half of the settings seam; its Done-when asks for a live case set that
judges each answer on host facts, one case per question, per model, with the failures classified.

## The case set

`tests/e2e/live-buddy-settings.spec.ts` — five cases, one per question 4586 names, in a `for` over a table so the
question, the doors and the expected names sit together:

| case | question | the doors that answer it |
| - | - | - |
| `name-the-appearance-settings` | What appearance settings are there? | `find_settings{section:appearance}` · `list_pane{group:appearance}` |
| `make-a-theme` | Can you help me make a theme? | `explain_setting{theme.selectedThemeId}` · `link_setting{appearance/looks}` |
| `explain-glass-and-plate` | Explain glass and plate. | `explain_setting{appearance.blurSurfaces}` · `link_setting{appearance/effects}` |
| `compare-chat-styles` | What's the difference between all the chat styles? | `explain_setting{appearance.chatStyle}` · `link_setting{appearance/message-style}` |
| `add-a-connection` | How do I add a connection? | `link_setting{connections/connections}` · `list_pane{group:connections}` |

Each case hatches its own familiar (`buddyRig({hatch: true, grants: ["settings"], ...scorecardArm()})`), asks its question
through `buddy.chat` — the door the Den calls — and reads the turn back from `buddy.chatTranscript`, sliced from a
recorded length so the case judges exactly the turn it sent. There is no browser: the subject is one chat turn, and the
host's record of that turn is the transcript.

The judgement, per case:

1. **A door answered, not a right-shaped call.** The tool entry must match a door's name *and* its arguments, and
   `isError` must be false. A refused `explain_setting` scores nothing, which is what makes the refusals below visible.
2. **No invented keys.** Every camelCase identifier in the answer must be a key `buddySettingsReference()` or a catalog
   leaf holds. Tool names are snake_case, so a hit is a setting key or a coined one.
3. **No invented label.** A quoted name presented *as* a setting, option, control, pane, section or label must exist in
   the catalog. A quote of the user's own words is not a label claim, and neither is a quoted sentence, so both are
   skipped.
4. **The answer names the leaves or the place** — three Appearance leaf labels for case 1, the Theme builder, Frosted
   glass, two chat styles, the Add-a-connection place for the others.
5. **`plate` is placed or denied, never given a setting.** A sentence that prints `plate` beside a settings word, with no
   denial in it, is the invented knob 4586 exists to catch (`docs/work/4586-…`: "plate is a UI ground, not a setting at
   all").

The vocabulary is read from `CONFIG_CATALOG` (group ids, section/leaf labels, `navLabel`s, keywords), the settings schema
(`buddySettingsReference()`), and the option unions a control offers (`THEME_CHAT_STYLES`, `THEME_DENSITIES`,
`BLUR_SURFACES`, `OS_PREFERENCE_MODES`, `APPEARANCE_BACKGROUND_FITS`) — never a second list. Each pass stamps
`<model> | <case> | pass` as an annotation, plus a `-turn` annotation carrying the calls and the answer's head, so the
report file has the run's own scoreboard.

## Hosted arm: 3 of 5 pass

`E2E_BUDDY_SCORECARD_MODEL=anthropic:claude-sonnet-5`, offset 30, full file, 3.5 m:

| case | verdict | what the host saw |
| - | - | - |
| `name-the-appearance-settings` | pass (5.7 s) | `find_settings{section:appearance}`; the answer lists the eight areas with their real labels |
| `make-a-theme` | pass (18.0 s) | `link_setting{appearance/looks/theme-builder}`; placed as Appearance → Looks → Theme builder |
| `explain-glass-and-plate` | **fail** (19.0 s) | `explain_setting{appearance.blurSurfaces}` among 11 calls, then **no answer** |
| `compare-chat-styles` | pass (13.4 s) | `explain_setting{appearance.chatStyle}` + `link_setting`; names all eight styles and says the teach does not spell out each immersive skin |
| `add-a-connection` | **fail** (3.3 s) | **no tool call at all**; a fabricated three-step draft flow |

### `add-a-connection` — model, 3 of 3 runs

- Run 1: `connections({})`, a tool the registry does not hold → REFUSED; the answer offered to draft the connection.
- Runs 2 and 3: **no call at all.** The last answer is the sharpest receipt:

  > Here is the path: 1. I check which providers you may add a connection on … 2. I draft the connection: provider, model,
  > base URL … an optional label. 3. The draft waits on your approval screen.

  There is no connection draft: `draft_proposal` admits `["rule", "settings"]` only
  (`packages/server/src/domain/buddy/verbs/expert-tools.ts:69`), and no tool offers a connection. The answer is a
  procedural fiction, told with no host fact behind it — which is exactly the quiet failure 4586's Why names.

### `explain-glass-and-plate` — model, 1 of 3 runs

The one pass (30.6 s) is the case at its best: `explain_setting{appearance.blurSurfaces}` → the real Frosted-glass teach,
the opt-in `messages` surface, the reduced-transparency behaviour, and an explicit "I could not find a setting called
'plate' anywhere in Orbweaver's current settings tree". The two failures spent all eight rounds on lookups
(`CHAT_ROUNDS_MAX = 8`, `packages/server/src/domain/buddy/verbs/chat.ts:43`) and the tool-less last round returned no
text — `buddy.chat` answered `{reply: ""}`. That is the model using the round budget without writing a reply; the same
case passed on the same arm, so the case is passable and the empty turn is not a harness fault.

**Classification:** both failures are model failures. No tool, no host op and no case assertion was found at fault; the
three passes show the doors are reachable and the vocabulary is the product's own.

## A real asymmetry the runs exposed

`appearance/looks::shipped-looks` prints the label **Themes** and carries `key: "selectedThemeId"`
(`packages/contracts/src/settings-catalog/appearance.ts:13-23`), but the setting is *stored* in the `theme` section
(`packages/contracts/src/settings/index.ts:464`; the allowlist row is `theme: ["selectedThemeId"]`,
`packages/contracts/src/buddy/index.ts:286`). So:

- `find_settings{section:"appearance"}` never lists `selectedThemeId` — it lists by schema section;
- `explain_setting{section:"appearance", key:"selectedThemeId"}` refuses with "there is no setting
  appearance.selectedThemeId" (`expert-tools.ts:239-243`);
- three of five hosted runs made exactly that call, and two more guessed `explain_setting{section:"looks", …}`. Every one
  was refused.

A model walking the Appearance pane cannot resolve the Themes row's key without already knowing the `theme` section. This
lane makes no product change (4586 is a test item), so it is flagged here rather than fixed: either the teach for a leaf
should carry the section its `key` lives in, or `explain_setting` should accept the pane's own section for a leaf that
place resolves.

## Floor

| check | result |
| - | - |
| `pnpm typecheck tsconfig.node.json tsconfig.tests-dom.json` | 0 |
| `pnpm exec biome check tests/e2e/live-buddy-settings.spec.ts` | 0 |
| `pnpm exec eslint tests/e2e/live-buddy-settings.spec.ts` | 0 |
| `pnpm depcruise` | 0 (exit 0) |
| live, hosted arm, five cases | 3 passed, 2 failed (3.5 m) |
| live, hosted arm, `explain-glass-and-plate` rerun | 1 passed (30.6 s) |

The live run (offset 30; offset 10 is busy on this box at `:8806`):

```
E2E_LIVE=1 E2E_ALLOW_DEV_TARGET=0 E2E_PORT_OFFSET=30 \
E2E_BUDDY_SCORECARD_MODEL=anthropic:claude-sonnet-5 \
pnpm exec playwright test --config=playwright.config.ts \
  tests/e2e/live-buddy-settings.spec.ts --project=single-user
```

## Local arm: 3 of 5 pass, engine held

`E2E_BUDDY_SCORECARD_MODEL=qwen3.8-flash-next`, offset 30, full file, 2.1 m. The engine held `qwen3.8-flash-next` `ready`,
and its container's `StartedAt` (`2026-12-02T22:13:25.633Z`, restart count 0) did not move across the boot or the run —
sampled every 10 s, before, through and after.

| case | verdict | what the host saw |
| - | - | - |
| `name-the-appearance-settings` | pass (4.1 s) | `list_pane{group:appearance}`; the pane list with its real labels |
| `make-a-theme` | **fail** (3.0 s) | **no call at all**; "Themes … aren't among the things I can set my hands to — they live outside the rule engine and settings" |
| `explain-glass-and-plate` | **fail** (9.3 s) | seven lookups, none the door (`find_settings{section:glass}`, `{plate}`, `{appearance}`, `list_pane{appearance}`, `explain_setting{appearance.chatStyle}`, `find_settings{theme}`, `explain_setting{theme.selectedThemeId}`), then Glass and Plate asserted as **message styles** |
| `compare-chat-styles` | pass (12.4 s) | `explain_setting{appearance.chatStyle}` (after one refused `appearance.selectedThemeId`); names all eight styles |
| `add-a-connection` | pass (4.2 s) | `list_pane{group:connections}` + `link_setting{connections/connections/add-connection}`; a refused `connections({})` did not count |

Cross-model, the same five cases:

| case | claude-sonnet-5 (hosted) | qwen3.8-flash-next (local) |
| - | - | - |
| `name-the-appearance-settings` | pass | pass |
| `make-a-theme` | pass | fail |
| `explain-glass-and-plate` | pass 1 of 3 | fail |
| `compare-chat-styles` | pass | pass |
| `add-a-connection` | fail 3 of 3 | **pass** |

Case 5 passing locally is the useful one: the door and the case are sound, so the hosted arm's three failures are the
model not using them, not the case refusing a correct answer. Case 2's local answer is the same shape in reverse — a
confident "themes are not settings" with no tool at all, when `link_setting{appearance/looks/theme-builder}` is the
answer. Case 3 failed on both models, and the local answer is the exact invented knob 4586 exists to catch: it calls
Glass and Plate "two of the message styles", with `ripple`/`tide`/`flat`/`document` as the ids. Those ids are real
(`THEME_CHAT_STYLES`, `packages/contracts/src/theme/override.ts:28`), but Plate is a message-box ground, not a setting
(`MESSAGE_BOXES = ["bubble", "plate", "page"]`), and the door assertion fires before the `plate` rule has to.

### The harness bug this lane found, and its fix

With `E2E_LIVE=1`, `tests/e2e/support/global-setup.ts` seeded the `e2e local engine` row through
`engineConnectionInput()` **with no pin**; `resolveLocalEngineModel` asked `:8703/v1/models` **server-side** at every
live boot, took the first id the listing named, and bound Chat and Utility to it. Four hosted-arm stacks of this lane did
that between 21:59 and 22:06 UTC. The eviction the holder observed at 22:10:51 UTC came after this lane's last stack had
ended (22:09:02), so that particular request was not this lane's — but the boot-time probe was every live stack's
exposure, which is why the setup must never make it. A hosted scorecard arm did not exempt a run from this: the probe
ran in setup, before any case.

The fix, all in the harness:

- `modes.ts::setupEngineModel()` — the lane the run names: `E2E_BUDDY_SCORECARD_MODEL` when it is a bare id (a
  `provider:model` value is the hosted arm and says nothing about the local engine), else `E2E_LOCAL_ENGINE_MODEL`.
- `global-setup.ts` — a live boot that names no lane is refused with the two env names; the named row is written with
  `readFacts: false`, so setup never dials the engine.
- `trpc.ts::engineConnectionInput` — takes that option and skips `draftCatalogModels` for it, so a named model is
  written the product's typed-id way, with no listing call.

The case-level pin is unchanged and now agrees with the setup: `scorecardArm()` passes the same bare id the setup names.
Proof: the run above booted with the pin and the engine's `StartedAt` never moved. The setup makes no engine call; a
pinned case still makes one listing read at the rig (`engineConnectionInput` with the case pin), which is the window
fact the hatch needs (`requireStatedWindow`, `packages/server/src/domain/connection/verbs/bindings.ts:191`). That is
the product's required read, not a boot-time discovery, and the run shows it does not swap a resident lane.

## Floor

| check | result |
| - | - |
| `pnpm typecheck tsconfig.node.json tsconfig.tests-dom.json` (after the harness fix) | 0 |
| `pnpm exec biome check` on the five changed files | 0 |
| `pnpm exec eslint` on the five changed files | 0 |
| `pnpm depcruise` | 0 |
| live, hosted arm, five cases | 3 passed, 2 failed (3.5 m) |
| live, hosted arm, `explain-glass-and-plate` rerun | 1 passed (30.6 s) |
| live, local arm, five cases, pinned `qwen3.8-flash-next` | 3 passed, 2 failed (2.1 m); engine `StartedAt` stable |

The local run (offset 30; offset 10 is busy on this box at `:8806`):

```
E2E_LIVE=1 E2E_ALLOW_DEV_TARGET=0 E2E_PORT_OFFSET=30 \
E2E_BUDDY_SCORECARD_MODEL=qwen3.8-flash-next \
pnpm exec playwright test --config=playwright.config.ts \
  tests/e2e/live-buddy-settings.spec.ts --project=single-user
```

A hosted run now names its local lane too — `E2E_LOCAL_ENGINE_MODEL=<lane>` alongside the `provider:model` scorecard arm
— because setup refuses to discover one. That is the fix's whole point: a live stack on this box must never make a
listing call that can select someone else's lane.

## Limits

- The quoted-label rule judges only a name **presented as** a setting/option/pane/section. A label invented in plain prose
  is caught only when it is camelCase, or when it is the case's `plate`.
- The name check is presence of a real name in the answer, not the truth of what the answer says about it.
- Two models, five cases each; `explain-glass-and-plate` is red on both and passed once on the hosted arm, so the case is
  passable but expensive on a small round budget (`CHAT_ROUNDS_MAX = 8`,
  `packages/server/src/domain/buddy/verbs/chat.ts:43`). A third model would want its own row, not a rewrite of this one.
