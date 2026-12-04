// The rebuilt package's observer table: the same cells as the old column, driven through the mirror's own fixtures, so
// each side of a diff is produced by the package it names. A cell appears here only when the fixtures behind it drive a
// real turn on this package.
import type { Wire } from "@orb/contracts/inference";
import { CONFORMANCE_WIRES, hasDriver, observeChatArm } from "../conformance/runtime.fixtures.ts";
import type { CellKey, Observation, Observers } from "./harness.ts";
import { cellKeyOf } from "./harness.ts";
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
