# infra/plugin-host — QuickJS broker boundary

The plugin host runs each warm guest in a recyclable Node Worker inside a separately memory-limited broker
process. Enabled installations retain their host-owned registration catalog while the guest sleeps, so enabled
count does not allocate a Worker. The app process keeps every authority-bearing `PluginBridge` closure and a
durable-source reader, while the bundle bytes stay in CAS until a cold wake. A guest
call crosses inherited IPC through the watchdog and is re-authorized in the app before the bridge runs.

This split is the host-memory boundary. QuickJS's `setMemoryLimit` is live guest-allocation accounting; it is
not a WebAssembly or process RSS ceiling. A measured 4 MiB guest allocation bomb made the published Emscripten
memory grow toward its 2 GiB default and `dispose()` did not reclaim that high-water allocation. Terminating the
Worker did reclaim the guest's allocation. Keeping the engine in a watchdog-supervised broker lets the host
terminate measured RSS growth before it normally reaches the main service, subject to the watchdog overshoot
described below.

## Runtime pin

- `quickjs-emscripten-core` plus `@jitl/quickjs-ng-wasmfile-release-sync` explicitly selects QuickJS-ng. The
  umbrella package's default is original Bellard QuickJS.
- Both resolve to this repository's build in `vendor/quickjs-emscripten/`, through the overrides in
  `pnpm-workspace.yaml`: the wrapper at its 0.32.0 tag over the quickjs-ng v0.18.0 amalgam, which upstream does
  not ship. `scripts/build-quickjs-wasm.sh` rebuilds it from pinned sources inside the wrapper's emsdk image, in
  about two minutes. Each file in `vendor/quickjs-emscripten/patches/` is one change, applied in name order: the
  quickjs-ng 0.18 engine API (a host-made ArrayBuffer stays fixed-length, so a guest cannot grow it past its memory limit), the `getOwnPropertyNames` array allocated by the runtime that frees it, the
  promise rejection tracker that `rejection-tracker.ts` reads, the guest limit counting blocks past the arena sizes,
  a heap slot that fails to allocate holding no reference and never read as a value, and a host allocation that fails throwing
  `QuickJSHostAllocationFailed` instead of handing out address 0. A patch whose change upstream has released is
  deleted on the next bump, not re-ported. The build runs in the emsdk image pinned by digest, and
  `.github/workflows/quickjs-build.yml` rebuilds it on every change to the vendored tree, the patches or the script and
  fails unless the result matches the committed tree byte for byte.
- A bump changes the constants in the script, re-ports the patches, rebuilds, and re-runs the suites named in the
  catalog comment in `pnpm-workspace.yaml` plus `tests/server/infra/plugin-host/realm.int.test.ts`, which
  turns red on every global an engine release adds. The vendored packages are `file:` dependencies that pnpm copies
  into `node_modules`, so every checkout runs the old build until `pnpm install` runs after a rebuild or a merge
  of one.
- The release, sync, wasmfile variant matches the host: pending jobs are pumped explicitly under the invocation
  deadline, and the WASM is loaded as a file without a native build or postinstall.
- Every Worker supplies the supported `newVariant({ wasmMemory })` hook. The module starts at 16 MiB and cannot
  grow past 48 MiB. The module requires at least 16 MiB; the full shipped host surface initializes at that size,
  and a 31 MiB legitimate typed allocation succeeds.
- `PLUGIN_MEMORY_LIMIT_BYTES` remains the independent 32 MiB QuickJS live-allocation limit, and it counts every
  block at its allocator size. Measured: a bomb of 1 MiB blocks stops at 31 blocks with WASM memory at 40 MiB, one
  of 4 MiB blocks at 7, and a bomb of small objects stops at the limit as well
  (`tests/server/infra/plugin-host/guest-memory-limit.test.ts`). The limit counts live blocks, not the arenas they sit
  in, so a guest that keeps one object per arena can still grow WASM memory to the 48 MiB wall; there every host
  call fails contained and the Worker still tears down (`tests/server/infra/plugin-host/near-wall-rejections.int.test.ts`).
  Neither number is a claim about Worker RSS.

## Boundary and failure contract

The app mints an opaque authority id for each create, invoke, snippet, or dispose command. The Worker carries it
through `AsyncLocalStorage` on every async and synchronous bridge call. Before dispatch, the app validates the
runtime id and live authority id, rechecks the original grant through `HOST_FUNCTION_CAPABILITY`, pins every
chat id to the invocation's admitted chat, rechecks `canWrite`, and rechecks request-turn cascade depth. Unknown
operation names, malformed argument envelopes, oversized frames, and stale ids are refused.

