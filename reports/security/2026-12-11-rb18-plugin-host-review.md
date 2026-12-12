# rb18 plugin-host error classification: security review

Commit `70c48f75c8` on `wt/agent-ae6fc1a7bcee8592a`, plugin-host part only:
`packages/server/src/infra/plugin-host`, `packages/server/src/domain/plugin`,
`packages/contracts/src/plugin` and `tests/server`. Review only. No production code changed. Two
reverts were planted in the lane worktree and then removed with Edit, and one scratch probe test
was run and deleted. `git status --short` is clean afterwards. The probe is archived at
`/tmp/claude-1000/s/543703579903/scratchpad/rb18-review-probe.int.test.ts`.

**Overall: CONFIRMED.** A guest cannot reach any host-owned failure class, field or name. There are
two Low findings. F1: the `host-deadline` arm and the new `hostDeadline` wire field have no
production producer, so a real deadline still logs as `guest-error`, and the first clause of P3
holds only for a hand-built instance. F2: the classifier still reads a message prefix that the
guest controls. Neither finding moves strikes or stored state.

Assumption the verdict rests on: the WASM (QuickJS) sandbox holds. Guest code cannot create
host-realm objects, and host code never rethrows a guest-realm value as a host `Error`. The
`marshal.ts` header hands a guest exception back as a handle (`GuestCallFailure`), never as a new
host error.

## Survey

| Item | CodeGraph | ast-grep |
| - | - | - |
| `fromRpcError` | callers: 6 (`handleResponse`, `handleRuntimeEnded`, `handleRuntimeCrash`, `callSync`, the worker-runtime bridge-result arm) | — |
| `rpcError` | callers: 11 (broker-entry `handleCommand`, `failRuntime`, `handleWorkerCommandResponse`; worker-runtime command rejection; watchdog; process-runtime `handleBridge`, `sendBridgeResult`) | — |
| `isInvocationEnded` | impact: 15 symbols (`commandWithAuthority`, `runTransient`, `invokeWithLease`, `buildAutomationPlugin`, ...) | — |
| `invokeFailureKind` | callers: 0. This is a CodeGraph miss: `rg` finds `createActivate` in `activate.ts` | — |
| Name and message matches | — | `$E.name === $S` and `$E.message.startsWith($S)` over plugin-host, domain/plugin and contracts/plugin: 143 `ts` files, 0 `tsx` files (none exist there). Remaining wire-name matches: `fromRpcError` (ended), `answerRefusal` (broker-entry), `handleResponse` (host-unavailable), plus `rg` hits for `refusal?.name` in `parseCommandResponse` and `error?.name` in worker-runtime `recordRefusal`. All of them read an `RpcError` that host code built. |

## P1: host-owned failures are classes. Confirmed, with F1.

- `PluginInvocationEndedError` (`process-protocol.ts`) is minted by `invocationEnded` (port.ts) and
  by the `BrokerClient` backstop (process-runtime). `fromRpcError` decodes it once, from the wire
  name. Every parent-side path that can carry an ended error goes through that decode or mints the
  class: `handleResponse`, `handleRuntimeEnded` (`owedRefusal`), `handleRuntimeCrash`, and the
  backstop. So `isInvocationEnded` by class matches what the old name test matched.
- I planted a revert that removes the ended arm from `fromRpcError`. `host-error-wire.test.ts`
  ("an ended invocation keeps its class") went red, and so did 4 snippet cases in
  `stuck-worker.int.test.ts`. The snippet catch in `createPluginHost` depends on the decode.
- `RpcError.hostDeadline` is set only by `rpcError` on `instanceof PluginHostDeadlineError`.
  `parseHostDeadline` validates it, and `fromRpcError` decodes it. This is correct, but nothing in
  production produces it (F1).
- `isHostUnavailable` is a new port op. It is declared in `contract/port.ts` and `service.ts`,
  returned from `createPluginHost`, and passed by `createActivate`. In practice it never answers
  true at the classifier (Info below).

## P2: a guest cannot reach any of these. Confirmed, with F2.

Every path a guest value takes:

