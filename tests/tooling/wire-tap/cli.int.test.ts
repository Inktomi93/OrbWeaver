// @instrument-proof: a loopback fixture server emitting two scripted tRPC-SSE frames (the
// sdk-hook-wire-probe capture-server idiom — no dev-stack dependency) must be reported FRAME-FOR-FRAME
// by the real tap: attach POST answered, both planted payloads printed, clean exit on the `return`
// event. Silence-on-connect cannot read as proof of events, so the assertions name the planted frames.
// The wire grammar below is @trpc/server's own sseStreamConsumer contract (connected/ping/return named
// events + default `message` events whose SSE id is the envelope ordinal), read from the installed
// v11.23 source.
import type { IncomingMessage, Server } from "node:http";
import { createServer } from "node:http";
import { CSRF_HEADER } from "@orb/contracts/identity";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds } from "@orb/testkit/iso";
import type { CliResult, ToolFixtures } from "@orb/testkit/tooling";
import { expect, test } from "@orb/testkit/tooling";
import { scaledBudget } from "../_load-budget.ts";

const CLI_TIMEOUT_MS = scaledBudget(30_000);
const TAP_COOKIE = "orb_session_insecure=tap-cookie";
const ids = createSeededIds();
const TAPPED_CHAT = ids.typeId(ID_PREFIX.chat);
const OTHER_CHAT = ids.typeId(ID_PREFIX.chat);

/** The same wire, with the frames removed: a stream that opens and closes having delivered NOTHING —
 *  which the op's own header says can mean "not a member", not only "no events" (#409). */
const SILENT_SSE_BODY = ["event: connected", "data: {}", "", "event: return", "data: {}", "", ""].join("\n");

/** A stream the server cut before its `return` event: one frame, then the body ends. */
const EARLY_END_SSE_BODY = ["event: connected", "data: {}", "", "id: 1", 'data: {"channel":"chat","seq":7,"event":{"type":"planted-frame-one"}}', "", ""].join(
  "\n",
);

const SSE_BODY = [
  "event: connected",
  "data: {}",
  "",
  "id: 1",
  'data: {"channel":"chat","seq":7,"event":{"type":"planted-frame-one"}}',
  "",
  "id: 2",
  'data: {"channel":"chat","seq":8,"event":{"type":"planted-frame-two"}}',
  "",
  "event: return",
  "data: {}",
  "",
  "",
].join("\n");

/** The status the fixture refuses a connect with, or `null` to serve it. */
function connectRefusal(req: IncomingMessage, cookie: string | undefined): number | null {
  if (req.method !== "POST") {
    return HTTP_STATUS.methodNotAllowed;
  }
  return req.headers[CSRF_HEADER] === undefined || (cookie !== undefined && req.headers.cookie !== cookie) ? HTTP_STATUS.forbidden : null;
}

/** The loopback stand-in for the dev stack: answers the attach POST with a batched tRPC result and the
 *  connect with the scripted SSE stream. It refuses a connect without the CSRF header, and a connect that is not
 *  a POST, because the app's client opens the stream as a JSON POST and the tap must too. `cookie`, when set, is
 *  the one the connect must carry. */
function fixtureServer(body: string = SSE_BODY, cookie?: string): Promise<{ server: Server; port: number }> {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      const url = req.url ?? "";
      if (req.method === "POST" && url.includes("stream.attach")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end('[{"result":{"data":{"ok":true}}}]');
        return;
      }
      const refusal = url.includes("stream.connect") ? connectRefusal(req, cookie) : null;
      if (refusal !== null) {
        res.writeHead(refusal);
        res.end();
        return;
      }
      if (url.includes("stream.connect")) {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
        res.end(body);
        return;
      }
      res.writeHead(404);
      res.end();
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, port: typeof addr === "object" && addr !== null ? addr.port : 0 });
    });
  });
}

test("the tap reports the planted frames frame-for-frame and exits clean on `return`", async ({ runCli }) => {
  const { server, port } = await fixtureServer();
  try {
    const res = await runCli("wire-tap", ["sse", TAPPED_CHAT], {
      timeoutMs: CLI_TIMEOUT_MS,
      // biome-ignore lint/style/useNamingConvention: SSE_TAP_BASE is the tap's own env-var spelling.
      env: { SSE_TAP_BASE: `http://127.0.0.1:${port}` },
    });
    expect(res.stdout).toContain("connection open");
    expect(res.stdout).toContain("seq=7  planted-frame-one");
    expect(res.stdout).toContain("seq=8  planted-frame-two");
    expect(res.stdout).toContain("connection closed");
    // The denominator (#409): the clean exit is only a receipt if frames were actually delivered.
    expect(res.stdout).toContain("frames=2");
    await expect(res).toExitWith(0);
  } finally {
    server.close();
  }
});

// @instrument-absence-proof: a stream that delivered NO frames must report the empty population out loud,
// never a bare clean exit that reads as "the wire was quiet and fine".
test("a stream that delivered NO frames reports an empty population, never a bare clean exit", async ({ runCli }) => {
  // ZERO HYGIENE (#409): a silent tap is a LEGITIMATE outcome (a quiet-but-healthy room), so it is not
  // a tool error — but the run must say the frame population was empty, and repeat the withhold caveat
  // the op's header carries: silence can mean "not a member", not only "no events".
  const { server, port } = await fixtureServer(SILENT_SSE_BODY);
  try {
    const res = await runCli("wire-tap", ["sse", TAPPED_CHAT], {
      timeoutMs: CLI_TIMEOUT_MS,
      // biome-ignore lint/style/useNamingConvention: SSE_TAP_BASE is the tap's own env-var spelling.
      env: { SSE_TAP_BASE: `http://127.0.0.1:${port}` },
    });
    expect(res.stdout).toContain("frames=0");
    expect(res.stdout).toContain("NO frames");
    await expect(res).toExitWith(0);
  } finally {
    server.close();
  }
});

