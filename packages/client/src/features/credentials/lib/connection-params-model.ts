// The connection editor's server-parameter form: the text a person types for one parameter, the parameter it states,
// and the refusal when it cannot be one. The shape and the knob match are the contract's (`declaredParamWriteSchema`,
// `modelledKnobOf`), so the editor refuses what the server would, before the write.

import type { DeclaredCapability, DeclaredParam, DeclaredParamType, ModelledKnob } from "@orb/contracts/inference";
import { DECLARED_PARAM_TYPES, declaredParamsWriteSchema, declaredParamWriteSchema, isBeltOwnedBodyKey, modelledKnobOf } from "@orb/contracts/inference";

/** One parameter's fields as typed; each part is text until the draft states a parameter. */
export interface ParamDraft {
  readonly type: DeclaredParamType;
  readonly label: string;
  readonly key: string;
  readonly min: string;
  readonly max: string;
  readonly step: string;
  /** Select choices, comma-separated: `value` or `value=Label`. A value that is a plain number is sent as a number. */
  readonly options: string;
  readonly default: string;
}

/** The draft's two states of a switch parameter's default. */
export const TOGGLE_ON = "on";
export const TOGGLE_OFF = "off";

export const EMPTY_PARAM_DRAFT: ParamDraft = { type: "slider", label: "", key: "", min: "", max: "", step: "", options: "", default: "" };

/** Why a draft is not a parameter: a spelling of a knob the preset has, a field the app owns, or a shape the contract refuses. */
export type ParamRefusal =
  | { readonly kind: "knob"; readonly key: string; readonly knob: ModelledKnob }
  | { readonly kind: "owned"; readonly key: string }
  | { readonly kind: "invalid"; readonly message: string };

export type ParamDraftResult = { readonly ok: true; readonly param: DeclaredParam } | { readonly ok: false; readonly refusal: ParamRefusal };

const DRAFT_TEXT_FIELDS = ["label", "key", "min", "max", "step", "options", "default"] as const satisfies readonly (keyof ParamDraft)[];

/** Whether a draft says anything yet; an empty one is not refused, only unfinished. */
export function isEmptyDraft(draft: ParamDraft): boolean {
  return DRAFT_TEXT_FIELDS.every((field) => draft[field] === "") && draft.type === EMPTY_PARAM_DRAFT.type;
}

/** The draft's label for a type, in the order the contract lists them. */
export const PARAM_TYPE_ITEMS: readonly { readonly value: DeclaredParamType; readonly label: string }[] = DECLARED_PARAM_TYPES.map((value) => ({
  value,
  label: { number: "Number", slider: "Slider", toggle: "Switch", select: "Choice", text: "Text" }[value],
}));

function numberOrUndefined(text: string): number | undefined {
  const trimmed = text.trim();
  return trimmed === "" ? undefined : Number(trimmed);
}

/** A typed option or default: a plain number is a number, anything else text. */
function typedValue(text: string): string | number {
  const trimmed = text.trim();
  return trimmed !== "" && String(Number(trimmed)) === trimmed ? Number(trimmed) : trimmed;
}

function optionsOf(text: string): { readonly value: string | number; readonly label?: string }[] {
  return text
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .map((part) => {
      const at = part.indexOf("=");
      return at === -1 ? { value: typedValue(part) } : { value: typedValue(part.slice(0, at)), label: part.slice(at + 1).trim() };
    });
}

function candidateOf(draft: ParamDraft): unknown {
  const base = { type: draft.type, label: draft.label, key: draft.key.trim() };
  const bounds = { min: numberOrUndefined(draft.min), max: numberOrUndefined(draft.max), step: numberOrUndefined(draft.step) };
  switch (draft.type) {
    case "number":
    case "slider":
      return { ...base, ...bounds, default: numberOrUndefined(draft.default) };
    case "toggle":
      return { ...base, default: draft.default === TOGGLE_ON };
    case "select":
      return { ...base, options: optionsOf(draft.options), default: typedValue(draft.default) };
    case "text":
      return { ...base, default: draft.default };
    default:
      return draft.type satisfies never;
  }
}

/** The parameter `draft` states beside the `others` the connection already declares, or the reason it is none. */
export function paramFromDraft(draft: ParamDraft, others: readonly DeclaredParam[]): ParamDraftResult {
  const key = draft.key.trim();
  const knob = modelledKnobOf(key);
  if (knob !== undefined) {
    return { ok: false, refusal: { kind: "knob", key, knob } };
  }
  if (isBeltOwnedBodyKey(key)) {
    return { ok: false, refusal: { kind: "owned", key } };
  }
  const parsed = declaredParamWriteSchema.safeParse(candidateOf(draft));
  if (!parsed.success) {
    return { ok: false, refusal: { kind: "invalid", message: parsed.error.issues.map((issue) => issue.message).join("; ") } };
  }
  const list = declaredParamsWriteSchema.safeParse([...others, parsed.data]);
  return list.success
    ? { ok: true, param: parsed.data }
    : { ok: false, refusal: { kind: "invalid", message: list.error.issues.map((issue) => issue.message).join("; ") } };
}

function defaultTextOf(param: DeclaredParam): string {
  if (param.type === "toggle") {
    return param.default ? TOGGLE_ON : TOGGLE_OFF;
  }
  return String(param.default);
}

/** The draft that edits `param`. */
export function draftOfParam(param: DeclaredParam): ParamDraft {
  const bounds =
    param.type === "number" || param.type === "slider"
      ? { min: String(param.min ?? ""), max: String(param.max ?? ""), step: String(param.step ?? "") }
      : { min: "", max: "", step: "" };
  return {
    ...EMPTY_PARAM_DRAFT,
    ...bounds,
    type: param.type,
    label: param.label,
    key: param.key,
    options:
      param.type === "select"
        ? param.options.map((option) => (option.label === undefined ? String(option.value) : `${String(option.value)}=${option.label}`)).join(", ")
        : "",
    default: defaultTextOf(param),
  };
}

/** The stored block with its parameters replaced; the block states nothing once it holds no other statement. */
export function withDeclaredParams(declared: DeclaredCapability | null, params: readonly DeclaredParam[]): DeclaredCapability | null {
  const { params: _old, ...rest } = declared ?? {};
  const next: DeclaredCapability = params.length === 0 ? rest : { ...rest, params: [...params] };
  return Object.keys(next).length === 0 ? null : next;
}
