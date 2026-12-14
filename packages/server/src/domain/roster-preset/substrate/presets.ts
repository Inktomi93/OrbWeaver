import type { RulePresetKnobValues } from "@orb/contracts/automation";

/** Deep equality over two resolved knob bags — the re-apply idempotency comparison (a saved cast's rule
 *  vs a room rule's stored provenance). The value union is closed (number | string | list-of-strings), so
 *  this is a total structural compare, not a generic deep-equal. */
export function rulePresetKnobBagsEqual(a: RulePresetKnobValues, b: RulePresetKnobValues): boolean {
  const aKeys = Object.keys(a);
  if (aKeys.length !== Object.keys(b).length) {
    return false;
  }
  return aKeys.every((key) => {
    const left = a[key];
    const right = b[key];
    if (left === undefined || right === undefined) {
      return left === right;
    }
    if (typeof left === "number" || typeof left === "string" || typeof right === "number" || typeof right === "string") {
      return left === right;
    }
    return left.length === right.length && left.every((entry, index) => entry === right[index]);
  });
}
