// The chat PROTOCOL axis: how a turn is addressed on a wire. Distinct from the wire (how bytes are spelled and parsed)
// and from the provider (who serves them): a wire lists the apis it can speak and a provider row lists a subset.
// A dispatch switch over `api` ends in an exhaustive `never` check, so a member added here fails `tsc` at each one.
// A member ships with a real runner: listing one whose only outcome is a typed refusal at send makes the picker a trap.
// Which models serve an api is capability data (the api-scoped cells), never a provider branch: a row's `apis` is the
// picker's ceiling and the cells are the truth.

import { z } from "zod";

export const CHAT_APIS = ["chat-completions", "responses", "agent-sdk", "anthropic-messages", "google-generative-ai"] as const;
export type ChatApi = (typeof CHAT_APIS)[number];
export const chatApiSchema = z.enum(CHAT_APIS) satisfies z.ZodType<ChatApi>;

/** Stored encoder fingerprints retain this sentinel for a route without a chat protocol. */
export const ENCODER_IDENTITY_NO_API = "none";
const ENCODER_IDENTITY_APIS = [...CHAT_APIS, ENCODER_IDENTITY_NO_API] as const;
export type EncoderIdentityApi = (typeof ENCODER_IDENTITY_APIS)[number];