test("a stream that ends before its `return` event exits non-zero and names the early end", async ({ runCli }) => {
  const { server, port } = await fixtureServer(EARLY_END_SSE_BODY);
  try {
    const res = await runCli("wire-tap", ["sse", TAPPED_CHAT], {
      timeoutMs: CLI_TIMEOUT_MS,
      // biome-ignore lint/style/useNamingConvention: SSE_TAP_BASE is the tap's own env-var spelling.
      env: { SSE_TAP_BASE: `http://127.0.0.1:${port}` },
    });
    expect(res.stdout).toContain("seq=7  planted-frame-one");
    expect(res.stderr).toContain("ended before");
    expect(res.stdout).not.toContain("connection closed");
    await expect(res).toExitWith(1);
  } finally {
    server.close();
  }
});

test("the fixture refuses a connect sent as GET, so the frame cases prove the tap POSTs", async () => {
  const { server, port } = await fixtureServer();
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/trpc/stream.connect`, { headers: { [CSRF_HEADER]: "1" } });
    expect(response.status).toBe(HTTP_STATUS.methodNotAllowed);
  } finally {
    server.close();
  }
});

test("the operator's cookie rides the connect, so a cookie-mode stack admits the tap", async ({ runCli }) => {
  const { server, port } = await fixtureServer(SSE_BODY, TAP_COOKIE);
  try {
    const res = await runCli("wire-tap", ["sse", TAPPED_CHAT], {
      timeoutMs: CLI_TIMEOUT_MS,
      // biome-ignore lint/style/useNamingConvention: SSE_TAP_BASE and SSE_TAP_COOKIE are the tap's own env-var spellings.
      env: { SSE_TAP_BASE: `http://127.0.0.1:${port}`, SSE_TAP_COOKIE: TAP_COOKIE },
    });
    expect(res.stdout).toContain("frames=2");
    await expect(res).toExitWith(0);
  } finally {
    server.close();
  }
});

test("a missing chatId is CLI misuse", async ({ runCli }) => {
  const res = await runCli("wire-tap", ["sse"]);
  await expect(res).toExitWith(3);
});

test("an id that is not a chat id is CLI misuse, never a tap of a room that cannot exist", async ({ runCli }) => {
  const res = await runCli("wire-tap", ["sse", ids.typeId(ID_PREFIX.message)]);
  expect(res.stderr).toContain("is not a chat id");
  await expect(res).toExitWith(3);
});

test("an unknown subcommand is CLI misuse", async ({ runCli }) => {
  const res = await runCli("wire-tap", ["tcpdump"]);
  await expect(res).toExitWith(3);
});

// ── the captures op's RECORDER-STATE arms (#412) ────────────────────────────────────────────────────────
// The whole point of the server-side `enabled` field: a zero row count means two opposite things, and until
// the endpoint reported its own state this op could only caveat and exit clean on both. These three pins are
// the exit contract for the three states — an off recorder and a pre-#412 server are apparatus absence
// (exit 2, "the run is NOT a verdict"), a live recorder with no traffic is an honest zero (exit 0).

/** A loopback stand-in for `/api/_debug/wire/captures` serving one scripted payload. */
function capturesServer(payload: Record<string, unknown>): Promise<{ server: Server; port: number }> {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      if ((req.url ?? "").includes("/api/_debug/wire/")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(payload));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, port: typeof addr === "object" && addr !== null ? addr.port : 0 });
    });
  });
}

async function runCaptures(runCli: ToolFixtures["runCli"], payload: Record<string, unknown>): Promise<CliResult> {
  const { server, port } = await capturesServer(payload);
  try {
    // biome-ignore lint/style/useNamingConvention: WIRE_TAP_BASE is the op's own env-var spelling.
    return await runCli("wire-tap", ["captures"], { env: { WIRE_TAP_BASE: `http://127.0.0.1:${port}` } });
  } finally {
    server.close();
  }
}

test("recorder OFF is apparatus absence — exit 2, whatever the row count says", async ({ runCli }) => {
  const res = await runCaptures(runCli, { enabled: false, count: 0, captures: [] });
  expect(res.stderr).toContain("recorder is OFF");
  expect(res.stdout).toContain("recorder=off");
  await expect(res).toExitWith(2);
});

test("recorder ON with zero rows is an HONEST empty — exit 0 with the count", async ({ runCli }) => {
  const res = await runCaptures(runCli, { enabled: true, count: 0, captures: [] });
  expect(res.stdout).toContain("recorder=on");
  expect(res.stdout).toContain("rows=0");
  expect(res.stderr).not.toContain("recorder is OFF");
  await expect(res).toExitWith(0);
});

test("a server that publishes NO enabled field cannot be interpreted — exit 2, named as such", async ({ runCli }) => {
  const res = await runCaptures(runCli, { count: 0, captures: [] });
  expect(res.stderr).toContain("no `enabled` field");
  expect(res.stdout).toContain("recorder=unreported");
  await expect(res).toExitWith(2);
});

test("trailing tokens after the chatId are misuse, never a silently single-room tap", async ({ runCli }) => {
  // They used to be dropped, so `sse-tap a b` tapped only room `a` while the operator read the
  // transcript as covering both (#971).
  const res = await runCli("wire-tap", ["sse", TAPPED_CHAT, OTHER_CHAT]);
  await expect(res).toExitWith(3);
});
