// The old package's observer table: the cells the conformance fixtures can already drive, wired to the parity surface.
// Each entry names the fixture that produces it, so a cell cannot be claimed by a table nobody can run. The new
// package's table stays empty until a port leg adopts its own cells.
import type { Wire } from "@orb/contracts/inference";
import { CONFORMANCE_WIRES, hasDriver, observeChatArm } from "../../inference/conformance/runtime.fixtures.ts";
import type { CellKey, Observation, Observers } from "./harness.ts";
import { cellKeyOf } from "./harness.ts";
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