- **Invoke** (`runInSlot`, port.ts): a non-ended failure is rethrown as
  `new Error(outcome.error.message)`. The guest's `name` and all its other fields are dropped. The
  `ended` and `cancelled` flags are set only by `Sandbox` host code (`endInvocation`,
  `endParkedInvocation`, `runToSettlement`'s interrupt check), never from the guest's value.
- **Activation** (`createInstance`): the failure returns as data (`{ ok: false, error: message }`),
  never as an `RpcError`. `activationEnded` in broker-entry reads `ended`, which only the Worker's
  host code sets.
- **Snippet**: `errorName` crosses as data inside the result value, never as an `RpcError`.
- **Bridge calls**: guest arguments cross as data. The parent's failures are host errors, and they
  flow back to the guest, not into classification.
- **Serialization**: the guest's value is dumped from QuickJS to plain data (`errorOf` and
  `readOutcome` in sandbox.ts). Guest getters run in the guest realm, under its CPU window, and
  produce only primitives. No host prototype can be reached, so no `instanceof` check can pass.
  - Worker to broker uses structured clone of an `RpcError` that is already flat.
  - Broker to parent uses JSON frames. Guest data sits only under `value` or `args`, and its
    reserved `$orb` keys are escaped. A `__proto__` key becomes an own data property under both
    `JSON.parse` and `Object.fromEntries`.
  - A malformed `hostDeadline` or `code` makes `parseRpcError` refuse the whole frame. A guest cannot
    place either field, so it cannot use this to drop the broker connection.

**Dynamic probe.** A real `createServerHarness` was started with `pluginSpawn: spawn`, so the run
used a real broker and Worker. The probe installed one plugin per spoof, sent 3 calls each through
`invokeUiCommand`, and then read the `plugin: failure` lines and the plugin's status:

| Spoof thrown by the handler | Logged kind | Status after 3 calls |
| - | - | - |
| Error renamed `PluginHostDeadlineError`, with `hostFunction`, `deadlineMs` and `hostDeadline` set | guest-error | errored (struck) |
| Plain object `{ name: "PluginInvocationEnded", hostDeadline, code }` | guest-error | errored |
| Error renamed `PluginHostUnavailable`, with `code: "channel_full"` | guest-error | errored |
| `name` defined as a getter returning `PluginHostDeadlineError` | guest-error | errored |
| `Object.create(Error.prototype, { name: "PluginInvocationEnded", ... })` | guest-error | errored |
| `new Error("plugin broker: spoofed host loss")` | **broker-unavailable** | errored |

The same probe was also run against the planted old name match in `failure-log.ts`. Every name spoof
still logged `guest-error`. The spoof described in the brief was therefore never reachable through
the production invoke path, because `runInSlot` already dropped the name. The commit hardens an
unreachable path: correct, but it closed no live hole.

## P3: failure-log classification. Partly refuted (F1).

- I planted the old name match in `invokeFailureKind`. `failure-kind.test.ts` "a guest error that
  names itself a host deadline is a guest error" went red: expected `guest-error`, received
  `host-deadline`. After the restore it is green. The red-first claim holds.
- "A real deadline classifies as a deadline" holds only for a `PluginHostDeadlineError` that the
  test builds by hand. In production it does not hold (F1).

## P4: no stored or user-visible state moves. Confirmed.

- `invokeFailureKind` feeds only `pluginFailureLine`. That is a server-log line through
  `logFailure` and `writeServerLog`. `guest-error`, `host-deadline` and `broker-unavailable` all
  log at warn; only the kinds in `ERROR_KINDS` log at error. No row is written and no migration is
  involved.
- The crash policy (`recordCrash` in `createActivate`) does not read the kind. It is gated on
  `isHostAdmissionRefusal` (`instanceof DomainConflictError`, unchanged) and `excusedCancel`
  (`isInvocationEnded`). The refusal swap in `commandWithAuthority` also uses `isInvocationEnded`.
  Both match what they matched before (see P1). The probe shows every spoof still struck to
  auto-disable.

## Findings

### F1. Low. The host-deadline arm and the `hostDeadline` wire field have no production producer.

- **Where:**
  - `invokeFailureKind` in `domain/plugin/substrate/failure-log.ts`.
  - In `infra/plugin-host/process-protocol.ts`: the `PluginHostDeadlineError` arm of `rpcError`,
    `parseHostDeadline`, and the `hostDeadline` arm of `fromRpcError`.
  - `PluginHostDeadlineError.deadlineMs`.
- **Scenario:** a guest awaits a host call that runs past `HOST_FN_DEADLINE_MS`, for example a
  `net.fetch` to a host that holds the connection, and does not catch it.
  1. `attachAsync` (membrane.ts) rejects the guest promise with a guest-realm error named
     `PluginHostDeadlineError`.
  2. The handler rejects with that error.
  3. `runInSlot` throws `new Error(message)`.
  4. The failure logs as `guest-error`.

  `PluginHostDeadlineError` is minted only in `attachAsync` and only goes into the guest, so no
  production `rpcError` call ever receives one. This was true before the commit too. Only
  `host-error-wire.test.ts` and `failure-kind.test.ts` reach these arms.
