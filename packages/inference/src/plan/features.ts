import type { EchoSpelling, NativeChatApi, NativeChatDef, UpstreamEcho } from "@orb/contracts/inference";

/** What each native chat route does that the `/v1` route does not. The transport that speaks it is
 *  `NATIVE_CHAT_TRANSPORTS` in `packages/inference/src/backends/openai-compat/model.ts`. */
export const NATIVE_CHAT_DEFS: Readonly<Record<NativeChatApi, NativeChatDef>> = {
  ollama: { sendsWindow: true, takesThink: true },
  none: { sendsWindow: false, takesThink: false },
};

/** Each echo's spelling. The wire capture reads a row and never a vendor's field name. */
export const ECHO_SPELLINGS: Readonly<Record<UpstreamEcho, EchoSpelling>> = {
  // The request field, and the same path on the stream's first frame.
  "openrouter-debug": { ask: ["debug", "echo_upstream_body"], answer: ["debug", "echo_upstream_body"] },
};
