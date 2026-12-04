// The old package's observer tables: the request cells the conformance fixtures can already drive, and its reader of a
// scripted vendor stream, wired to the parity surface through the old package's own fixtures.
import type { Wire } from "@orb/contracts/inference";
import { googleChatTurn } from "../../inference/backends/google/chat-stream.fixtures.ts";
import { chatCompletionsSse, responsesSse, scriptedTurn } from "../../inference/backends/openai-compat/raw-tap.fixtures.ts";
import { CONFORMANCE_WIRES, hasDriver, observeChatArm } from "../../inference/conformance/runtime.fixtures.ts";
import type { CellKey, Observation, Observers, ReadObserver } from "./harness.ts";
import { cellKeyOf, readObservationOf } from "./harness.ts";
import type { ParityCell } from "./matrix.ts";

function chatCell(wire: Wire): readonly [CellKey, Observers["old"][CellKey]] {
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

/** Every wire the conformance fixtures drive for chat, and only those: `hasDriver` is the same predicate the fixtures'
 *  own applicability suite holds, so a cell here is one a real turn already runs. */
export const OLD_OBSERVERS: Observers["old"] = Object.fromEntries(CONFORMANCE_WIRES.filter((wire) => hasDriver(wire, "chat")).map(chatCell));

export const OLD_READER: ReadObserver = async ({ stream }) => {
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
