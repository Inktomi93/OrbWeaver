// One Google chat turn against a scripted GenerateContent stream, shared by the Google stream cases: an
// unmodelled candidate part and a blocked response both script their frames through this. The catalog read
// answers empty; the streaming POST replays `frames` as SSE. A provider rejection is RETURNED rather than
// thrown, so a case reads the typed failure and a resolved case reads the turn — a non-provider throw is a
// failure of the fixture's premise and still throws.
import type { ChatHistoryMessage, ChatResult } from "@orb/inference";
import { ProviderError } from "@orb/inference";
import { finiteReplies } from "@orb/testkit/iso";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, generationCapability, wireConnection } from "../../roles/runtime.fixtures.ts";

const MODEL = "gemini-3.8-flash";
const IMAGE_MODEL = "gemini-nano-banana-2.1";

const USER_LINE: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Hello." }] };

interface GoogleTurn {
  readonly turn: ChatResult | undefined;
  readonly rejection: ProviderError | undefined;
}

/** The refusal a case expects. A resolved turn means the case's premise fell over, and reading `.kind` off it
 *  would assert on a field that does not exist. */
export function rejected(rejection: ProviderError | undefined, label: string): ProviderError {
  if (rejection === undefined) {
    throw new Error(`${label}: expected the turn to be refused, but it resolved`);
  }
  return rejection;
}

/** A scripted Google service that replays `frames` as the streaming call's SSE body. */
function googleService(frames: readonly unknown[]): typeof fetch {
  return (input, init) => {
    const request = new Request(input, init);
    if (request.method === "GET") {
      return Promise.resolve(Response.json({ models: [] }));
    }
    const body = frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join("");
    return Promise.resolve(new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }));
  };
}

/** The turn a Google connection produces against `frames`, or the typed refusal it rejected with. */
export async function googleChatTurn(frames: readonly unknown[]): Promise<GoogleTurn> {
  await using root = await createRuntimeRoot({ providerFetch: googleService(frames) });
  const connection = await wireConnection(root, { task: "chat", providerId: "google", model: MODEL, capability: generationCapability() });
  try {
    const turn = await root.app.runtime.executor.runChatTurn({
      signal: new AbortController().signal,
      connection: transcriptConnection(connection),
      params: {},
      systemPrompt: { static: "You are a fixture.", dynamic: "" },
      history: [USER_LINE],
    });
    return { turn, rejection: undefined };
  } catch (error) {
    if (error instanceof ProviderError) {
      return { turn: undefined, rejection: error };
    }
    throw new Error(`the turn rejected with a non-provider failure: ${String(error)}`, { cause: error });
  }
}

/** What `generateImage` rejected with, for a Google image model whose one answer carries `finishReason` and no
 *  picture. A resolved call means the fixture's premise fell over. */
export async function googleImageRejection(finishReason: string): Promise<ProviderError> {
  using replies = finiteReplies("google generateContent", [{ candidates: [{ content: { role: "model", parts: [] }, finishReason }] }]);
  await using root = await createRuntimeRoot({
    providerFetch: (input, init) => {
      const request = new Request(input, init);
      return Promise.resolve(request.method === "GET" ? Response.json({ models: [] }) : Response.json(replies.take()));
    },
  });
  const connection = await wireConnection(root, { task: "generateImage", providerId: "google", model: IMAGE_MODEL });
  try {
    await root.app.runtime.executor.generateImage({
      signal: new AbortController().signal,
      connection,
      prompt: "a blocked scene",
      size: { width: 1024, height: 1024 },
    });
  } catch (error) {
    if (error instanceof ProviderError) {
      return error;
    }
    throw new Error(`generateImage rejected with a non-provider failure: ${String(error)}`, { cause: error });
  }
  throw new Error(`generateImage resolved for finish reason ${finishReason}, so the fixture's premise fell over`);
}
