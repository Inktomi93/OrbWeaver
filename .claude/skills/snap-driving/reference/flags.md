# Every snap flag, one line each

`pnpm snap --help` prints the full command contract. This file is a short, manually maintained index
of flags and their purpose. Read the command help for composition rules and exact refusals.

Shape legend: `[@N]` = page/context-targetable (`--click@1`); `[x]` optional value; `<x>` required value.
Exit codes everywhere: `0` clean · `1` red (a finding, a failed assertion, a failed step, a console error)
· `2` refused or tool error (the instrument could not measure — never a product verdict) · `3` misuse (your
argv is wrong; nothing ran; the `ARG ERROR` line names the fix).

## Judge

| Flag | What it does |
| - | - |
| `--design-audit` | the deterministic UI defect scan — the whole ui-audit rule engine over the settled surface |
| `--fail-on <value>` | --design-audit exits 1 at this severity or worse (P0\|P1\|P2\|P3, default P1) |

## Where

| Flag | What it does |
| - | - |
| `--band <value>` | with --stage-down, release only that band of your own stages; refuses a band with a live session |
| `--base <value>` | an already-running origin (a private stack, a stage you booted) |
| `--cold-start` | bounded cold bootstrap on the captured document; waits for the normal readiness marker |
| `--base-credentials-env <value>` | ENV_NAME holding user:password — answer the --base origin's basic auth without credentials in argv |
| `--debug-token <value>` | seed orb:debug-token before navigation for token-gated development routes |
| `--dirty` | stage the working tree instead of a commit (implies --isolated) |
| `--file <value>` | render a local HTML file (a committed mock) instead of a dev-stack route |
| `--fixture-base <value>` | the multi-user fixture stack's vite origin (env fallback) |
| `--fixture-server <value>` | the multi-user fixture stack's server origin (env fallback) |
| `--force` | confirmation half of --stage-down --stage-owner and --session-close on a foreign live session |
| `--fresh` | rebuild the isolated stage instead of reusing the warm one (implies --isolated) |
| `--isolated` | boot/reuse snap's isolated stage: a detached worktree served on an offset port pair |
| `--local-storage <value>` | key=json — seed localStorage before navigation (the FIRST = splits; the value is JSON) |
| `--ref <value>` | pin the isolated stage to a commit (implies --isolated; survives a merge train) |
| `--stage-auth <value>` | the stage's sign-in mode: single-user (default, a dev-db copy) or local (empty data, seeded owner+member for --contexts/--as; implies --isolated) |
| `--stage-db <value>` | clone a database file (and its -wal/-shm and the assets/ beside its db/) into a rebuilt stage instead of the dev db; implies --isolated and --fresh |
| `--stage-down` | tear down the stages your session owns |
| `--stage-owner <value>` | names the checkout for a checkout-wide or cross-checkout --stage-down |
| `--stage-status` | the shared stage-band table: owner, checkout, ref, age, sessions, db provenance |
| `--stage-sweep` | reap stages idle past the TTL and prune orphan dirs |
| `--stage-wait <value>` | queue for a stage for up to <min> minutes when none can be had; a detached waiter boots it in order and the wait survives this process |
| `--visitor` | send relay headers so a loopback stack serves a signed-out visitor, not its owner |
| `--wait <value>` | after app readiness, require this selector to become visible before anything else runs |

## Reach

