// backends/wire/history-witness — what each chat route does with each thing a history row states besides its role and
// its parts. Every such field has a verdict per route: carried on the route's own channel, or dropped with the primary
// source that shows the route has no channel for it. The table is total over `ChatHistoryMessage`, so a new row field
// fails `tsc` here until every route names it. A dropped field a row states is reported through
// `historyFieldWarnings` as `request_field_dropped` on `history.<field>`.
//
// Assembly's names pass either writes the speaker into the row text as `Name: ` or sets `name`, never both, so a row
// that states `name` is a row whose speaker is in no text: dropping it loses the speaker, and a row whose speaker rides
// the text states nothing here and warns nothing.

import type { ChatApi, ResolvedWarning, Wire } from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import type { ChatHistoryMessage, ChatRequest } from "#contract";

const DROPPED_PREFIX = "dropped: ";
type Witness = "carried" | `${typeof DROPPED_PREFIX}${string}`;

type HistoryMessageKey = keyof ChatHistoryMessage;
/** The arms that carry the history rows; the agent-sdk projection applies its route's verdicts before its runner. */
type HistoryChatRequestArm = Exclude<ChatRequest, { readonly api: "agent-sdk" }>;

/** The row keys that are the row itself, or a marker for this package, each with what it is instead. */
const HISTORY_MESSAGE_PLUMBING = {
  role: "the row's speaker role, which the route's message shape carries",
  content: "the row's parts, whose drops the converters name per part",
  toolExchange: "a within-turn tool exchange marker the cache-depth axis reads; nothing on the wire",
} as const satisfies Partial<Record<HistoryMessageKey, string>>;

/** Every field a history row states to the model besides its role and parts. */
const HISTORY_MESSAGE_FIELDS = ["name", "wireMeta"] as const satisfies readonly Exclude<HistoryMessageKey, keyof typeof HISTORY_MESSAGE_PLUMBING>[];
type HistoryMessageField = (typeof HISTORY_MESSAGE_FIELDS)[number];

/** A row key that neither list names: `never` while both are complete, and a required key of every route row below. */
type UnlistedHistoryKey = Exclude<HistoryMessageKey, HistoryMessageField | keyof typeof HISTORY_MESSAGE_PLUMBING>;
type HistoryWitness = Readonly<Record<HistoryMessageField, Witness>> & Readonly<Record<UnlistedHistoryKey, Witness>>;

const NAME_IN_TEXT =
  "a row states `name` only where the names mode left its text unprefixed (`completion` on a non-merging role floor); `content` mode and a merging floor write `Name: ` into the text instead";
const CLEAR_AT_BETA =
  "`clearAt` is the Anthropic Messages beta `clear_at` on a system message (`@ai-sdk/anthropic@4.0.85` dist, the system message `clear_at`), and this route has no per-message clear";

export const HISTORY_MESSAGE_WITNESS = {
  "openai-compat": {
    // `name` rides the message's own `name` field (`openai-compat/body.ts`, from `WirePlan.names`).
    "chat-completions": {
      name: "carried",
      wireMeta: `dropped: ${CLEAR_AT_BETA} (https://platform.openai.com/docs/api-reference/chat/create)`,
    },
    responses: {
      name: `dropped: an input message holds only \`content\`, \`role\`, \`phase\` and \`type\` (https://developers.openai.com/api/reference/typescript/resources/responses, EasyInputMessage); ${NAME_IN_TEXT}`,
      wireMeta: `dropped: ${CLEAR_AT_BETA} (https://developers.openai.com/api/reference/resources/responses)`,
    },
  },
  "anthropic-messages": {
    // `clearAt` rides the system message's `clear_at` through the row's provider options (`rowOptionsFor`).
    "anthropic-messages": {
      name: `dropped: a message holds only \`content\` and \`role\` (\`@anthropic-ai/sdk@1.0.0\` messages.d.ts, UserMessageParam and AssistantMessageParam); ${NAME_IN_TEXT}`,
      wireMeta: "carried",
    },
  },
  "google-generative-ai": {
    "google-generative-ai": {
      name: `dropped: a \`Content\` holds only \`role\` and \`parts\` (https://ai.google.dev/api/generate-content#Content); ${NAME_IN_TEXT}`,
      wireMeta: `dropped: ${CLEAR_AT_BETA} (https://ai.google.dev/api/generate-content#Content)`,
    },
  },
  // The projection (`agent-sdk/turn-input.ts`) applies both before the runner sees the request, which holds no history:
  // it stamps a row's name into its seed frame text as `Name: `, and the only system rows this wire takes are the
  // trailing run (no agent-sdk cell declares `historySystemRows`), which rides the per-turn `UserPromptSubmit` hook
  // and never enters the transcript, so a `clearAt` row is gone at the next turn as it asks.
  "agent-sdk": {
    "agent-sdk": {
      name: "carried",
      wireMeta: "carried",
    },
  },
  "local-light": {},
} as const satisfies { readonly [W in Wire]: { readonly [A in ChatApi]?: HistoryWitness } };

/** The rows that make each statement: a participant's name on a user or assistant row (the rows a participant speaks),
 *  and a row hint on any row. */
const HISTORY_STATES: Readonly<Record<HistoryMessageField, (row: ChatHistoryMessage) => boolean>> = {
  name: (row) => row.name !== undefined && row.name.length > 0 && (row.role === "user" || row.role === "assistant"),
  wireMeta: (row) => row.wireMeta?.clearAt !== undefined,
};

/** One `request_field_dropped` warning per history row field the request states on any row and the route has no
 *  channel for, as `history.<field>`. */
export function historyFieldWarnings(req: HistoryChatRequestArm): ResolvedWarning[] {
  const rows: Readonly<Partial<Record<ChatApi, HistoryWitness>>> = HISTORY_MESSAGE_WITNESS[req.connection.wire];
  const witness = rows[req.api];
  if (witness === undefined) {
    return [];
  }
  const route = `${req.connection.providerId} ${req.api}`;
  return HISTORY_MESSAGE_FIELDS.flatMap((field) => {
    const verdict = witness[field];
    const label = `history.${field}`;
    return verdict === "carried" || !req.history.some(HISTORY_STATES[field])
      ? []
      : [{ code: WARNING_CODE.requestFieldDropped, field: label, route, message: `${route}: ${label} was not sent: ${verdict.slice(DROPPED_PREFIX.length)}` }];
  });
}
