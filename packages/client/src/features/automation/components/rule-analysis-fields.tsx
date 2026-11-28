import { ANALYSIS_APPLY_MODES } from "@orb/contracts/automation";
import type { ChatId } from "@orb/kit/ids";
import { Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { SettingSwitchRow } from "#components";
import type { AutosaveSession } from "#forms/editor";
import { touchedFieldError } from "#forms/editor";
import { ruleMacroSuggestions } from "#lib";
import {
  RULE_GUIDANCE_OUTPUT_NAME,
  RULE_OUTPUTS_NAME,
  RULE_REWRITE_OUTPUT_NAME,
  RULE_SCORE_VARIABLE_NAME,
  RULE_SUGGESTED_TURNS_NAME,
  RULE_WORLD_BOOK_NAME,
} from "../lib/automation-names.ts";
import type { RuleEditorValues } from "../lib/contract/rule-editor.ts";
import { RuleBookField } from "./rule-book-field.tsx";
import { RuleOptionalField } from "./rule-optional-field.tsx";

const APPLY_ITEMS = ANALYSIS_APPLY_MODES.map((value) => ({ value, label: value === "direct" ? "Apply directly" : "Ask the host first" }));

/** Route absence is the output gate; disabling a route removes it from the authored action. */
export function RuleAnalysisFields({
  form,
  index,
  action,
  chatId,
}: {
  readonly form: AutosaveSession<RuleEditorValues>["form"];
  readonly index: number;
  readonly action: Extract<RuleEditorValues["actions"][number], { type: "run_analysis" }>;
  readonly chatId: ChatId | null;
}): ReactElement {
  const confirming = [
    action.routes.steer?.apply === "confirm" ? RULE_GUIDANCE_OUTPUT_NAME : null,
    action.routes.lore?.apply === "confirm" ? RULE_WORLD_BOOK_NAME : null,
    action.routes.suggest === undefined ? null : RULE_SUGGESTED_TURNS_NAME,
    action.routes.rewrite === undefined ? null : RULE_REWRITE_OUTPUT_NAME,
  ].filter((name) => name !== null);
  return (
    <Stack gap="block">
      <form.AppField name={`actions[${index}].brief`}>
        {(field): ReactElement => <field.MacroField label="Analysis brief" suggestions={ruleMacroSuggestions(chatId !== null)} />}
      </form.AppField>
      <form.AppField name={`actions[${index}].steer`}>
        {(field): ReactElement => (
          <RuleOptionalField
            name="standing direction"
            onAdd={(): void => field.handleChange("")}
            onRemove={(): void => field.handleChange(undefined)}
            value={field.state.value}
          >
            <field.MacroField label="Standing direction" suggestions={ruleMacroSuggestions(chatId !== null)} />
          </RuleOptionalField>
        )}
      </form.AppField>
      <Text voice="gloss">
        Enable at least one output route. Only one route may ask for confirmation. Analysis is unavailable while this chat has an active game.
      </Text>
      <Stack gap="block" role="group" aria-label={RULE_OUTPUTS_NAME}>
        <Text voice="label">{RULE_OUTPUTS_NAME}</Text>
        <form.AppField name={`actions[${index}].routes.steer`}>
          {(field): ReactElement => (
            <SettingSwitchRow
              label={RULE_GUIDANCE_OUTPUT_NAME}
              checked={field.state.value !== undefined}
              onChange={(checked): void => field.handleChange(checked ? { apply: "direct" } : undefined)}
            />
          )}
        </form.AppField>
        {action.routes.steer === undefined ? null : (
          <form.AppField name={`actions[${index}].routes.steer.apply`}>
            {(field): ReactElement => <field.SelectField label="Guidance application" items={APPLY_ITEMS} />}
          </form.AppField>
        )}
        <form.AppField name={`actions[${index}].routes.lore`}>
          {(field): ReactElement => (
            <SettingSwitchRow
              label={RULE_WORLD_BOOK_NAME}
              checked={field.state.value !== undefined}
              onChange={(checked): void => field.handleChange(checked ? { apply: "confirm", bookId: "" } : undefined)}
            />
          )}
        </form.AppField>
        {action.routes.lore === undefined ? null : (
          <>
            <form.AppField name={`actions[${index}].routes.lore.bookId`}>
              {(field): ReactElement => (
                <RuleBookField
                  error={touchedFieldError(field.state.meta)}
                  onBlur={field.handleBlur}
                  chatId={chatId}
                  value={field.state.value ?? ""}
                  onChange={field.handleChange}
                />
              )}
            </form.AppField>
            <form.AppField name={`actions[${index}].routes.lore.apply`}>
              {(field): ReactElement => <field.SelectField label="World book application" items={APPLY_ITEMS} />}
            </form.AppField>
          </>
        )}
        <form.AppField name={`actions[${index}].routes`}>
          {(field): ReactElement => (
            <Stack gap="tight">
              <SettingSwitchRow
                label={RULE_SUGGESTED_TURNS_NAME}
                checked={action.routes.suggest !== undefined}
                onChange={(checked): void => {
                  const { suggest: _removed, ...rest } = action.routes;
                  field.handleChange(checked ? { ...rest, suggest: {} } : rest);
                }}
              />
              <SettingSwitchRow
                label={RULE_REWRITE_OUTPUT_NAME}
                checked={action.routes.rewrite !== undefined}
                onChange={(checked): void => {
                  const { rewrite: _removed, ...rest } = action.routes;
                  field.handleChange(checked ? { ...rest, rewrite: {} } : rest);
                }}
              />
            </Stack>
          )}
        </form.AppField>
        <form.AppField name={`actions[${index}].routes.vars`}>
          {(field): ReactElement => (
            <SettingSwitchRow
              label={RULE_SCORE_VARIABLE_NAME}
              checked={field.state.value !== undefined}
              onChange={(checked): void => field.handleChange(checked ? { key: "" } : undefined)}
            />
          )}
        </form.AppField>
        {action.routes.vars === undefined ? null : (
          <form.AppField name={`actions[${index}].routes.vars.key`}>
            {(field): ReactElement => (
              <field.TextField
                label="Score variable name"
                description="Only the bounded numeric score is published to chat variables, not the analysis prose."
              />
            )}
          </form.AppField>
        )}
        {confirming.length > 1 ? (
          <Text tone="destructive" role="alert">
            {confirming.join(" and ")} each ask for confirmation. Only one route may.
          </Text>
        ) : null}
      </Stack>
    </Stack>
  );
}
