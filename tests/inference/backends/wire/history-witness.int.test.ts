// The history rows' own fields on every route that takes the rows: what each does with a row's `name` and its
// `wireMeta`, beside the same prompt with the speaker written into the text instead. The agent-sdk projection applies
// its route's verdicts before its runner, whose request holds no rows.

import { WARNING_CODE, WIRE_DEFS, WIRES } from "@orb/contracts/inference";
import type { ChatEvent, ChatHistoryMessage } from "@orb/inference";
import { forEachNonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { HISTORY_MESSAGE_WITNESS } from "#inference/backends/wire/history-witness.ts";
import type { ChatArmResult } from "../../conformance/runtime.fixtures.ts";
import { chatCapability, driveChat } from "../../conformance/runtime.fixtures.ts";

const ROW_NAME = "Rowname";
const CLEAR_MARK = "witness-clear-at";
const NAMED_TEXT = "witness-history-named";

const CAPABILITY = chatCapability({
  turns: {
    assistantPrefill: false,
    midConversationSystem: true,
    historySystemRows: false,
    roleHandlingFloor: "strict",
    explicitPromptCache: false,
    clearAt: true,
  },
});
const EARLIER_ROWS: readonly ChatHistoryMessage[] = [
  { role: "user", content: [{ type: "text", text: "witness-history-1" }] },
  { role: "assistant", content: [{ type: "text", text: "witness-history-2" }] },
];
const CLEAR_ROW: ChatHistoryMessage = { role: "system", wireMeta: { clearAt: "next_user_message" }, content: [{ type: "text", text: CLEAR_MARK }] };

/** A clear-at system row, then a named prompt row whose text names no speaker (the names `completion` mode). Gemini
 *  takes system rows at the head only (the SDK refuses a later one), so its clear-at row leads. */
function statedRows(wire: string): readonly ChatHistoryMessage[] {
  const named: ChatHistoryMessage = { role: "user", name: ROW_NAME, content: [{ type: "text", text: NAMED_TEXT }] };
  return wire === "google-generative-ai" ? [CLEAR_ROW, ...EARLIER_ROWS, named] : [...EARLIER_ROWS, CLEAR_ROW, named];
}

/** The same prompt as the names `content` mode leaves it: the speaker in the text, and no `name`. */
const PREFIXED_ROWS: readonly ChatHistoryMessage[] = [...EARLIER_ROWS, { role: "user", content: [{ type: "text", text: `${ROW_NAME}: ${NAMED_TEXT}` }] }];

type HistoryField = keyof (typeof HISTORY_MESSAGE_WITNESS)["anthropic-messages"]["anthropic-messages"];

function someObject(value: unknown, match: (object: Readonly<Record<string, unknown>>) => boolean): boolean {
  if (Array.isArray(value)) {
    return value.some((item) => someObject(item, match));
  }
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const object = Object.fromEntries(Object.entries(value));
  return match(object) || Object.values(object).some((item) => someObject(item, match));
}

/** Whether the turn's wire bodies show the row field. Total over the fields. */
const PROBES: Readonly<Record<HistoryField, (turn: ChatArmResult) => boolean>> = {
  name: ({ captured }) => JSON.stringify(captured).includes(ROW_NAME),
  wireMeta: ({ captured }) => someObject(captured, (object) => "clear_at" in object),
};
const FIELDS = Object.keys(PROBES).filter((key): key is HistoryField => key in PROBES);

function droppedNamed(events: readonly ChatEvent[], field: string): number {
  return events.filter((event) => event.kind === "warning" && event.code === WARNING_CODE.requestFieldDropped && "field" in event && event.field === field)
    .length;
}

const SCRIPT = { deltas: ["seen"], stop: "stop", tokensIn: 9, tokensOut: 3 } as const;

const HISTORY_ROUTES = WIRES.flatMap((wire) => WIRE_DEFS[wire].apis.filter((api) => api !== "agent-sdk").map((api) => ({ wire, api })));

forEachNonEmpty(HISTORY_ROUTES, "history routes", ({ wire, api }) => {
  test(`${wire}/${api}: every carried history row field reaches the wire, and every dropped one is named and absent`, async () => {
    const rows: Readonly<Partial<Record<string, Readonly<Record<HistoryField, string>>>>> = HISTORY_MESSAGE_WITNESS[wire];
    const witness = rows[api];
    if (witness === undefined) {
      throw new Error(`${wire}/${api} has no history witness row`);
    }
    const script = { ...SCRIPT, stop: wire === "anthropic-messages" ? "end_turn" : "stop" };
    const stated = await driveChat({ wire, api }, { script, capability: CAPABILITY, history: statedRows(wire) });
    const verdicts = FIELDS.map((field) => ({
      field,
      dropped: witness[field] !== "carried",
      seen: PROBES[field](stated),
      named: droppedNamed(stated.events, `history.${field}`) > 0,
    }));
    expect(verdicts).toEqual(verdicts.map(({ field, dropped }) => ({ field, dropped, seen: !dropped, named: dropped })));
    // A speaker written into the text reached the model on every route, so nothing was lost and no drop is named.
    const prefixed = await driveChat({ wire, api }, { script, capability: CAPABILITY, history: PREFIXED_ROWS });
    expect({
      spoken: JSON.stringify(prefixed.captured).includes(`${ROW_NAME}: ${NAMED_TEXT}`),
      named: droppedNamed(prefixed.events, "history.name"),
    }).toEqual({
      spoken: true,
      named: 0,
    });
  });
});
