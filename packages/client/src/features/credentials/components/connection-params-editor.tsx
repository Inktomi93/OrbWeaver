// The connection editor's "Server parameters": the fields this server takes that the preset has no control for. Each
// parameter is one row; a form below adds one or edits the row it was opened from. A body key that is a spelling of a knob
// the preset already draws is refused here, as the server refuses it, and the refusal points at that knob's own control.
// Only a connection on the user's own server shows the section: a hosted row's server is the vendor's, and the write
// refuses parameters there.

import { ADJUSTED_KNOB_NAMES } from "@orb/contracts/chat";
import type { DeclaredCapability, DeclaredParam, DeclaredParamType } from "@orb/contracts/inference";
import { Button } from "@orb/ui/button";
import { Field } from "@orb/ui/field";
import { Icon, Plus, Trash } from "@orb/ui/icons";
import { Input } from "@orb/ui/input";
import { Row, Stack } from "@orb/ui/layout";
import type { SelectItems } from "@orb/ui/select";
import { Select } from "@orb/ui/select";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { useEffect, useRef, useState } from "react";
import { setActiveSection, setPresetEditorView } from "#state";
import type { ParamDraft, ParamRefusal } from "../lib/connection-params-model.ts";
import {
  draftOfParam,
  EMPTY_PARAM_DRAFT,
  isEmptyDraft,
  PARAM_TYPE_ITEMS,
  paramFromDraft,
  TOGGLE_OFF,
  TOGGLE_ON,
  withDeclaredParams,
} from "../lib/connection-params-model.ts";
import {
  SERVER_PARAM_FIELD_NAMES,
  SERVER_PARAMS_OPEN_PARAMS_NAME,
  SERVER_PARAMS_SECTION_GLOSS,
  SERVER_PARAMS_SECTION_NAME,
  serverParamKnobRefusal,
  serverParamOwnedRefusal,
} from "../lib/credentials-names.ts";

/** The preset editor's Params view, named by its id in the editor's view tuple. */
const PARAMS_VIEW = "params";

const TYPE_ITEMS: SelectItems = PARAM_TYPE_ITEMS;
const TOGGLE_ITEMS: SelectItems = [
  { value: TOGGLE_OFF, label: "Off" },
  { value: TOGGLE_ON, label: "On" },
];

function isRangeType(type: DeclaredParamType): boolean {
  return type === "number" || type === "slider";
}

function refusalLine(refusal: ParamRefusal): string {
  switch (refusal.kind) {
    case "knob":
      return serverParamKnobRefusal(refusal.key, ADJUSTED_KNOB_NAMES[refusal.knob].label);
    case "owned":
      return serverParamOwnedRefusal(refusal.key);
    case "invalid":
      return refusal.message;
    default:
      return refusal satisfies never;
  }
}

function openParams(): void {
  setPresetEditorView(PARAMS_VIEW);
  setActiveSection("presets");
}

function describe(param: DeclaredParam): string {
  return `${param.key} · ${PARAM_TYPE_ITEMS.find((item) => item.value === param.type)?.label ?? param.type}`;
}

interface ParamsBlockProps {
  readonly stored: DeclaredCapability | null;
  readonly busy: boolean;
  readonly onPatch: (part: { readonly declared: DeclaredCapability | null }) => void;
  /** Move focus to the form's first field on arrival: a door asked to add a parameter. */
  readonly focusForm?: boolean | undefined;
}

export function ConnectionParamsBlock({
  ownServer,
  ...props
}: ParamsBlockProps & {
  /** The connection's provider is the user's own server (`auth: endpoint`). */
  readonly ownServer: boolean;
}): ReactElement | null {
  return ownServer ? <ParamsBlock {...props} /> : null;
}