| Flag | What it does |
| - | - |
| `--as <value>` | one named fixture user |
| `--checkpoint` | reset `__orb` evidence after readiness; scope console verdicts to actions |
| `--click [@N] <value>` | real Playwright click (actionability-checked); flakes on virtualized list rows |
| `--context-tab [@N] <value>` | switch the context panel's tab |
| `--contexts <value>` | N isolated fixture users in separate contexts (one-direction comparison) |
| `--dom-click [@N] <value>` | in-page el.click(), bypasses actionability — the click for virtualized/composite rows |
| `--drop-files [@N] <value>` | `selector=path[,path]` — dispatch dragenter/dragover/drop with a real DataTransfer |
| `--every <value>` | ms — the tick interval for --watch |
| `--fill [@N] <value>` | selector=value — type into a field; the selector may be an engine form |
| `--fill-env [@N] <value>` | selector=ENV_NAME — type a private value read from the environment, never from argv |
| `--force-click [@N] <value>` | hover-then-forced pointer click for hover-revealed/overlaid controls |
| `--goto [@N] <value>` | SPA navigation through `__orb.nav` — a bare rail section id, `config:<group>[.<sub>[.<setting>]]`, or `modal:<slot>` |
| `--hover [@N] <value>` | synthetic hover (loses :hover on any list re-render) |
| `--idle` | bounded network-idle settle instead of the default fixed mount settle |
| `--key [@N] <value>` | Key or selector=Key — the bare form walks focus without re-focusing; the selector form focuses then presses |
| `--long-press [@N] <value>` | selector=ms — hold a touch on the selector for ms, then lift; needs --mobile like --tap |
| `--open-character [@N] <value>` | Characters section + select by id or name |
| `--open-chat [@N] <value>` | open a room by id, exact title, latest, or current |
| `--pages <value>` | N tabs in ONE browser context (shared cookies, independent DOM) |
| `--panel [@N] <value>` | name=mode — drive one shell pane's layout mode (also the docked <-> collapsed FLIP) |
| `--panels <value>` | a named pane configuration in one flag (composes over --panel) |
| `--pause [@N] <value>` | an ordered pause in the tape (not a measurement window) |
| `--scenario <value>` | sequential checkpoints in ONE browser lifetime (json file or a named preset) |
| `--scenario-summary` | one CHECKPOINT name PASS/FAIL line per checkpoint (pair with --json) |
| `--soft-keyboard [@N] <value>` | px — open an iOS-shaped on-screen keyboard that shrinks visualViewport by px (0 closes); needs --mobile like --tap |
| `--stream-settle <value>` | fixed post-drive settle for a streaming surface |
| `--swipe [@N] <value>` | selector=dy — a dispatched touch drag that scrolls a touch scroller dy px; needs --mobile like --tap |
| `--swipe-at [@N] <value>` | x,y=dx,dy — a touch drag that starts at viewport pixels x,y and scrolls dx,dy px; needs --mobile like --tap |
| `--swipe-x [@N] <value>` | selector=dx — a dispatched horizontal touch drag; positive dx drags the finger left; needs --mobile like --tap |
| `--tap [@N] <value>` | a REAL touch tap without mouseover; use --mobile at session boot or another touch device |
| `--tap-at [@N] <value>` | x,y — a touch tap at viewport pixels; needs --mobile like --tap |
| `--upload [@N] <value>` | `selector=path[,path]` — choose file(s) through an input or a trigger's filechooser |
| `--wait-for [@N] <value>` | selector or text=phrase — wait for a selector to become visible, or for rendered text |
| `--watch <value>` | per-tick screenshot and re-run of every --eval over a total window (page 0 only) |
| `--wheel [@N] <value>` | selector=dy — one ordered wheel input |
| `--wheel-at [@N] <value>` | x,y=dy — one wheel input over viewport pixels x,y, with no hover and nothing scrolled into view first |
| `--wheel-burst [@N] <value>` | selector=dy:count — repeated wheel inputs with a 30ms tick |

## Look

