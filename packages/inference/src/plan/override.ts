import type { DeclaredParam, DeclaredParamValue } from "@orb/contracts/inference";

/** The value a turn sends for `param`: the stored one when it fits the control (a number clamped into the range, a select
 *  value that is still an option), else the default. A value stored under another connection's parameter of the same key
 *  and a different type never reaches the wire. */
export function declaredParamValueOf(param: DeclaredParam, stored: DeclaredParamValue | undefined): DeclaredParamValue {
  switch (param.type) {
    case "number":
    case "slider":
      return typeof stored === "number" ? Math.min(param.max ?? stored, Math.max(param.min ?? stored, stored)) : param.default;
    case "toggle":
      return typeof stored === "boolean" ? stored : param.default;
    case "select":
      return stored !== undefined && param.options.some((option) => option.value === stored) ? stored : param.default;
    case "text":
      return typeof stored === "string" ? stored : param.default;
    default:
      return param satisfies never;
  }
}
