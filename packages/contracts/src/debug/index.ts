// `@orb/contracts/debug` — the JSON the host-gated `/api/_debug/*` routes answer with. These are Hono routes with
// no tRPC procedure, so the schema is the only place the shape is written down; the server builds against the
// inferred types and its readers (the e2e harness) parse with the schemas.

import { brandedId, ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { MESSAGE_ROLES } from "@orb/kit/message-role";
import { z } from "zod";
import { participantKindSchema, participantRoleSchema } from "#chat";
import {
  buddyStepRefSchema,
  chatApiSchema,
  declaredPathSchema,
  modelIdSchema,
  NATIVE_CHAT_APIS,
  providerIdSchema,
  SAMPLER_ENVELOPES,
  wireSchema,
} from "#inference";
import { rpgTraceRecordSchema } from "#rpg";

const chatIdSchema = typeIdSchema(ID_PREFIX.chat);

/** One captured provider request. `body` is the backend's own wire vocabulary, an opaque JSON object that is never
 *  normalized across wires; `api` is the protocol axis, `wire` and `providerId` the runtime's provenance axes. */
export const wireCaptureSchema = z.strictObject({
  chatId: chatIdSchema.optional(),
  /** The buddy build step that sent this request. Absent for a chat turn, which carries `chatId` instead. */
  buddyStep: buddyStepRefSchema.optional(),
  api: z.string(),
  wire: wireSchema,
  providerId: providerIdSchema,
  model: modelIdSchema,
  at: z.number(),
  body: z.record(z.string(), z.unknown()),
  /** What the PROVIDER says it forwarded, when this connection asked it to echo a body back (OpenRouter's
   *  `debug.echo_upstream_body` request option): the same fields plus whatever the provider's routing and caching
   *  rewrote. Absent when the connection did not ask, and when a provider echoes nothing. Scrubbed by the same value
   *  pass as `body`. */
  upstreamBody: z.record(z.string(), z.unknown()).optional(),
  /** The provider's response headers, lower-cased and secret-scrubbed. Absent on a transport failure and on agent-sdk. */
  responseHeaders: z.record(z.string(), z.string()).optional(),
  /** The reply as literal wire text, head-capped; present only with `WIRE_CAPTURE_REPLY=on`. */
  responseBody: z.string().optional(),
});
export type WireCapture = z.infer<typeof wireCaptureSchema>;

/** The `GET /api/_debug/wire/captures` response. */
export const wireCapturesResponseSchema = z.strictObject({
  enabled: z.boolean(),
  count: z.int(),
  captures: z.array(wireCaptureSchema).readonly(),
});
export type WireCapturesResponse = z.infer<typeof wireCapturesResponseSchema>;

/** The route the wire-capture ring is read from. */
export const WIRE_CAPTURES_ROUTE = "/api/_debug/wire/captures";

/** The scoped capture's three routes: its armed state, and the two writes that arm and disarm it. */
export const WIRE_CAPTURE_SCOPE_ROUTES = {
  state: "/api/_debug/wire/capture",
  arm: "/api/_debug/wire/capture/arm",
  disarm: "/api/_debug/wire/capture/disarm",
} as const;

/** The cap on a scope write's body: an arm body is one target and a count, so anything near this is not one. */
export const WIRE_CAPTURE_SCOPE_MAX_BODY_BYTES = 4096;

/** The most turns one scoped capture may be armed for: a scope is a bounded look at a route, never a standing tap. */
const WIRE_CAPTURE_ARM_TURNS_MAX = 100;

/** What a scoped capture is armed for: one connection, or every route that carries the members the match names. A
 *  member the match leaves out matches any route; a `null` member matches a route that states none. */
const captureTargetSchema = z.union([
  z.strictObject({ connectionId: typeIdSchema(ID_PREFIX.userConnection) }),
  z.strictObject({
    route: z.strictObject({
      provider: providerIdSchema.optional(),
      wire: wireSchema.optional(),
      api: chatApiSchema.nullable().optional(),
      path: declaredPathSchema.nullable().optional(),
      nativeChat: z.enum(NATIVE_CHAT_APIS).nullable().optional(),
      samplerEnvelope: z.enum(SAMPLER_ENVELOPES).nullable().optional(),
    }),
  }),
]);

export type CaptureTarget = z.infer<typeof captureTargetSchema>;

/** The `POST /api/_debug/wire/capture/arm` body: capture the target's next `turns` turns. */
export const wireCaptureArmInputSchema = z.strictObject({ target: captureTargetSchema, turns: z.int().min(1).max(WIRE_CAPTURE_ARM_TURNS_MAX) });

/** The `GET /api/_debug/wire/capture` response, and the answer to an arm or a disarm: each armed target with the turns it
 *  still captures, so a spent target is not listed. `scoped` is false when the server runs the whole-server switch or no
 *  capture at all, and then nothing can be armed. */
export const wireCaptureScopeResponseSchema = z.strictObject({
  scoped: z.boolean(),
  armed: z.array(z.strictObject({ target: captureTargetSchema, remaining: z.int().positive() })).readonly(),
});
export type WireCaptureScopeResponse = z.infer<typeof wireCaptureScopeResponseSchema>;

/** The `GET /api/_debug/rpg/traces` response: the recorder ring, oldest first. */
export const rpgTracesResponseSchema = z.strictObject({ count: z.int(), events: z.array(rpgTraceRecordSchema).readonly() });
export type RpgTracesResponse = z.infer<typeof rpgTracesResponseSchema>;

/** The `GET /api/_debug/errors` response: the error ring, whose lines are opaque to the harness (it asserts emptiness). */
export const debugErrorsResponseSchema = z.strictObject({ errors: z.array(z.unknown()).readonly() });
export type DebugErrorsResponse = z.infer<typeof debugErrorsResponseSchema>;

const inspectedParticipantSchema = z.strictObject({
  id: z.string(),
  kind: participantKindSchema,
  role: participantRoleSchema,
  userId: brandedId("UserId").nullable(),
  characterId: typeIdSchema(ID_PREFIX.character).nullable(),
  characterName: z.string().nullable(),
});

const inspectedMessageSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.message),
  seq: z.int(),
  role: z.enum(MESSAGE_ROLES),
  authorUserId: brandedId("UserId").nullable(),
  characterId: typeIdSchema(ID_PREFIX.character).nullable(),
  personaId: typeIdSchema(ID_PREFIX.persona).nullable(),
  selectedVariantId: typeIdSchema(ID_PREFIX.messageVariant).nullable(),
  excludedFromPrompt: z.boolean(),
  content: z.string().nullable(),
  model: z.string().nullable(),
  provider: z.string().nullable(),
});

