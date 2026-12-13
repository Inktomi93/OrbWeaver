import {
  addSpanEvent,
  createLogger,
  createObservabilityRings,
  createRequestObservability,
  initTracing,
  setSpanAttrs,
  span,
  spanText,
  withRequestSpan,
} from "@orb/server/foundation/observability";
import { nonEmpty, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createTestEnv } from "@orb/testkit/node/helpers";
import { Hono } from "hono";

const ROOT = "migration.request";
const CHILD = "migration.child";
const GRANDCHILD = "migration.grandchild";
const rings = createObservabilityRings();

test("interleaved async requests retain their own child and grandchild parentage", async ({ ids }) => {
  initTracing();
  initTracing();
  const release = Promise.withResolvers<void>();
  const requests = [0, 1].map(() => ({ requestId: `concurrent:${ids.uuid()}`, entered: Promise.withResolvers<void>() }));
  const running = requests.map(({ requestId, entered }) =>
    withRequestSpan({ traces: rings.traces, requestId }, ROOT, {}, () =>
      span(CHILD, async () => {
        entered.resolve();
        await release.promise;
        await span(GRANDCHILD, () => undefined);
      }),
    ),
  );
  try {
    await Promise.all(requests.map(({ entered }) => entered.promise));
    for (const { requestId } of requests) {
      expect(rings.traces.get(requestId)).toBeUndefined();
    }
  } finally {
    release.resolve();
    await Promise.all(running);
  }
  for (const { requestId } of requests) {
    const recorded = rings.traces.get(requestId);
    expect(recorded).toMatchObject({ requestId, rootName: ROOT, status: "ok", totals: { spanCount: 3 } });
    expect(recorded?.spans.map((entry) => entry.name).sort()).toEqual([ROOT, CHILD, GRANDCHILD].sort());
    const root = recorded?.spans.find((entry) => entry.name === ROOT);
    const child = recorded?.spans.find((entry) => entry.name === CHILD);
    const grandchild = recorded?.spans.find((entry) => entry.name === GRANDCHILD);
    expect(root?.parentSpanId).toBeUndefined();
    expect(child?.parentSpanId).toBe(root?.spanId);
    expect(grandchild?.parentSpanId).toBe(child?.spanId);
    expect(recorded?.spans.map((entry) => entry.requestId)).toEqual([requestId, requestId, requestId]);
  }
});

test("a handled HTTP error retains error status, redacts its invite capability and stamps the injected clock", async ({ ids, clock }) => {
  const requestId = `handled:${ids.uuid()}`;
  const failure = new Error("handled-request-failure");
  const token = "private-invite-fixture";
  const { observability, observabilityErrorHandler } = createRequestObservability(createLogger(createTestEnv().LOG_LEVEL, rings.logs), rings, clock.now);
  const app = new Hono();
  app.use("*", observability);
  app.onError(observabilityErrorHandler);
  app.get("/join/:token", () => {
    throw failure;
  });
  const response = await app.request(`/join/${token}`, { headers: { "X-Request-Id": requestId } });
  expect(response.status).toBe(500);
  expect(response.headers.get("X-Request-Id")).toBe(requestId);
  const recorded = rings.traces.get(requestId);
  expect(recorded).toMatchObject({ rootName: "http GET /join/:token", status: "error", totals: { spanCount: 1 } });
  expect(recorded?.spans[0]?.attributes["http.path"]).toBe("/join/:token");
  expect(JSON.stringify(recorded)).not.toContain(token);
  expect(recorded?.spans[0]?.events).toEqual([
    expect.objectContaining({ name: "exception", attributes: { "exception.message": failure.message, "exception.type": "Error" } }),
  ]);
  expect(rings.requests.recent().find((record) => record.id === requestId)).toMatchObject({ status: 500, at: clock.now() });
});

test("a throw from a middleware above the request scope still lands in the request ring on the injected clock", async ({ ids, clock }) => {
  const requestId = `above:${ids.uuid()}`;
  const { observability, observabilityErrorHandler } = createRequestObservability(createLogger(createTestEnv().LOG_LEVEL, rings.logs), rings, clock.now);
  const app = new Hono();
  app.use("*", () => {
    throw new Error("principal-resolution-failure");
  });
  app.use("*", observability);
  app.onError(observabilityErrorHandler);
  app.get("/probe", (c) => c.text("unreached"));
  const response = await app.request("/probe", { headers: { "X-Request-Id": requestId } });
  expect(response.status).toBe(500);
  expect(rings.requests.recent().find((record) => record.id === requestId)).toMatchObject({ path: "/probe", status: 500, durationMs: 0, at: clock.now() });
});

