// What a side-generation batch sends and says per item: an item's images ride its user message after its text, every
// item is its own turn, and a warning that repeats across the batch is logged once.
// @subject packages/inference/src/roles/side-gen.ts
import { OPENROUTER_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
import { isPlainObject } from "@orb/kit/guards";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiServer } from "@orb/testkit/node/helpers";
import { vi } from "vitest";
import { createRuntimeRoot, wireConnection } from "./runtime.fixtures.ts";

// Sonnet 5 stays: the batch must raise exactly one warning, and Sonnet 5.5 adds a mandatory-reasoning clamp of its own.
const MODEL = "anthropic/claude-sonnet-5";
const PICTURE = "data:image/png;base64,aGk=";

function warnedCodes(lines: readonly (readonly unknown[])[]): readonly unknown[] {
  return lines.flatMap(([fields]) => (isPlainObject(fields) && fields["event"] === "provider.resolve-warning" ? [fields["code"]] : []));
}

function userContentOf(request: RecordedRequest | undefined): unknown {
  const messages = request?.body["messages"];
  const user = Array.isArray(messages) ? messages.find((message) => isPlainObject(message) && message["role"] === "user") : undefined;
  return isPlainObject(user) ? user["content"] : undefined;
}

test("an item's images ride its user message after its text, and an item with none sends text alone", async () => {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({}), 2);
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  await root.app.runtime.executor.summarize({
    signal: new AbortController().signal,
    connection: await wireConnection(root, { task: "summarize", providerId: OPENROUTER_PROVIDER_ID, model: MODEL }),
    inputs: [
      { systemPrompt: "Summarize.", userPrompt: "A scene with a picture.", images: [PICTURE] },
      { systemPrompt: "Summarize.", userPrompt: "A scene without one." },
    ],
    effort: "none",
    maxTokens: 128,
  });
  // The items run at once, so the requests arrive in either order: each is told apart by its own text.
  const contents = recorded.map(userContentOf);
  expect(contents).toHaveLength(2);
  expect(contents).toContainEqual([
    { type: "text", text: "A scene with a picture." },
    { type: "image_url", ["image_url"]: { url: PICTURE } },
  ]);
  expect(contents).toContainEqual("A scene without one.");
});

test("a warning every item raises is logged once for the batch", async () => {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({}), 3);
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  using warning = vi.spyOn(root.logger, "warn");
  await root.app.runtime.executor.summarize({
    signal: new AbortController().signal,
    // `model` is the belt's own body key, so the user's value is ignored with a warning on every item.
    connection: await wireConnection(root, { task: "summarize", providerId: OPENROUTER_PROVIDER_ID, model: MODEL, extras: { model: "someone-else" } }),
    inputs: [
      { systemPrompt: "Summarize.", userPrompt: "One." },
      { systemPrompt: "Summarize.", userPrompt: "Two." },
      { systemPrompt: "Summarize.", userPrompt: "Three." },
    ],
    effort: "none",
    maxTokens: 128,
  });
  expect(recorded).toHaveLength(3);
  expect(warnedCodes(warning.mock.calls)).toEqual([WARNING_CODE.customParametersIgnored]);
});