/** The chat row as the debug dump projects it: the identity, lifecycle and fork columns a reader checks to answer
 *  "did it land". A null `startedAt` is a husk. The server maps the `chats` row into this; `@orb/db` owns the table. */
const inspectedChatSchema = z.strictObject({
  id: chatIdSchema,
  title: z.string().nullable(),
  starred: z.boolean(),
  archived: z.boolean(),
  temporary: z.boolean(),
  startedAt: z.number().nullable(),
  parentChatId: chatIdSchema.nullable(),
  forkedAt: z.number().nullable(),
  createdAt: z.number(),
  updatedAt: z.number(),
});

/** One durable bus event as the debug dump projects it: its replay cursor and discriminant, never the payload. */
const inspectedEventSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.chatEvent),
  seq: z.int(),
  type: z.string(),
  createdAt: z.number(),
});

/** The chat's turn lease as stored: who holds it, when it was taken and when it goes stale. */
const inspectedLockSchema = z.strictObject({
  holder: z.string(),
  acquiredAt: z.number(),
  expiresAt: z.number(),
});

/** The `GET /api/_debug/db/chat/:id` response: a deep dump of one chat's stored state. `lock` is null when no turn holds the room. */
const chatInspectionFields = z.strictObject({
  lock: inspectedLockSchema.nullable(),
  participants: z.array(inspectedParticipantSchema),
  messages: z.array(inspectedMessageSchema),
  sessionFrameCount: z.int(),
  recentEvents: z.array(inspectedEventSchema),
});
export const chatInspectionSchema = z.discriminatedUnion("found", [
  chatInspectionFields.extend({ found: z.literal(false), chat: z.null() }),
  chatInspectionFields.extend({ found: z.literal(true), chat: inspectedChatSchema }),
]);
export type ChatInspection = z.infer<typeof chatInspectionSchema>;