test("cancellation propagates the original reason and ends both spans as errors", async ({ ids }) => {
  const requestId = `cancelled:${ids.uuid()}`;
  const controller = new AbortController();
  const reason = new Error("cancelled-request");
  controller.abort(reason);
  await expect(
    withRequestSpan({ traces: rings.traces, requestId }, ROOT, {}, () =>
      span(CHILD, async () => {
        await Promise.resolve();
        controller.signal.throwIfAborted();
      }),
    ),
  ).rejects.toBe(reason);
  const recorded = rings.traces.get(requestId);
  expect(recorded).toMatchObject({ status: "error", totals: { spanCount: 2 } });
  expect(recorded?.spans.map((entry) => entry.status)).toEqual(["error", "error"]);
  expect(recorded?.spans.find((entry) => entry.name === CHILD)?.events).toEqual([
    expect.objectContaining({ name: "exception", attributes: { "exception.message": reason.message, "exception.type": "Error" } }),
  ]);
});

test("a thrown error's credentials reach no recorded trace, its exception event included", async ({ ids }) => {
  const requestId = `credential-error:${ids.uuid()}`;
  const token = ids.uuid();
  const password = ids.uuid();
  const failure = new Error(`upstream refused Bearer ${token} with password=${password}`);
  await expect(
    withRequestSpan({ traces: rings.traces, requestId }, ROOT, {}, () =>
      span(CHILD, () => {
        throw failure;
      }),
    ),
  ).rejects.toBe(failure);
  const recorded = present(rings.traces.get(requestId));
  const child = present(recorded.spans.find((entry) => entry.name === CHILD));
  const exception = present(child.events.find((event) => event.name === "exception"));
  const shown = String(present(exception.attributes)["exception.message"]);
  expect(shown).toContain("upstream refused Bearer");
  expect(shown).not.toContain(token);
  expect(shown).not.toContain(password);
  expect(JSON.stringify(recorded)).not.toContain(token);
  expect(JSON.stringify(recorded)).not.toContain(password);
});

test("the ring keeps bounded scalar metadata, native arrays and event attributes", async ({ ids }) => {
  const requestId = `metadata:${ids.uuid()}`;
  const long = "metadata".repeat(256);
  await withRequestSpan({ traces: rings.traces, requestId }, ROOT, {}, () =>
    span(CHILD, (active) => {
      active.setAttribute("native.array", ["first", "second"]);
      setSpanAttrs({ detail: spanText(long), count: 2, enabled: true, absent: undefined });
      addSpanEvent("metadata.event", { detail: spanText(long), count: 2, enabled: true });
    }),
  );
  const child = rings.traces.get(requestId)?.spans.find((entry) => entry.name === CHILD);
  expect(child?.attributes).toMatchObject({ "native.array": '["first","second"]', count: 2, enabled: true });
  expect(present(child).attributes).not.toHaveProperty("absent");
  const bounded = child?.attributes["detail"];
  expect(bounded).toBe(`${long.slice(0, 512)}…`);
  expect(child?.events).toEqual([expect.objectContaining({ name: "metadata.event", attributes: { detail: bounded, count: 2, enabled: true } })]);
});

test("a credential in a span name, an event name or the request id reaches no trace record", async ({ ids }) => {
  const own = createObservabilityRings();
  const token = ids.uuid();
  const requestId = `plugin-pubsub:Bearer ${token}`;
  await withRequestSpan({ traces: own.traces, requestId }, `http GET /hooks/Bearer ${token}`, {}, () =>
    span(`${CHILD} Bearer ${token}`, () => {
      addSpanEvent(`${CHILD}.event Bearer ${token}`, { count: 1 });
    }),
  );
  const recorded = present(own.traces.recent(1)[0]);
  expect(recorded.totals.spanCount).toBe(2);
  expect(recorded.rootName).toMatch(/^http GET \/hooks\/Bearer /u);
  expect(recorded.spans.flatMap((entry) => entry.events.map((event) => event.name))).toEqual([expect.stringMatching(/^migration\.child\.event Bearer /u)]);
  expect(JSON.stringify(recorded)).not.toContain(token);
  // The debug route looks a trace up by the id the response stamped, which is the raw one.
  expect(own.traces.get(requestId)).toBe(recorded);
});

test("two client request ids that scrub to one key keep two traces under fresh server ids", async ({ ids, clock }) => {
  const own = createObservabilityRings();
  const { observability, observabilityErrorHandler } = createRequestObservability(createLogger(createTestEnv().LOG_LEVEL, own.logs), own, clock.now);
  const app = new Hono();
  app.use("*", observability);
  app.onError(observabilityErrorHandler);
  app.get("/probe", (c) => c.text("ok"));
  // Each id passes the request-id syntax and is one long mixed run of letters and digits, a credential's shape.
  const sent = [ids.uuid(), ids.uuid()].map((uuid) => `${uuid.replaceAll("-", "")}x`);
  const stamped: string[] = [];
  for (const requestId of sent) {
    const response = await app.request("/probe", { headers: { "X-Request-Id": requestId } });
    stamped.push(present(response.headers.get("X-Request-Id")));
  }
  expect(own.traces.recent(sent.length)).toHaveLength(2);
  expect(nonEmpty(stamped).filter((requestId) => sent.includes(requestId))).toEqual([]);
  expect(new Set(stamped).size).toBe(2);
  for (const requestId of stamped) {
    expect(own.traces.get(requestId)).toMatchObject({ requestId, rootName: "http GET /probe" });
  }
});
