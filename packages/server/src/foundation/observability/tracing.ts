// OTel spans + the per-requestId trace rings + the database client wrap. One root span per request → a tree
// of child spans. On request end the tree seals into the ring of the composition root that opened it, which its
// /api/_debug/traces surface reads. The OTel provider is process-global and takes its processors only at
// construction, so one routing processor (`RingRouter`, the OTLP-replaceable seam) hands each finished span to the
// ring its request root put in the OTel context. Spans are metadata only; RP content never reaches an attribute.

import type { Context, Span, SpanOptions, Tracer } from "@opentelemetry/api";
import { context, createContextKey, SpanStatusCode, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { resourceFromAttributes } from "@opentelemetry/resources";
import type { ReadableSpan, SpanProcessor } from "@opentelemetry/sdk-trace";
import { TracerProvider } from "@opentelemetry/sdk-trace";
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from "@opentelemetry/semantic-conventions";
import type { DbClient, DbStatement } from "@orb/db/driver-contract";
import type { OwnSpanAttrs, ScrubbedText } from "@orb/inference";
import { NO_PROVIDER_SECRETS, quotedText } from "@orb/inference";
import { errorMessage } from "@orb/kit/error-message";
import { isPlainObject } from "@orb/kit/guards";
import { redactSecretShapes } from "@orb/kit/secret-redaction";
import { versionIdentity } from "#foundation/version";
import type { Logger } from "./contract/logging.ts";
import type { DetachedSupervision, RequestTrace, SerializedSpan, SerializedSpanEvent, SpanAttrs, TraceRing } from "./contract/tracing.ts";
import { getLog } from "./logger.ts";

const TRACER_NAME = "orbweaver";
// The attribute the root span stamps + child spans copy down so the ring buckets a whole tree together.
const REQUEST_ID_ATTR = "orb.requestId";
// The OTel context slot a request root fills with its composition root's trace ring; every span opened under it inherits it.
const TRACE_RING_KEY = createContextKey("orb.traceRing");
const REQUEST_TRACE_CAPACITY = 500;
// Hard cap on UNSEALED (in-progress) buckets — bounds the pathological cases where a root NEVER lands (a
// post-request fire-and-forget span copying an already-sealed parent's request id; detached work whose
// root errored before emitting). Over cap → drop the oldest in-progress bucket (leaked by definition).
const MAX_LIVE_BUCKETS = 2000;
// A bounded per-attribute string cap. RP content never reaches an attribute; this is belt-and-braces for a
// developer-added attribute that might accidentally carry a large string (e.g. a SQL fragment).
const MAX_ATTR_LEN = 512;
const MS_PER_SEC = 1000;
const NS_PER_MS = 1e6;

interface BucketState {
  spans: SerializedSpan[];
  startedAtMin: number;
}

/** Per-requestId ring of completed traces. Each finished span appends into a transient bucket keyed by the
 *  root's request id; once the root closes, the bucket seals into a RequestTrace + pushes into this ring. */
class BucketedTraceRing implements TraceRing {
  private readonly traces: (RequestTrace | undefined)[];
  private readonly cap: number;
  private head = 0;
  private size = 0;
  /** Active (not-yet-sealed) buckets — Map preserves insertion order so the first key is the oldest live
   *  bucket (the eviction victim on a MAX_LIVE_BUCKETS breach). */
  private readonly buckets = new Map<string, BucketState>();
  /** Bounded FIFO of recently-sealed requestIds — a span arriving AFTER its root sealed (a post-request
   *  fire-and-forget span) is dropped rather than re-opening a never-evicting bucket. */
  private readonly sealed = new Set<string>();
  /** Reverse lookup so a finished trace can be GET'd by its requestId. */
  private readonly byRequestId = new Map<string, RequestTrace>();

  constructor(cap: number) {
    this.cap = cap;
    this.traces = new Array<RequestTrace | undefined>(cap);
  }

  ingest(readable: ReadableSpan): void {
    // The root carries the request-id attribute; children inherit through the bucket they land in.
    const rawRequestId = readable.attributes[REQUEST_ID_ATTR];
    if (typeof rawRequestId !== "string" || rawRequestId.length === 0) {
      return;
    }
    // Request ids and span names are built from runtime text (a request path, a plugin's event name) and no type
    // admits them, so the ring, the only span sink, scrubs them as an attribute value is scrubbed at its source.
    const requestId = spanText(rawRequestId);
    const bucket = this.bucketFor(requestId);
    if (bucket === undefined) {
      return;
    }
    const serialized = serializeSpan(readable, requestId);
    bucket.spans.push(serialized);
    bucket.startedAtMin = Math.min(bucket.startedAtMin, serialized.startedAt);
    // The root span has no parent. Once it lands the whole tree is settled (OTel ends a parent after its
    // descendants since user code holds the parent open while children run).
    if (serialized.parentSpanId === undefined) {
      this.seal(requestId, bucket, serialized);
    }
  }

  /** Resolve (or create) the live bucket for a requestId; `undefined` = drop this span (late orphan). */
  private bucketFor(requestId: string): BucketState | undefined {
    const existing = this.buckets.get(requestId);
    if (existing !== undefined) {
      return existing;
    }
    // Drop late orphans: a span for an already-sealed request must NOT re-create a bucket (it would never
    // get a root + never evict). The trace is already in the ring.
    if (this.sealed.has(requestId)) {
      return;
    }
    const bucket: BucketState = { spans: [], startedAtMin: Number.POSITIVE_INFINITY };
    this.buckets.set(requestId, bucket);
    // Bound live buckets: a new one over cap evicts the OLDEST in-progress bucket (Map insertion order →
    // first key) — leaked by definition (no root is coming).
    if (this.buckets.size > MAX_LIVE_BUCKETS) {
      const oldest = this.buckets.keys().next().value;
      if (oldest !== undefined && oldest !== requestId) {
        this.buckets.delete(oldest);
      }
    }
    return bucket;
  }

  private seal(requestId: string, bucket: BucketState, root: SerializedSpan): void {
    // Sort by startedAt so the waterfall renders chronologically regardless of processor arrival order.
    bucket.spans.sort((a, b) => a.startedAt - b.startedAt || a.spanId.localeCompare(b.spanId));
    const dbSpans = bucket.spans.filter((s) => s.name.startsWith("db."));
    const providerSpans = bucket.spans.filter((s) => s.name.startsWith("provider."));
    const record: RequestTrace = {
      requestId,
      startedAt: root.startedAt,
      durationMs: root.durationMs,
      rootName: root.name,
      status: root.status,
      spans: bucket.spans,
      totals: {
        spanCount: bucket.spans.length,
        dbSpanCount: dbSpans.length,
        dbDurationMs: dbSpans.reduce((s, x) => s + x.durationMs, 0),
        providerDurationMs: providerSpans.reduce((s, x) => s + x.durationMs, 0),
      },
    };
    // Evict the requestId of the record we are about to OVERWRITE at `head` (the slot being reused) — read
    // the OUTGOING record at `head` first, else a full ring leaves the overwritten trace listed in
    // byRequestId while the genuinely-evicted one 404s.
    const evicted = this.traces[this.head];
    if (evicted !== undefined && evicted.requestId !== requestId) {
      this.byRequestId.delete(evicted.requestId);
    }
    this.traces[this.head] = record;
    this.head = (this.head + 1) % this.cap;
    this.size = Math.min(this.size + 1, this.cap);
    this.byRequestId.set(requestId, record);
    this.buckets.delete(requestId);
    // Mark sealed so late orphan spans get dropped rather than re-opening a never-evicting bucket. Bounded
    // to the ring's capacity — once a requestId ages out, dropping late spans for it no longer matters.
    this.sealed.add(requestId);
    if (this.sealed.size > this.cap) {
      const oldest = this.sealed.keys().next().value;
      if (oldest !== undefined) {
        this.sealed.delete(oldest);
      }
    }
  }

  recent(limit: number): RequestTrace[] {
    const out: RequestTrace[] = [];
    const n = Math.min(limit, this.size);
    for (let i = 1; i <= n; i += 1) {
      const record = this.traces[(this.head - i + this.cap) % this.cap];
      if (record !== undefined) {
        out.push(record);
      }
    }
    return out;
  }

  get(requestId: string): RequestTrace | undefined {
    return this.byRequestId.get(spanText(requestId));
  }
}

/** A composition root's empty trace ring; `createObservabilityRings` builds it beside the root's log and request rings. */
export function createTraceRing(): TraceRing {
  return new BucketedTraceRing(REQUEST_TRACE_CAPACITY);
}

/** The one span processor on the global provider: a span started under a request root's context lands in that
 *  root's ring when it ends. A span with no ring in its context (no request root above it) is not recorded. */
class RingRouter implements SpanProcessor {
  // Keyed by the live span object, which the SDK hands to both hooks; an entry lives exactly as long as its span.
  private readonly routes = new WeakMap<object, BucketedTraceRing>();

  onStart(started: object, parentContext: Context): void {
    const ring = parentContext.getValue(TRACE_RING_KEY);
    if (ring instanceof BucketedTraceRing) {
      this.routes.set(started, ring);
    }
  }

  onEnd(ended: ReadableSpan): void {
    this.routes.get(ended)?.ingest(ended);
    this.routes.delete(ended);
  }

  forceFlush(): Promise<void> {
    return Promise.resolve();
  }

  shutdown(): Promise<void> {
    return Promise.resolve();
  }
}

let booted = false;
let tracer: Tracer | undefined;

/** Initialize the OTel SDK. Called at boot BEFORE any code opens a span. Idempotent (a second call is a
 *  no-op — tests import freely without re-bootstrapping). Wired from `entry/`. */
export function initTracing(): void {
  if (booted) {
    return;
  }
  booted = true;
  const contextManager = new AsyncLocalStorageContextManager();
  contextManager.enable();
  context.setGlobalContextManager(contextManager);
  const provider = new TracerProvider({
    resource: resourceFromAttributes({
      [ATTR_SERVICE_NAME]: TRACER_NAME,
      [ATTR_SERVICE_VERSION]: versionIdentity().version,
    }),
    spanProcessors: [new RingRouter()],
  });
  trace.setGlobalTracerProvider(provider);
  tracer = provider.getTracer(TRACER_NAME);
}

function getTracer(): Tracer {
  if (tracer === undefined) {
    // Defensive: a test that imports `span()` without booting first lazy-boots. Production calls
    // initTracing() once at the composition root before any span opens.
    initTracing();
  }
  if (tracer === undefined) {
    throw new Error("tracing: getTracer() called before initTracing()");
  }
  return tracer;
}

/**
 * Open a child span around `fn`. The current span (if any) becomes the parent via OTel context; with none
 * (background work) this becomes a detached root, bucketed via the request-id attribute the caller passed.
 * A throw marks the span error, records the message as an event, and re-throws (the caller sees the same
 * shape as without tracing).
 */
export function span<T, const Attrs extends SpanAttrs & OwnSpanAttrs<Attrs> = Record<never, never>>(
  name: string,
  fn: (span: Span) => Promise<T> | T,
  attrs?: Attrs,
): Promise<T> {
  const t = getTracer();
  const opts: SpanOptions = { attributes: cleanAttrs(attrs ?? {}) };
  const parent = trace.getActiveSpan();
  if (parent !== undefined) {
    // `attributes` is NOT part of the public OTel `Span` interface — it is the SDK concrete-span property,
    // read reflectively to copy the request id down so the ring buckets the whole tree. If a
    // future OTel drops/renames it the read yields `undefined` and the child lands without the request id:
    // it degrades gracefully (missing from its bucket; traces still record), it does NOT throw.
    const parentAttrs: unknown = Reflect.get(parent, "attributes");
    const reqId = isPlainObject(parentAttrs) ? parentAttrs[REQUEST_ID_ATTR] : undefined;
    if (typeof reqId === "string") {
      opts.attributes = { ...opts.attributes, [REQUEST_ID_ATTR]: reqId };
    }
  }
  return t.startActiveSpan(name, opts, async (child) => {
    try {
      const result = await fn(child);
      child.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (err) {
      child.setStatus({ code: SpanStatusCode.ERROR, message: shownError(err) });
      child.addEvent("exception", {
        "exception.message": shownError(err),
        "exception.type": err instanceof Error ? err.name : "unknown",
      });
      throw err;
    } finally {
      child.end();
    }
  });
}

/**
 * Open a REQUEST-ROOT span — sets the request-id attribute so the processor buckets the whole tree under it, in
 * `request.traces`, the ring of the composition root that opened it (`null`: a root no debug surface reads, such as
 * the plugin broker Worker, whose tree lands in no ring). Used by the per-request middleware, the workload runner,
 * and post-request background work. The callback runs with the root active in OTel context.
 *
 * `root: true` is LOAD-BEARING, not decoration: the ring seals a bucket only when a span with NO parent lands
 * (`BucketedTraceRing.ingest`). Called while another span is active — which is exactly the post-request background
 * case (the engine's rpg round is dispatched from inside the `trpc.*` span it outlives) — OTel would
 * otherwise parent this span to that one, and the bucket keyed by THIS request id would never see a
 * parentless span: the whole subtree would sit unsealed until evicted as a leak, i.e. silently invisible.
 * `root: true` is the OTel-native detach, and it makes this function's name true from every call site.
 */
export function withRequestSpan<T, const Attrs extends SpanAttrs & OwnSpanAttrs<Attrs>>(
  request: { readonly traces: TraceRing | null; readonly requestId: string },
  name: string,
  attrs: Attrs,
  fn: () => Promise<T> | T,
): Promise<T> {
  const t = getTracer();
  const opts: SpanOptions = { attributes: { ...cleanAttrs(attrs), [REQUEST_ID_ATTR]: request.requestId }, root: true };
  const parent = context.active().setValue(TRACE_RING_KEY, request.traces);
  return t.startActiveSpan(name, opts, parent, async (root) => {
    try {
      const result = await fn();
      // Do NOT clobber an ERROR status a HANDLED throw already set on this root while `next()` still
      // resolved normally. Hono's compose() catches a thrown request handler at ITS origin dispatch frame
      // (below the observability middleware), converts it to a Response via `app.onError`, and resolves
      // `next()` normally — so a thrown request reaches here on the SUCCESS path. `recordThrownRequest`
      // (called from that onError, root still active) marks ERROR; the SDK's setStatus lets a later OK
      // overwrite a prior ERROR (only OK is final — verified against @opentelemetry/sdk-trace), so
      // guard explicitly or the /api/_debug/traces status would seal back to "ok".
      if (!spanIsError(root)) {
        root.setStatus({ code: SpanStatusCode.OK });
      }
      return result;
    } catch (err) {
      root.setStatus({ code: SpanStatusCode.ERROR, message: shownError(err) });
      throw err;
    } finally {
      root.end();
    }
  });
}

/** The detached-work boundaries over a root's logger and trace ring: each operation's tree seals into `traces`,
 *  and a rejection report outside a request writes `log`.
 *
 * `superviseDetached` starts work that deliberately outlives its caller. The operation FACTORY runs inside its
 * own request-root span; returning `void` is the explicit contract that callers receive no completion or
 * ordering guarantee. It owns operation rejection: the root records it, then the rejection handler emits one
 * structured operator-visible error. Durable writes and canonical event emissions must be awaited by their
 * caller instead of using this boundary.
 *
 * `superviseSettled` is the same boundary for a caller that must know the work has settled, such as a seed tool
 * that has to be deterministic: it awaits the closed root span and the same single operator-visible rejection
 * report. The promise resolves after success or reported operation failure; a failure of the report itself
 * still rejects. */
export function createDetachedSupervision(log: Logger, traces: TraceRing | null): DetachedSupervision {
  const report = (requestId: string, name: string, attrs: SpanAttrs, err: unknown): void => {
    getLog(log).error({ ...cleanAttrs(attrs), err, requestId, spanName: name }, "detached operation failed");
  };
  // The attributes were judged at the caller's own call, so they pass on under the caller's own `Attrs`.
  return {
    superviseDetached: <const Attrs extends SpanAttrs & OwnSpanAttrs<Attrs>>(requestId: string, name: string, attrs: Attrs, operation: () => unknown): void => {
      withRequestSpan<unknown, Attrs>({ traces, requestId }, name, attrs, operation).then(
        () => undefined,
        (err: unknown) => report(requestId, name, attrs, err),
      );
    },
    superviseSettled: <const Attrs extends SpanAttrs & OwnSpanAttrs<Attrs>>(
      requestId: string,
      name: string,
      attrs: Attrs,
      operation: () => unknown,
    ): Promise<void> =>
      withRequestSpan<unknown, Attrs>({ traces, requestId }, name, attrs, operation).then(
        () => undefined,
        (err: unknown) => report(requestId, name, attrs, err),
      ),
  };
}

/** Whether the SDK concrete span already carries ERROR, read reflectively like `span()` reads `.attributes`
 *  (the OTel WRITE `Span` interface omits `.status`). Degrades to `false` — the OK-set path, i.e. prior
 *  behavior — if a future OTel renames the property; it never throws. */
function spanIsError(s: Span): boolean {
  const status: unknown = Reflect.get(s, "status");
  return isPlainObject(status) && status["code"] === SpanStatusCode.ERROR;
}

/**
 * Record a THROWN (non-Response) request on the active request-root span, then leave the throw to Hono's
 * `app.onError` (this does NOT itself produce a Response). Hono's compose() catches a handler throw at its
 * ORIGIN dispatch frame — BELOW the observability middleware — so the throw never rejects the middleware's
 * `next()` and `withRequestSpan` would otherwise seal the root as "ok" (invisible to /api/_debug/traces as
 * an error). Called from `observabilityErrorHandler` while the root is still active in the same await chain:
 * marks it error + records the SAME `exception` event `span()` emits (ONE trace format — no new shape), so
 * the ring records `status: "error"` with the error. No-op when there is no active span (a throw ABOVE the
 * middleware — e.g. in the auth seam — was never traced, so there is nothing to correct).
 */
export function recordThrownRequest(err: unknown): void {
  const active = trace.getActiveSpan();
  if (active === undefined) {
    return;
  }
  active.setStatus({ code: SpanStatusCode.ERROR, message: shownError(err) });
  active.addEvent("exception", {
    "exception.message": shownError(err),
    "exception.type": err instanceof Error ? err.name : "unknown",
  });
}

/** Add an event marker to the current span (no-op if there is none) — a point-in-time annotation within a
 *  long-running span (a cache hit, a retry attempt). */
export function addSpanEvent<const Attrs extends SpanAttrs & OwnSpanAttrs<Attrs> = Record<never, never>>(name: string, attrs?: Attrs): void {
  trace.getActiveSpan()?.addEvent(name, cleanAttrs(attrs ?? {}));
}

/** Attach attributes to the current span (no-op if there is none) — for info learned mid-span (tokens-out,
 *  the row count a query returned). */
export function setSpanAttrs<const Attrs extends SpanAttrs & OwnSpanAttrs<Attrs>>(attrs: Attrs): void {
  trace.getActiveSpan()?.setAttributes(cleanAttrs(attrs));
}

// The right seam for query timing is the database client itself (drizzle's logger is pre-query only). The wrap
// decorates execute/batch/migrate so every query opens a child span attached to the active span (the procedure →
// verb chain). It lives here but is INJECTED into `@orb/db`'s `createDb` at the composition root (db cannot import
// server — the cake), as `@orb/db`'s `DbClientWrap`.

function statementSql(statement: DbStatement | string): string {
  return typeof statement === "string" ? statement : statement.sql;
}

/** Decorate a database client so every query opens a child span; injected into `createDb` at `entry/`. */
export function wrapDbClient(client: DbClient): DbClient {
  return {
    get closed(): boolean {
      return client.closed;
    },
    execute: (statement) =>
      span(
        "db.execute",
        async () => {
          const result = await client.execute(statement);
          setSpanAttrs({ "db.rows": result.rows.length, "db.rowsAffected": result.rowsAffected });
          return result;
        },
        { "db.method": "execute", "db.sql": spanText(statementSql(statement)) },
      ),
    batch: (statements) => span("db.batch", () => client.batch(statements), { "db.method": "batch", "db.batch.size": statements.length }),
    migrate: (statements) => span("db.migrate", () => client.migrate(statements), { "db.method": "migrate", "db.batch.size": statements.length }),
    close: (): void => {
      client.close();
    },
  };
}

function serializeSpan(readable: ReadableSpan, requestId: ScrubbedText): SerializedSpan {
  const ctx = readable.spanContext();
  const startedAt = hrToMs(readable.startTime);
  const endedAt = hrToMs(readable.endTime);
  return {
    spanId: ctx.spanId,
    parentSpanId: readable.parentSpanContext?.spanId,
    name: spanText(readable.name),
    startedAt,
    durationMs: Math.max(0, endedAt - startedAt),
    status: readable.status.code === SpanStatusCode.ERROR ? "error" : "ok",
    attributes: { ...serializeAttrs(readable.attributes), [REQUEST_ID_ATTR]: requestId },
    events: readable.events.map((e) => {
      // exactOptionalPropertyTypes: set `attributes` only when populated.
      const ev: SerializedSpanEvent = { name: spanText(e.name), at: hrToMs(e.time) };
      if (e.attributes !== undefined) {
        ev.attributes = serializeAttrs(e.attributes);
      }
      return ev;
    }),
    requestId,
  };
}

// OTel hrtime is [seconds, nanos]. Convert to ms wall-clock (matches the epoch-ms timestamps elsewhere).
function hrToMs(hr: ReadableSpan["startTime"]): number {
  return hr[0] * MS_PER_SEC + hr[1] / NS_PER_MS;
}

function truncate(s: string): string {
  return s.length > MAX_ATTR_LEN ? `${s.slice(0, MAX_ATTR_LEN)}…` : s;
}

/** Coerce span attributes to JSON-safe primitives; truncate over-long strings (a defensive bound — no
 *  attribute should carry a long string, but truncating beats hanging the viewer on a 100KB blob). */
/** A runtime string as a span attribute carries it: a request path, a plugin's name, SQL, an error's message. No
 *  connection's secret set is at hand here, so every credential shape the kit knows is removed before the mint. */
export function spanText(raw: string): ScrubbedText {
  return quotedText(redactSecretShapes(raw), NO_PROVIDER_SECRETS);
}

// A thrown value's message as a span's status and its `exception` event carry it: any error reaches a span, a
// provider's or a plugin's among them.
function shownError(err: unknown): ScrubbedText {
  return spanText(errorMessage(err));
}

function cleanAttrs(attrs: SpanAttrs): SerializedSpan["attributes"] {
  const out: SerializedSpan["attributes"] = {};
  for (const [k, v] of Object.entries(attrs)) {
    if (typeof v === "string") {
      out[k] = truncate(v);
    } else if (typeof v === "number" || typeof v === "boolean") {
      out[k] = v;
    }
  }
  return out;
}

function serializeAttrs(raw: Readonly<Record<string, unknown>>): SerializedSpan["attributes"] {
  const out: SerializedSpan["attributes"] = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "string") {
      out[k] = truncate(v);
    } else if (typeof v === "number" || typeof v === "boolean") {
      out[k] = v;
    } else if (Array.isArray(v)) {
      // OTel allows primitive-array attributes — flatten to a JSON string.
      out[k] = truncate(JSON.stringify(v));
    }
  }
  return out;
}
