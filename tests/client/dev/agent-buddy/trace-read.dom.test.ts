// Entry: `buildAgentBuddy`, the dev bridge's `__orb.buddy(workloadId, limit?)` read. Layer: client dev (dom).
// Red: a caller's non-build id — a chat id, a number, a malformed string — reaching the transport as a cast; a server
// refusal answered as an empty trace; and a happy path whose port did not receive the branded id and the caller's limit.
import type { BuddyTraceRead } from "@orb/contracts/buddy";
import type { WorkloadId } from "@orb/kit/ids";
import { createIdSource, ID_PREFIX } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { AgentBuddyClient } from "#client/dev/agent-buddy/index.ts";
import { buildAgentBuddy } from "#client/dev/agent-buddy/index.ts";

// One deterministic source: the read never inspects an id's body, only its brand, so the same bytes prove the boundary.
const ids = createIdSource((prefix) => `${prefix}_${"0".repeat(26)}`);
const BUILD_ID = ids.typeId(ID_PREFIX.workload);
const TRACE: BuddyTraceRead = { runId: BUILD_ID, records: [], steps: [] };

function clientOf(query: AgentBuddyClient["buddy"]["trace"]["query"]): AgentBuddyClient {
  return { buddy: { trace: { query } } };
}

test("a build id reaches the port branded, with the caller's limit passed only when given", async () => {
  const asked: { readonly workloadId: WorkloadId; readonly limit?: number }[] = [];
  const read = buildAgentBuddy(
    clientOf((params) => {
      asked.push(params);
      return Promise.resolve(TRACE);
    }),
  );
  await expect(read(BUILD_ID)).resolves.toStrictEqual({ ok: true, trace: TRACE });
  await expect(read(BUILD_ID, 5)).resolves.toStrictEqual({ ok: true, trace: TRACE });
  expect(asked).toStrictEqual([{ workloadId: BUILD_ID }, { workloadId: BUILD_ID, limit: 5 }]);
});

test("an id that is not a build id refuses with a sentence and never reaches the transport", async () => {
  let asked = 0;
  const read = buildAgentBuddy(
    clientOf(() => {
      asked += 1;
      return Promise.resolve(TRACE);
    }),
  );
  // The three shapes a page caller gets wrong: another id family, a value that is not a string at all, and a string
  // that is not a TypeID. Each is the schema's refusal, not a cast the transport later fails on.
  for (const wrong of [ids.typeId(ID_PREFIX.chat), 42, "not-a-build-id"]) {
    const answer = await read(wrong);
    expect(answer).toMatchObject({ ok: false });
  }
  expect(asked, "no refused id reached the production read").toBe(0);
});

test("a server refusal answers the server's own sentence, and a sentence-less failure still refuses loudly", async () => {
  const refused = buildAgentBuddy(clientOf(() => Promise.reject(new Error("requires owner privilege"))));
  await expect(refused(BUILD_ID)).resolves.toStrictEqual({ ok: false, reason: "requires owner privilege" });
  // A transport rejection is still an Error, but not always one carrying a sentence a reader can use; replacing its
  // `message` with a non-string is that shape, and the bridge must still refuse loudly rather than answer an empty read.
  const sentenceLost = new Error("the transport rejected the call");
  Object.defineProperty(sentenceLost, "message", { value: 503 });
  const sentenceLess = buildAgentBuddy(clientOf(() => Promise.reject(sentenceLost)));
  await expect(sentenceLess(BUILD_ID)).resolves.toStrictEqual({ ok: false, reason: "the build trace read failed with no sentence" });
});