An authority id stays live after its command returns while a bridge call posted under it is still pending, for
at most `PLUGIN_AUTHORITY_TAIL_MS` (the contract's `PLUGIN_CONTINUATION_WINDOW_MS`) after the command completed,
and for at most `PLUGIN_AUTHORITY_TAIL_CALLS_MAX` bridge calls in that tail. Action handlers return at once and
float their wire work, so the tail is what lets that continuation publish its result or its error. A guest
continuation resumed by a call's late result runs in the Worker's job pump under the same id, so its own host
calls are re-authorized against the grants, phase and chat of the command that started the chain; it can never
reach beyond them, and no guest code can mint or name an id. The Worker sends `authority-released` once the
command has completed and no call posted under the id remains pending, or when the tail expires; the app deletes
the id on that message and enforces the same time and call bound itself, so a Worker that never reports cannot
extend an authority. A call under an expired id is refused as stale, and one past the call bound is refused.
Retire, crash, disconnect, a refused activation and a finished snippet clear every id and timer of that runtime
at once. A runtime holding a tail authority is still reusable by its own logical plugin and evictable: reuse carries the same
grants, a chat-scoped call must match both the membrane's current handle and the frozen authority's chat, and
eviction retires the runtime, which drops the chain.

The physical Worker pool is configured independently from logical enabled count. Requests enter a bounded FIFO and
idle guests are evicted least-recently-used; a pinned invocation is never evicted. Snippets share this same
physical ceiling, so their separate concurrency guard cannot multiply past the aggregate. A wake rereads and
validates the bundle from CAS before rerunning registration-only `main.js` with a read-only rehydration
authority, requires the new registration catalog and
handler refs to deep-equal the retained catalog, and only then invokes the handler through the original logical
instance. Rehydration cannot write storage or variables, publish UI state, spend, notify, or admit network
egress. Initial activation keeps the existing host API so shipped plugins may publish their first UI state;
the replay authority is the narrower phase. Catalog drift fails contained instead of rebinding a stale callback.

Durable plugin state lives in the host stores (`storage.kv`, global variables, and other domain rows). The
guest heap, pending promises, and physical-runtime log staging are transient and disappear on eviction. The
logical registration catalog and accumulated bounded owner log stay app-side so discoverability and recent-log
reads do not depend on a warm Worker. Plugins must derive handler state from durable host reads when cold/warm
equivalence matters; closure-only counters reset on wake by design.

The app and watchdog create the inherited IPC channels. The broker owns no network listener and receives no network
grant. The app performs every plugin fetch: the Worker forwards `net.fetch` and `net.fetchAsset` as bridge calls
carrying only the guest's URL and init, and the app runs them through `net-egress.ts` against its own copy of the
plugin's `netHosts`, so `safeFetch`'s SSRF wall, the byte caps, the image guard and the hourly belts all run
app-side. The watchdog assigns each broker a fresh generation. Frames from a stopped generation cannot reach a replacement broker or dispatch in the app. Serialized frames and pending IPC writes have finite byte limits. The private working directory contains no app data; the broker receives no filesystem write grant.

Production has no in-process fallback. On Linux, macOS, Windows, and in the default Docker container, the app
starts the same process tree: app → watchdog → broker → bounded Workers. The broker reports whole-process RSS,
including Workers, every 25 ms. The watchdog kills and restarts it after RSS exceeds the configured ceiling,
after heartbeat loss, or after an unexpected exit. App death closes the parent IPC channel, which makes the
watchdog stop the broker rather than leaving an orphan.

A broker restart rejects in-flight work as host-unavailable and keeps every logical plugin: an enabled plugin's
next call starts a fresh runtime on the new broker from its durable source, as a wake after eviction does (D347).
Guest linear memory, live
QuickJS allocations, each Worker's V8 heap (`PLUGIN_WORKER_HEAP_MAX_MEBIBYTES`, ending that Worker alone),
physical Workers, host-call results, protocol frames, and queued arguments each have independent finite bounds.
The watchdog reads a heartbeat only when it carries the key the broker sent over IPC before any Worker existed,
so a line a Worker writes on the shared stderr is never a beat. The RSS watchdog has bounded detection overshoot; it is not a kernel-hard memory
limit. In Docker the app and broker also share one container cgroup, so a broker overshoot that reaches the
container limit can still make the container runtime OOM-kill the app. The composed pressure proof records
Worker count, broker RSS, cold latency, throughput, kill, and recovery behavior.
The shipped pair is a 1 GiB monitored RSS threshold and four physical Workers. Measured deployments may set
`PLUGIN_BROKER_MEMORY_LIMIT_BYTES` and `PLUGIN_BROKER_WORKER_MAX` together; neither V8 old-space nor
`NODE_OPTIONS` changes either plugin budget.

Every command has a parent-side deadline, and synchronous Worker calls have a bounded `Atomics.wait`. A command
past its deadline fails alone and the broker ends that runtime's Worker; no command timer ends the broker (D347).
Broker death rejects pending commands and cancels pending bridge liveness. A logical plugin is rebuilt on its next
call, never replayed in the background, and a snippet in flight fails with the broker. Repeated losses are bounded
(D347): each loss after the first inside a window holds plugin calls for a doubling time, and one past the count stops
the host until the server restarts. Each owner's plugin rows then carry the reason and name that owner's plugins that
ran at each loss. A watchdog that stops itself is one loss.

## Sharp edges

1. `setMaxStackSize(GUEST_MAX_STACK_BYTES)` is mandatory. Without the 256 KiB soft ceiling, measured deep
   recursion escaped as a host `RangeError` and left the runtime undisposable; the explicit ceiling produces a
   contained guest error.
2. The interrupt handler bounds guest bytecode with a real monotonic clock. The guest-visible clock is the
   deterministic injected seam. A frozen guest clock must never disable the DoS interrupt.
3. The interrupt cannot preempt a blocking host call. Every async host function goes through the membrane's
   deadline, result cap, cancellation, and pending-handle drain.
4. One resident `QuickJSContext` is serialized through its bounded invoke FIFO. Its invocation chat, guest heap,
   and in-flight counter are shared; concurrent entry would let one invocation overwrite another's chat scope.
5. Every QuickJS handle is explicitly disposed. A dropped handle is a WASM-memory leak, and an unsettled guest
   promise can make runtime disposal abort.
