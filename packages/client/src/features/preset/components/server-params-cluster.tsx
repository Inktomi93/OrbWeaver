// THIS SERVER — the controls for the parameters the Chat connection declares (`declared.params`), drawn from the
// preset's carriage on that connection, so the cluster exists only while that connection is the one read. Each control
// stores its value in the preset under the parameter's body key (`params.serverParams`); a control left alone sends the
// connection's default, which the row says. A value kept for another server's parameter is never drawn and never sent.

import type { DeclaredParam } from "@orb/contracts/inference";
import { Field } from "@orb/ui/field";
import { Input } from "@orb/ui/input";
import { Section } from "@orb/ui/layout";
import { NumberField } from "@orb/ui/number-field";
import type { SelectItems } from "@orb/ui/select";
import { Select } from "@orb/ui/select";
import { Switch } from "@orb/ui/switch";
import type { ReactElement } from "react";
import { useRef } from "react";
import { SettingRowGroup, SettingTrackRow } from "#components";
import type { AppFormInstance } from "#forms/editor";
import type { PresetEditorValues } from "../lib/preset-editor-values.ts";
import { PRESET_SERVER_PARAMS_LABEL, presetServerParamGloss } from "../lib/preset-names.ts";
import { KnobControls, KnobGloss, KnobGrid, KnobLabel } from "./knob-row.tsx";

type AppForm = AppFormInstance<PresetEditorValues>;
type SliderParam = Extract<DeclaredParam, { readonly type: "slider" }>;
type OtherParam = Exclude<DeclaredParam, SliderParam>;

/** The slider arm's step when the connection states none: a hundred positions across the range. */
const SLIDER_POSITIONS = 100;

function isSlider(param: DeclaredParam): param is SliderParam {
  return param.type === "slider";
}

function isOther(param: DeclaredParam): param is OtherParam {
  return param.type !== "slider";
}

function pathOf(param: DeclaredParam): `params.serverParams.${string}` {
  return `params.serverParams.${param.key}`;
}

export function ServerParamsCluster({ form, params }: { readonly form: AppForm; readonly params: readonly DeclaredParam[] }): ReactElement | null {
  if (params.length === 0) {
    return null;
  }
  const sliders = params.filter(isSlider);
  const others = params.filter(isOther);
  return (
    <Section kicker={PRESET_SERVER_PARAMS_LABEL}>
      {sliders.length === 0 ? null : (
        <KnobGrid>
          {sliders.map((param) => (
            <SliderParamRow form={form} key={param.key} param={param} />
          ))}
        </KnobGrid>
      )}
      {others.length === 0 ? null : (
        <SettingRowGroup>
          {others.map((param) => (
            <SettingTrackRow key={param.key}>
              <ParamField form={form} param={param} />
            </SettingTrackRow>
          ))}
        </SettingRowGroup>
      )}
    </Section>
  );
}

function SliderParamRow({ form, param }: { readonly form: AppForm; readonly param: SliderParam }): ReactElement {
  const numberBox = useRef<HTMLInputElement>(null);
  return (
    <form.AppField name={pathOf(param)}>
      {(field): ReactElement => {
        const stored = field.state.value;
        const value = typeof stored === "number" ? stored : undefined;
        return (
          <>
            <KnobLabel hint={undefined} label={param.label} />
            <KnobControls
              bounds={{ min: param.min, max: param.max }}
              describedBy={undefined}
              explicit={value !== undefined}
              ghost={{ value: param.default, gloss: null, modelDecides: false }}
              label={param.label}
              largeStep={undefined}
              max={param.max}
              min={param.min}
              numberBox={numberBox}
              onChange={(next): void => field.handleChange(next)}
              special={undefined}
              step={param.step ?? (param.max - param.min) / SLIDER_POSITIONS}
              storesPastRail={false}
              value={value}
            />
            <KnobGloss glossId={`${field.name}-gloss`} text={presetServerParamGloss(param.key, value === undefined)} tone={undefined} />
          </>
        );
      }}
    </form.AppField>
  );
}

function selectItemsOf(param: Extract<DeclaredParam, { readonly type: "select" }>): SelectItems {
  return param.options.map((option) => ({ value: String(option.value), label: option.label ?? String(option.value) }));
}

/** A control that is not a slider: a number box, a switch, a choice or a text line. */
function ParamField({ form, param }: { readonly form: AppForm; readonly param: OtherParam }): ReactElement {
  return (
    <form.AppField name={pathOf(param)}>
      {(field): ReactElement => {
        const stored = field.state.value;
        const gloss = presetServerParamGloss(param.key, stored === undefined);
        switch (param.type) {
          case "number":
            return (
              <Field hint={gloss} label={param.label}>
                <NumberField
                  aria-label={param.label}
                  max={param.max}
                  min={param.min}
                  onValueChange={(next): void => field.handleChange(next ?? undefined)}
                  placeholder={String(param.default)}
                  step={param.step}
                  value={typeof stored === "number" ? stored : null}
                />
              </Field>
            );
          case "toggle":
            return (
              <Field hint={gloss} label={param.label}>
                <Switch checked={typeof stored === "boolean" ? stored : param.default} onCheckedChange={(checked): void => field.handleChange(checked)} />
              </Field>
            );
          case "select": {
            const current = stored ?? param.default;
            return (
              <Field hint={gloss} label={param.label}>
                {/* eslint-disable-next-line jsx-a11y/control-has-associated-label -- the Field's label names the select through Base UI's field context at render time, as in the bound SelectField. */}
                <Select
                  items={selectItemsOf(param)}
                  onValueChange={(next): void => {
                    const option = param.options.find((candidate) => String(candidate.value) === next);
                    field.handleChange(option?.value);
                  }}
                  value={String(current)}
                />
              </Field>
            );
          }
          case "text":
            return (
              <Field hint={gloss} label={param.label}>
                <Input
                  autoComplete="off"
                  onValueChange={(next): void => field.handleChange(next === "" ? undefined : next)}
                  placeholder={param.default}
                  value={typeof stored === "string" ? stored : ""}
                />
              </Field>
            );
          default:
            return param satisfies never;
        }
      }}
    </form.AppField>
  );
}
