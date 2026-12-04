// The rebuilt package's observer tables: the same cells as the old column, driven through the mirror's own fixtures, so
// each side of a diff is produced by the package it names. A cell appears here only when the fixtures behind it drive a
// real turn on this package.
import type { Wire } from "@orb/contracts/inference";
import { googleChatTurn } from "../backends/google/chat-stream.fixtures.ts";
import { chatCompletionsSse, responsesSse, scriptedTurn } from "../backends/openai-compat/raw-tap.fixtures.ts";
import { CONFORMANCE_WIRES, hasDriver, observeChatArm } from "../conformance/runtime.fixtures.ts";
import type { CellKey, Observation, Observers, ReadObserver } from "./harness.ts";
import { cellKeyOf, readObservationOf } from "./harness.ts";
import type { ParityCell } from "./matrix.ts";

function chatCell(wire: Wire): readonly [CellKey, Observers["next"][CellKey]] {
  const cell: Pick<ParityCell, "wire" | "task"> = { wire, task: "chat" };
  const key = cellKeyOf(cell);
  return [
    key,
    async (): Promise<Observation> => {
      const { resolved, body } = await observeChatArm(wire);
      return { resolved, body };
    },
  ];
}

/** Every wire the conformance fixtures drive for chat, on the rebuilt package. */
export const NEXT_OBSERVERS: Observers["next"] = Object.fromEntries(CONFORMANCE_WIRES.filter((wire) => hasDriver(wire, "chat")).map(chatCell));

export const NEXT_READER: ReadObserver = async ({ stream }) => {
  switch (stream.route) {
    case "chat-completions":
      return readObservationOf(await scriptedTurn({ api: "chat-completions", providerId: stream.providerId }, chatCompletionsSse(stream.deltas)));
    case "responses":
      return readObservationOf(await scriptedTurn({ api: "responses" }, responsesSse(stream.frames)));
    case "google":
      return readObservationOf(await googleChatTurn(stream.frames));
    default:
      return assertNeverStream(stream);
  }
};

function assertNeverStream(stream: never): never {
  throw new Error(`a read stream no fixture drives: ${JSON.stringify(stream)}`);
}