| Flag | What it does |
| - | - |
| `--aria [@N] [selector]` | the ARIA tree (Playwright's ariaSnapshot) — the oracle for accessible-name questions |
| `--aria-boxes` | annotate each --aria/--text node with its rendered box |
| `--aria-depth <value>` | cap the --aria/--text tree depth |
| `--atlas` | with --map: print the whole SPA destination atlas (default is one line — the atlas is global, not this surface) |
| `--cascade [@N] <value>` | selector=property — Chromium's computed value plus the Active/Overloaded declarations (not with --lighthouse) |
| `--contrast [@N] <value>` | rendered WCAG contrast of that element's text vs its effective backdrop (in-viewport only) |
| `--contrast-edge [@N] <value>` | WCAG 1.4.11 border check: each painted side's ink vs the surface just outside it, at 3:1 |
| `--contrast-pixel` | force the framebuffer sample instead of the CSS resolve (requires --contrast) |
| `--diagnostics <value>` | print deduped structured browser diagnostics |
| `--eval [@N] <value>` | any in-page JS to JSON (repeatable, IN the tape); pass a bare arrow with no trailing () |
| `--eval-budget <value>` | how long a session call's `--eval` may wait on the page (a generation runs 15-60s; a value past Node's timer maximum is refused, never clamped); undeclared keeps the call floor, so a hung eval still dies there |
| `--include-hidden` | widen --map/CSS/counts to attached hidden/inert DOM |
| `--map [@N] [selector]` | the global SPA destination atlas plus the rendered surface map — run this first on any surface |
| `--no-deadcss` | skip the dead-class / empty-rule scan (on by default and red on findings) |
| `--strict-console` | console warnings go red too (errors are always red) |
| `--text [@N] [selector]` | same as --aria but drops the primary PNG |

## Assert

| Flag | What it does |
| - | - |
| `--expect-count [@N] <value>` | selector=N — exactly N rendered matches (virtualized lists count mounted rows) |
| `--expect-focus [@N] <value>` | the active element matches (pair with bare --key Tab walks) |
| `--expect-named-wait [@N] <value>` | skeleton bars may stand only beside a named wait (a live region's words, or the subject's name) |
| `--expect-no-overflow [@N] [selector]` | scroll bounds fit client bounds and no descendant box exits the clip |
| `--expect-text [@N] <value>` | selector=text — rendered text contains the value |
| `--expect-url [@N] <value>` | the final browser URL (only ever / or /login here) |
| `--expect-visible [@N] <value>` | a rendered, visible element exists |

## Environment