- **Minimal fix (owner's call):** pick one.
  - (a) Have the `Sandbox` record, on the host side, that a host-call deadline fired during the
    invocation. Carry it on `EvalOutcome` the way `ended` is carried, and have `runInSlot` mint
    `PluginHostDeadlineError` from that flag.
  - (b) Delete the `host-deadline` invoke arm and the wire field, and keep the unit spoof case.

  The guest's own error object can never be used as the signal, because once it is inside the guest
  a guest can forge it byte for byte.

### F2. Low. The classifier still reads a guest-controlled message prefix.

- **Where:** `invokeFailureKind`, `error.message.startsWith("plugin broker:")`.
- **Scenario:** a handler runs `throw new Error("plugin broker: ...")`. The message crosses intact
  through `runInSlot`, and the failure logs as `broker-unavailable` (proven by the probe). This is
  the class of bug the commit fixes, left in the same function whose doc comment says "a guest's own
  error is a guest error whatever it named itself".

  The impact is the operator-visible kind label only. The guest is still struck.

  Related mislabel, from before this commit: the `BrokerClient` backstop's
  `PluginInvocationEndedError` has the message "plugin broker: a ... command ran past ...", so a
  host-ended runaway also logs as `broker-unavailable`.
- **Minimal fix:** classify the host's broker-loss failures by class. These are the plain errors
  `failRuntime` sends ("plugin broker: worker exited ...") that reach `handleResponse` and
  `fromRpcError`. Decode or mint them as a host class at that seam, and drop the prefix test.

### Info. `isHostUnavailable` is effectively unreachable at the classifier.

- `PluginHostUnavailableError` extends `DomainConflictError`, so `isHostAdmissionRefusal` in
  `createActivate` drops it before any log line is written.
- `handleResponse` turns every `PluginHostUnavailable` response into `PluginHostUnavailableError`
  before `fromRpcError` runs, so the parent never sees a `CodedHostUnavailableError` on the invoke
  path.

This is harmless, and the classification is the same as the old name test gave.

## Commands

| Command (lane worktree) | Result |
| - | - |
| `pnpm test` on the probe, `failure-kind.test.ts` and `host-error-wire.test.ts` at the commit | 3 files and 7 tests passed. Probe table as above. |
| Same, with the old name match planted in `invokeFailureKind` | `failure-kind` spoof case failed as expected. The probe still showed every name spoof as `guest-error`. |
| `pnpm test` on `host-error-wire.test.ts` and `stuck-worker.int.test.ts`, with the ended arm removed from `fromRpcError` | 5 failed and 9 passed: the wire ended case plus 4 snippet cases. |
| `git diff --stat` and `git status --short` after each restore | clean |

Not run: `relayed-refusal-strikes.int.test.ts` under the ended plant. It holds the cancel-plus-ended
strike path that `excusedCancel` reads, so whether that suite catches a missing decode is unverified.
No whole-tree checks; those belong to the orchestrator.

No item needs a human security review. Both findings are log-label correctness, not a boundary.

## Leg 2: fix commit `2244deb01f`

Scope: the plugin-host part of `2244deb01f`. `c0bec2e8e9` is a merge of main and touches none of these
files. Review only. Two reverts were planted with Edit and then restored, and two scratch probes were
run and deleted. The tree is clean afterwards. The probes are archived at
`/tmp/claude-1000/s/543703579903/scratchpad/rb18-mark-probe.test.ts` and
`/tmp/claude-1000/s/543703579903/scratchpad/rb18-review-probe.int.test.ts`.

**Leg 2 verdict: CONFIRMED.** F1 and F2 are fixed and each fix is proven red-first. There is no new
P1 or P2. One new Low finding: the deadline mark verifies as a capability-refusal mark (F3).

### F2, broker loss matched by class: fixed

- `failRuntime` in broker-entry now fails every pending command with `PluginRuntimeLostError`.
- `fromRpcError` decodes it from the wire name the broker minted.
- `isHostUnavailable` in process-runtime matches it by class, and the `"plugin broker:"` prefix test is
  gone from `invokeFailureKind`.
- A guest cannot use the name: invoke failures still cross as `new Error(message)` from `runInSlot`.
- `PluginRuntimeLostError` extends `Error`, not `DomainConflictError`, so a guest that crashes its own
  Worker is still struck. The kind feeds the log line only.

**Spoof rerun.** The same real-broker probe as above, with three spoofs added. Every row logged
`guest-error` and ended `errored` (struck) after 3 calls:

- renamed Error;
- plain object;
- `PluginHostUnavailable` with a code;
- getter;
- `Object.create`;
- `"plugin broker: spoofed host loss"`;
- `"plugin broker: worker exited (1)"`;
- an Error renamed `PluginRuntimeLost`;
- an Error carrying a forged `orb-deadline` mark with an all-zero proof.

**Red-first.** I put the prefix arm back in `invokeFailureKind`. The lane's
`failure-kind-log.int.test.ts` case "...worded as the broker's loss, logs as the guest's" went red:
expected `guest-error`, received `broker-unavailable`.

### F1, a real deadline logs `host-deadline`: fixed

- Path:
  1. `newHostError` stamps a non-enumerable `orb-deadline` mark on every `PluginHostDeadlineError` it
     builds. The mark is `<ms>:<hostFunction>:HMAC-SHA256(secret, "deadline\0<ms>\0<fn>")`.
  2. `hostMarksOf` in the `Sandbox` verifies the mark on the guest's failed value.
  3. `EvalOutcome.hostDeadline` carries the result.
  4. `runInSlot` mints `PluginHostDeadlineError`, which the existing wire field decodes.
- The lane's real-broker case holds a `net.fetch` past `HOST_FN_DEADLINE_MS` and logs `host-deadline`.
- **Red-first.** I made the `hostDeadline` arm in `runInSlot` unreachable. That case went red:
  "expected error to be instance of PluginHostDeadlineError".

### The HMAC, checked

| Question | Answer, with evidence |
| - | - |
| Where the key comes from | It is `refusalSecret` in `createGuestMarshal`: `randomBytes(32)`, one per QuickJS context. This is the key that already signs capability-refusal marks, so no new key or primitive was added. |
| Key lifetime | One context. That is a resident instance's whole enabled life, until dispose or a Worker restart, or one snippet run. The probe confirmed a mark from one context fails in another. |
| Reachable from the guest realm? | No. The key is a closure variable in the Worker's Node heap. Only `refusalProofOf` and `deadlineProofOf` read it (`rg`: 5 hits, all in marshal.ts), and neither is installed in the realm. The guest sees proofs, never the key. |
| In IPC payloads? | No. The mark stays inside the Worker. Only `{ hostFunction, deadlineMs }` crosses, in `RpcError.hostDeadline`. The mark is non-enumerable, and `JSON.stringify` of a caught deadline gives `{}` (probe). |
| Forgery | A guest that has seen no deadline cannot mint a mark. The probe confirmed that an all-zero proof fails, and that a seen proof moved onto another host function fails. |
| Constant-time compare | No. Both checks use string `===`, as the existing refusal check did. There is no timing oracle: the verdict is read in the Worker after the invocation ends and goes only to the parent's log and the caller, never back to the guest. `timingSafeEqual` would be harmless hygiene but is not required. |
| Replay across invocations | Accepted by design ("names a deadline that truly fired"), and the probe confirmed it. Once a call to a function has truly met its deadline, the guest can copy that mark onto any later error in the same context. Effect: that failure logs `host-deadline`, and `invokeUiCommand` answers `SERVICE_UNAVAILABLE` with the host's sentence instead of `BAD_REQUEST` with the guest's message (`asPluginActionError` keeps a `DomainError`, and `error-mapping.ts` maps `DomainUnavailableError`). The guest is still struck, because `PluginHostDeadlineError` is not a `DomainConflictError`. Severity: Low. |
| Domain separation | Only one-sided (F3). |

**Is a simpler unforgeable signal available?** Yes: the host records its own deadline. The membrane's
deadline timer fires on the host side, in `attachAsync`. The `Sandbox` could record, against the
invocation that made the call, that a host call met its bound. `runInSlot` would then read that record
from the outcome. Nothing would enter the realm and nothing would need a key. This design has no
replay and no cross-protocol surface, but its meaning differs: "this invocation met a host deadline",
not "the value thrown is the host's deadline". It also needs the call's invocation stamped at start,
so a floated call from an earlier invocation is not charged to this one.

The HMAC design is not new crypto and not excess machinery. It is a second payload on the refusal-mark
primitive and key that already exist. Its threat ceiling is a log label and a status code, and it
mirrors an existing pattern. My default is to keep it and close F3 with one line. Switching to the
host-side record is the owner's call, and only worth it if cross-invocation replay matters.

### F3. Low. A deadline mark verifies as a capability-refusal mark.

- **Where:** `refusedCapabilityOf` and `deadlineProofOf` in `marshal.ts`. Both use one key. The
  deadline payload is tagged (`"deadline\0..."`), but the refusal payload is the bare capability text,
  and `refusedCapabilityOf` returns any text whose proof matches, cast as `PluginCapability`.
- **Scenario:**
  1. A guest catches a real deadline, for example on `fetch` with `5000`.
  2. It defines `orb-refusal` on any error as `"deadline\u00005000\u0000fetch:" + <the deadline's proof>`.
  3. `refusedCapabilityOf` returns `"deadline\u00005000\u0000fetch"`, a string outside
     `PLUGIN_CAPABILITIES`.

  The probe reproduced this. The code comment "so no capability's proof is ever a deadline's" is true
  in one direction only: a deadline's proof is a valid proof of the capability string
  `"deadline\0..."`.
- **Reach and impact:** only snippet outcomes read `refusedCapability`, through `snippetFailure`. A
  snippet's wall is `SNIPPET_WALL_MS` plus `HOST_FN_DEADLINE_MS`, so a deadline can fire inside one.
  The non-enum value then fails `snippetResultSchema.safeParse` in process-runtime and breaks that
  snippet's own result. The invoke path ignores the field, and strikes are untouched.
- **Minimal fix:** in `refusedCapabilityOf`, accept the capability only if it is a member of
  `PLUGIN_CAPABILITIES`. That also replaces the `as PluginCapability` cast with a real narrowing.
  Tagging the refusal payload as well (`"refusal\0..."`) is an equally valid fix.

### Leg 2 commands

| Command (lane worktree, at `c0bec2e8e9`) | Result |
| - | - |
| `pnpm test` on the mark probe, the spoof probe, `failure-kind-log.int.test.ts`, `failure-kind.test.ts`, `host-error-wire.test.ts` and `marshal-host-error.test.ts` | 11 passed. The spoof probe's first run failed on a manifest slug past 20 characters; rerun green with shorter slugs. |
| `pnpm test` on the spoof probe alone | 1 passed. Table as above. |
| `pnpm test` on `failure-kind-log.int.test.ts` with both reverts planted (prefix arm restored; `runInSlot` deadline arm unreachable) | 2 failed, each for its intended reason. |
| `git diff --stat` and `git status --short` after restore and probe removal | clean |

No item needs a human security review. The HMAC reuses an existing in-repo primitive, and nothing in
it reaches strikes, scoping or stored state.

## Leg 3: commit `385cffc329`, the host-side deadline record

Scope: the plugin-host part of `385cffc329`. Review only. One revert was planted with Edit and then
restored, and one scratch probe was run and deleted. The tree is clean afterwards. The probe is
archived at `/tmp/claude-1000/s/543703579903/scratchpad/rb18-review-probe-leg3.int.test.ts`.

**Leg 3 verdict: CONFIRMED.** Each of the three claims holds. F3 is gone. There is no new P1 or P2.
One Low gap: no lane test guards the rule that a floated call's deadline is not charged to a later
invocation. My probe catches its revert; the lane suite does not.

### The claims

- **The host records the deadline, against the invocation that made the call.**
  - `attachAsync` (membrane.ts) reads `deadlines.current()` when the call starts.
  - When the host's own timer fires, it calls `deadlines.record(invocation, ...)` with that value.
  - The record object is `InvocationDeadlines` in sandbox.ts. `record` writes only when the stamped
    invocation is still the one running. `runInvocation` opens the invocation, closes it in a
    `finally`, then calls `take` on its own record.
  - `runInSlot` reads `outcome.hostDeadline` from that record and nothing else. It checks
    `ended`/`cancelled` first, so a wall end still wins and the strike rules do not change.
  - The record never enters the realm. `HostDeadlines` is a host closure in `AsyncFnSpec`, never
    installed on a guest object. The guest cannot stamp or write it.
  - Invocations on one instance are serialized through the per-instance FIFO, so "the invocation
    running now" always means exactly one invocation.
- **The HMAC deadline mark is gone.** `rg 'orb-deadline|hostDeadlineOf|deadlineProofOf|DEADLINE_MARK'
  packages` has 0 hits. `git diff 70c48f75c8 385cffc329 -- marshal.ts` shows only the
  `PLUGIN_CAPABILITIES` guard against the leg-1 file.
- **F3 is closed by construction.** The refusal key now signs one payload again, so no second kind of
  proof exists to confuse. `refusedCapabilityOf` also returns only a member found in
  `PLUGIN_CAPABILITIES`, and the `as PluginCapability` cast is gone.

### Probe at `385cffc329` (real broker and Worker)

**Name and mark spoofs.** All 9 from leg 2 logged `guest-error` and ended `errored` after 3 calls. The
forged `orb-deadline` mark is now inert, as expected: nothing reads it.

**Deadline-record cases.** Network edge scripted: `/held` never answers; `/slow` answers after 2.7 s.

| Case | What the caller gets | Kind logged |
| - | - | - |
| `hold`: a held `net.fetch`, caught, kept on a global, rethrown | `SERVICE_UNAVAILABLE`, "fetch exceeded 5000ms host bound" | `host-deadline` |
| `replay`: the kept deadline error thrown in a later invocation | `BAD_REQUEST`, "plugin action failed: fetch exceeded ..." | `guest-error` |
| `other`: the deadline caught, then `null.boom` in the same invocation | `SERVICE_UNAVAILABLE`, the host sentence | `host-deadline` |
| `recover`: the deadline caught, then return | ok | no line |
| `float`: start a held fetch without awaiting it, then return | ok | no line |
| `slowthenthrow`, next invocation: two 2.7 s fetches, then throw. The floated call's 5 s deadline fires during this invocation. | `BAD_REQUEST`, "own failure" | `guest-error` |

**Planted revert.** In `attachAsync` I stamped the record with the invocation running when the timer
fires, instead of the one that made the call. `slowthenthrow` then logged `host-deadline`, and the
caller got `SERVICE_UNAVAILABLE` naming the floated call. The lane's `failure-kind-log.int.test.ts`
stayed green under that revert.

### The flagged edge: a caught deadline, then a different failure in the same invocation

This is the right meaning for the kind, not a mislabel.

The kind answers the operator's question: did the host or the plugin cause this? Here, a host call this
invocation made really did run past its bound before the invocation failed. Only the host's own timer
sets that fact, and a guest can reach it only by spending a real 5 s deadline inside its own
invocation. The guest is still struck: `PluginHostDeadlineError` is a `DomainUnavailableError`, not a
`DomainConflictError`. So the label never excuses a misbehaving plugin, and it cannot be replayed.

The cost is the cause text, not the label. The guest's own `TypeError` appears nowhere: the failure
line's `cause` is the host sentence, and so is the caller's `SERVICE_UNAVAILABLE` answer. An operator
reading the log loses the plugin's real bug.

Optional fix (Info): keep the host-chosen kind, but log the guest's message as the cause when the value
thrown is not the deadline itself. The cause text is already guest-controlled and capped at
`CAUSE_MAX_CHARS` on the `guest-error` path, so this adds no new trust.

### New finding

**F4. Low. No lane test guards the floated-call rule.**

- **Where:** `failure-kind-log.int.test.ts` lacks this case. The rule being guarded is the start-time
  stamp in `attachAsync` plus the `invocation === this.#running` guard in `InvocationDeadlines`.
- **Scenario:** a change stamps the call at fire time instead of start time. Then a deadline from a
  call floated in invocation N labels invocation N+1's own failure as `host-deadline`, and the caller
  gets `SERVICE_UNAVAILABLE` naming a call N+1 never made. The lane suite stays green; my probe goes
  red.
- **Minimal fix:** add the `float` / `slowthenthrow` pair to `failure-kind-log.int.test.ts`.
  Alternatively, test it at the `Sandbox` level against a held host call, which avoids the 5 s
  real-time cost.

### Leg 3 commands

| Command (lane worktree, at `385cffc329`) | Result |
| - | - |
| `pnpm test` on the probe (2 cases), `failure-kind-log.int.test.ts`, `failure-kind.test.ts`, `host-error-wire.test.ts` and `marshal-host-error.test.ts` | 12 passed. Tables as above. |
| `pnpm test` on the probe's record case and the lane's deadline case (`-t`), with the fire-time stamp planted | Both green as tests, since the probe asserts only its row count. The probe's `slowthenthrow` row flipped to `host-deadline`; the lane case stayed green. This is F4. |
| `git diff --stat` and `git status --short` after restoring and removing the probe | clean |

No item needs a human security review. Nothing key-based is left at the boundary, and the record
never enters the realm.