function ParamsBlock({ stored, busy, onPatch, focusForm }: ParamsBlockProps): ReactElement {
  const labelInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focusForm === true) {
      labelInput.current?.focus();
    }
  }, [focusForm]);
  const params = stored?.params ?? [];
  const [draft, setDraft] = useState<ParamDraft>(EMPTY_PARAM_DRAFT);
  // The key of the row the form edits; `null` adds a new one.
  const [editing, setEditing] = useState<string | null>(null);
  const others = params.filter((param) => param.key !== editing);
  const result = paramFromDraft(draft, others);
  const write = (next: readonly DeclaredParam[]): void => onPatch({ declared: withDeclaredParams(stored, next) });
  const reset = (): void => {
    setDraft(EMPTY_PARAM_DRAFT);
    setEditing(null);
  };
  const save = (): void => {
    if (!result.ok) {
      return;
    }
    write(editing === null ? [...params, result.param] : params.map((param) => (param.key === editing ? result.param : param)));
    reset();
  };
  const patch = (part: Partial<ParamDraft>): void => setDraft({ ...draft, ...part });

  return (
    <Stack data-slot="connection-server-params" gap="tight">
      <Text voice="label">{SERVER_PARAMS_SECTION_NAME}</Text>
      <Text voice="gloss">{SERVER_PARAMS_SECTION_GLOSS}</Text>
      {params.map((param) => (
        <Row align="center" data-slot="connection-server-param" data-param-key={param.key} gap="field" justify="between" key={param.key}>
          <Stack gap="tight" grow="fill" minWidth="shrinks">
            <Text voice="label">{param.label}</Text>
            <Text voice="gloss">{describe(param)}</Text>
          </Stack>
          <Button
            aria-label={`Edit ${param.label}`}
            disabled={busy}
            onClick={(): void => {
              setDraft(draftOfParam(param));
              setEditing(param.key);
            }}
            size="sm"
            variant="ghost"
          >
            Edit
          </Button>
          <Button
            aria-label={`Remove ${param.label}`}
            disabled={busy}
            onClick={(): void => write(params.filter((other) => other.key !== param.key))}
            size="sm"
            variant="ghost"
          >
            <Icon icon={Trash} size="sm" />
          </Button>
        </Row>
      ))}
      <Row align="end" gap="field" stackBelow="cq-32" alignBelow="stretch-cq-32">
        <Field className="min-inline-0" grow="fill" label={SERVER_PARAM_FIELD_NAMES.label}>
          <Input
            autoComplete="off"
            onValueChange={(next): void => patch({ label: next })}
            placeholder={ADJUSTED_KNOB_NAMES.mirostatTau.label}
            ref={labelInput}
            value={draft.label}
          />
        </Field>
        <Field className="min-inline-0" grow="fill" label={SERVER_PARAM_FIELD_NAMES.key}>
          <Input autoComplete="off" onValueChange={(next): void => patch({ key: next })} placeholder="mirostat_tau" value={draft.key} />
        </Field>
        <Field className="min-inline-0" label={SERVER_PARAM_FIELD_NAMES.type}>
          {/* eslint-disable-next-line jsx-a11y/control-has-associated-label -- the Field's label names the select through Base UI's field context at render time, as in the bound SelectField. */}
          <Select
            items={TYPE_ITEMS}
            onValueChange={(next): void => patch({ type: PARAM_TYPE_ITEMS.find((item) => item.value === next)?.value ?? draft.type })}
            value={draft.type}
          />
        </Field>
      </Row>
      <TypeFields draft={draft} onPatch={patch} />
      {isEmptyDraft(draft) || result.ok ? null : (
        <Text data-slot="connection-server-param-refusal" tone="warning" voice="gloss">
          {refusalLine(result.refusal)}
        </Text>
      )}
      <Row gap="field">
        <Button disabled={busy || !result.ok} onClick={save} size="sm" variant="outline">
          <Icon icon={Plus} size="sm" />
          {editing === null ? "Add a parameter" : "Save parameter"}
        </Button>
        {!result.ok && result.refusal.kind === "knob" ? (
          <Button onClick={openParams} size="sm" variant="ghost">
            {SERVER_PARAMS_OPEN_PARAMS_NAME}
          </Button>
        ) : null}
        {editing === null ? null : (
          <Button onClick={reset} size="sm" variant="ghost">
            Cancel
          </Button>
        )}
      </Row>
    </Stack>
  );
}

/** The inputs only some controls take: a range's bounds, a choice's list, and the default each states. */
function TypeFields({ draft, onPatch }: { readonly draft: ParamDraft; readonly onPatch: (part: Partial<ParamDraft>) => void }): ReactElement {
  return (
    <Row align="end" gap="field" stackBelow="cq-32" alignBelow="stretch-cq-32">
      {isRangeType(draft.type) ? (
        <>
          <Field className="min-inline-0" grow="fill" label={SERVER_PARAM_FIELD_NAMES.min}>
            <Input autoComplete="off" inputMode="decimal" onValueChange={(next): void => onPatch({ min: next })} value={draft.min} />
          </Field>
          <Field className="min-inline-0" grow="fill" label={SERVER_PARAM_FIELD_NAMES.max}>
            <Input autoComplete="off" inputMode="decimal" onValueChange={(next): void => onPatch({ max: next })} value={draft.max} />
          </Field>
          <Field className="min-inline-0" grow="fill" label={SERVER_PARAM_FIELD_NAMES.step}>
            <Input autoComplete="off" inputMode="decimal" onValueChange={(next): void => onPatch({ step: next })} value={draft.step} />
          </Field>
        </>
      ) : null}
      {draft.type === "select" ? (
        <Field
          className="min-inline-0"
          grow="fill"
          hint="Comma-separated. Write value=Label to show a name. A plain number is sent as a number."
          label={SERVER_PARAM_FIELD_NAMES.options}
        >
          <Input
            autoComplete="off"
            onValueChange={(next): void => onPatch({ options: next })}
            placeholder="0=Off, 1=Mirostat, 2=Mirostat 2"
            value={draft.options}
          />
        </Field>
      ) : null}
      <Field className="min-inline-0" grow="fill" label={SERVER_PARAM_FIELD_NAMES.default}>
        {draft.type === "toggle" ? (
          // eslint-disable-next-line jsx-a11y/control-has-associated-label -- the Field's label names the select through Base UI's field context at render time, as in the bound SelectField.
          <Select
            items={TOGGLE_ITEMS}
            onValueChange={(next): void => onPatch({ default: next ?? TOGGLE_OFF })}
            value={draft.default === TOGGLE_ON ? TOGGLE_ON : TOGGLE_OFF}
          />
        ) : (
          <Input
            autoComplete="off"
            inputMode={isRangeType(draft.type) ? "decimal" : "text"}
            onValueChange={(next): void => onPatch({ default: next })}
            value={draft.default}
          />
        )}
      </Field>
    </Row>
  );
}