| Flag | What it does |
| - | - |
| `--appearance <value>` | deep-merge appearance keys over the real settings response; nothing is written |
| `--appearance-preset <value>` | a curated appearance profile |
| `--cpu-throttle <value>` | CDP CPU throttle applied before navigation (4 = the standard load-test throttle) |
| `--dark` | emulate the OS colour-scheme media query: dark |
| `--desktop` | explicit default desktop viewport (1280x800) |
| `--full-motion` | render with the app's own reduce-motion setting OFF |
| `--light` | emulate the OS colour-scheme media query: light |
| `--matrix` | rated pairwise appearance-invariant matrix (requires --isolated/--dirty/--ref) |
| `--media [@N] <value>` | print or screen — switch the live page's CSS media type; it holds until the next --media |
| `--mobile` | iPhone 14 Pro Max emulation: touch, pointer:coarse, DPR 3 (compose with --viewport for a coarse WxH) |
| `--network <value>` | DevTools network preset applied before navigation |
| `--reduced-motion` | emulate the OS prefers-reduced-motion media query (not the app's own setting) |
| `--resize <value>` | WxH — resize the live page's viewport without a reload; swap W and H to rotate |
| `--text-size <value>` | n — the browser's default text size at n times the engine default, on every page before it navigates (2 = enlarged text) |
| `--theme <value>` | render as if that theme were selected; none = no selection |
| `--viewport <value>` | explicit WxH viewport (default 1280x800); under --mobile it WINDOWS the device, keeping touch/DPR/UA |
| `--vision <value>` | CDP colour-vision emulation on every page (protanopia, deuteranopia, tritanopia, achromatopsia, blurredVision, reducedContrast) |
| `--wide` | 1920x1080 viewport |

## Measure

| Flag | What it does |
| - | - |
| `--boot-trace` | Chromium tracing from before navigation; requires positive LCP and all six DevTools insight families |
| `--cpu-profile` | V8 sampling profile across the post-navigation tape; run it separately from --perf/--motion |
| `--filmstrip` | labelled PNG contact sheet from before the tape through settle, one per page/context |
| `--heap [@N] <value>` | force GC and capture the settled page's V8 heap plus parsed sidecar |
| `--heap-compare [@N] <value>` | left=right — growth/detached findings between two heap labels or snapshot paths (diagnostic, never a budget gate) |
| `--heap-retainers [@N] <value>` | snapshot=selector — retaining paths, dominators and outgoing edges for a snapshot node |
| `--lighthouse <value>` | Lighthouse (accessibility + best-practices + seo) on this run's settled page; not with --cascade |
| `--lighthouse-mode <value>` | default snapshot audits the page as your tape left it; navigation reloads first and loses the drive |
| `--motion [selector]` | one motion window: LoAF, CLS, compositor-dirty animations, dropped frames |
| `--motion-goto <value>` | one motion window around a --goto target: the trace opens first, then the navigation runs inside it |
| `--motion-no-throttle` | disable the --motion CPU throttle (drop rates stay advisory only off a hardware rate posture) |
| `--motion-window <value>` | --motion window length in ms (default 2500) |
| `--perf` | per-step LoAF/long-task attribution, input delay, rAF gaps and CLS over the action tape |
| `--perf-cycles <value>` | repeat the whole tape N times with stable step indexes (jank that repeats) |
| `--react-profile` | read-only React dev-renderer hook installed before mount (session-level: put it on the boot call) |
| `--request-body <value>` | one matching JSON response body, retained whole up to 256 KiB (implies --requests) |
| `--requests [value]` | the ordered request log from the 4096-entry ring (an argument narrows PRINTED rows only) |

## Pixels

| Flag | What it does |
| - | - |
| `--baseline` | save a visual baseline (mutually exclusive with --diff) |
| `--crop <value>` | a bounded region (its path prints as crop= on the RESULT line — not a no-op) |
| `--diff` | compare against a saved visual baseline (mutually exclusive with --baseline) |
| `--full` | the whole scrollable page, not just the viewport |
| `--json` | write the machine-readable run manifest (the lossless console) |
| `--mask <value>` | pink-overlay a volatile region so it cannot churn --diff (repeatable) |
| `--no-failure-evidence` | skip the Playwright trace a red run retains under reports/traces/ |
| `--no-shot` | skip the primary PNG (the cheap evidence path with --text/--eval/--watch) |
| `--out <value>` | name the run's published artifacts |
| `--probe` | deterministic pixels: seeded probe mode, animations floored from first paint |
| `--scale <value>` | image pixels per CSS pixel (default css halves the token cost) |
| `--shot-of <value>` | capture one element, auto-cropped — the cheapest pixel case |

## Stateful sessions

| Flag | What it does |
| - | - |
| `--session <value>` | boot or drive a named daemon-held browser session |
| `--session-close <value>` | close a live session (--force for a foreign live one) or reap a dead one |
| `--session-export <value>` | copy console/page-error/request rings and retained trace/HAR into this run's slot |
| `--session-status [name]` | every session of this repo: owner, pid, live/dead, idle, binding, endpoint |
| `--session-sweep` | reap dead + idle-past-TTL sessions and orphan registry entries |
| `--session-ttl <value>` | boot only: idle TTL in minutes (default 30) |
| `--vnc` | boot only: watch the daemon's browser |

## Maintainers only

| Flag | What it does |
| - | - |
| `--help` | print the contract and exit 0 |
| `--materialize-devtools-assets` | regenerate the pinned DevTools cascade SDK closure (networked; never in a normal run) |
| `-h` | print the contract and exit 0 |

## Read back (browser-free — parsed outside the flag registry, see this file's header)

| Flag | What it does |
| - | - |
| `[route]` positional | the app route to load — not a flag; the browser URL only ever settles at `/` or `/login`; `/$section` is a deep-link alias that redirects to `/` before render |
| `--report <run.json path\|run-id\|latest>` | replay one immutable run index (`lib/run-report-query.ts` intercepts this before the flag registry) |
| `--reports` | list every indexed run across registered worktrees |

## Updating this index

Update this file with any change to the Snap command contract.
