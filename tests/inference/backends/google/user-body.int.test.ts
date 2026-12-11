// The user's own body rides every Gemini request verbatim (D311), an embedding's too: a key the SDK does not model
// reaches the body, a key it models rides once under its own spelling, and a belt-owned key drops loudly. A modelled key
// whose value the SDK would refuse drops with a warning instead of failing the turn, and the route's `includeBody` and
// `excludeBody` pair has the final word, as on every wire.
// @subject packages/inference/src/backends/wire/user-body.ts
// @subject packages/inference/src/backends/google/model.ts
// @subject packages/inference/src/backends/google/embed.ts
// @subject packages/inference/src/backends/google/extras.ts
import type { Capability } from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import { textPart } from "@orb/inference";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { recordRequest, transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, generationCapability, wireConnection } from "../../roles/runtime.fixtures.ts";

const TEXT_FRAME = { candidates: [{ content: { role: "model", parts: [{ text: "Done." }] }, finishReason: "STOP" }] };

/** Google's stream host, recording every POST it answers. */
function recordingHost(recorded: RecordedRequest[]): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "GET") {
      return Response.json({ models: [] });
    }
    recorded.push(await recordRequest(request));
    return new Response(`data: ${JSON.stringify(TEXT_FRAME)}\n\n`, { headers: { "content-type": "text/event-stream" } });
  };
}

test("an unmodelled extras key reaches the Gemini body, a modelled one rides the SDK's spelling, and a belt key drops", async () => {
  const recorded: RecordedRequest[] = [];
  await using root = await createRuntimeRoot({
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "GET") {
        return Response.json({ models: [] });
      }
      recorded.push(await recordRequest(request));
      return new Response(`data: ${JSON.stringify(TEXT_FRAME)}\n\n`, { headers: { "content-type": "text/event-stream" } });
    },
  });
  const labels = { team: "fixture" };
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: "google",
    model: "gemini-3.8-flash",
    capability: generationCapability(),
    extras: { labels, audioTimestamp: true, model: "other-model" },
  });
  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [{ role: "user", content: [textPart("Hello.")] }],
  });

  const [sent] = nonEmpty(recorded);
  expect(sent.body["labels"]).toEqual(labels);
  expect(sent.body).not.toHaveProperty("audioTimestamp");
  expect(sent.body["generationConfig"]).toEqual(expect.objectContaining({ audioTimestamp: true }));
  expect(sent.body).not.toHaveProperty("model");
  const refused = turn.events.flatMap((event) => (event.kind === "warning" && event.code === WARNING_CODE.customParametersIgnored ? [event.key] : []));
  expect(refused).toEqual(["model"]);
});

test("an unmodelled extras key reaches the Gemini embed body too, beside the SDK's own fields", async () => {
  const recorded: RecordedRequest[] = [];
  await using root = await createRuntimeRoot({
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "GET") {
        return Response.json({ models: [] });
      }
      recorded.push(await recordRequest(request));
      return Response.json({ embedding: { values: [0.6, 0.8] } });
    },
  });
  const labels = { team: "fixture" };
  const embedding: Capability = {
    kind: "embedding",
    embedding: { dims: 2, maxInputTokens: 2048, mrl: false, input: ["text"], output: ["vector"], instructionAware: false },
  };
  const connection = await wireConnection(root, {
    task: "embed",
    providerId: "google",
    model: "gemini-embedding-2",
    capability: embedding,
    extras: { labels },
  });
  await root.app.runtime.executor.embed({ signal: new AbortController().signal, connection, input: "a memory" });

  const [sent] = nonEmpty(recorded);
  expect(sent.body["labels"]).toEqual(labels);
  expect(sent.body["content"]).toEqual({ parts: [{ text: expect.stringContaining("a memory") }] });
});

test("a modelled extras key with a value the SDK refuses drops with a warning naming it, and the turn still sends", async () => {
  const recorded: RecordedRequest[] = [];
  await using root = await createRuntimeRoot({ providerFetch: recordingHost(recorded) });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: "google",
    model: "gemini-3.8-flash",
    capability: generationCapability(),
    extras: { safetySettings: [{ category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_EVERYTHING" }], audioTimestamp: true },
  });
  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [{ role: "user", content: [textPart("Hello.")] }],
  });

  expect(turn.reply).toBe("Done.");
  const [sent] = nonEmpty(recorded);
  expect(sent.body).not.toHaveProperty("safetySettings");
  // The control: a modelled key whose value parses still rides the SDK's spelling.
  expect(sent.body["generationConfig"]).toEqual(expect.objectContaining({ audioTimestamp: true }));
  const refused = turn.events.flatMap((event) => (event.kind === "warning" && event.code === WARNING_CODE.customParametersIgnored ? [event.key] : []));
  expect(refused).toEqual(["safetySettings"]);
});

test("the route's includeBody merges over the Gemini body and its excludeBody keys leave it", async () => {
  const recorded: RecordedRequest[] = [];
  await using root = await createRuntimeRoot({ providerFetch: recordingHost(recorded) });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: "google",
    model: "gemini-3.8-flash",
    capability: generationCapability(),
    extras: { labels: { team: "fixture" } },
    transport: { includeBody: { cachedContentTtl: "60s" }, excludeBody: ["labels"] },
  });
  await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [{ role: "user", content: [textPart("Hello.")] }],
  });

  const [sent] = nonEmpty(recorded);
  expect(sent.body["cachedContentTtl"]).toBe("60s");
  expect(sent.body).not.toHaveProperty("labels");
  expect(sent.body["contents"]).toEqual([{ role: "user", parts: [{ text: "Hello." }] }]);
});
