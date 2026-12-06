// The provider dialog (Settings → Admin → Providers): adds an admin provider row, or edits one. A COMPONENT so the Dialog
// root is legal. Button-gated over `useAdminProviderForm`; the save parses the form with the provider schema, then sends
// the whole row to create or the changed fields to edit. A refusal keeps the dialog open and says why: on the field it is
// about, marked invalid and described, or in an alert under the fields when it is about the whole row.
// In edit mode the endpoint fields (id, wire, dialect, sign-in, base URL) render disabled: the server refuses to move
// them, because users' keys are sent to that server.

import type { AdminProviderView, ProviderDef } from "@orb/contracts/inference";
import { WIRE_DEFS } from "@orb/contracts/inference";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@orb/ui/collapsible";
import { Fieldset, FieldsetLegend } from "@orb/ui/fieldset";
import { Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import { useQuery } from "@tanstack/react-query";
import type { ReactElement, RefObject } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { DialogFailure, FormDialogPopup, FormDialogRoot } from "#components";
import { useInvalidation, useTRPC } from "#data";
import { PROVIDER_WIRE_LABELS, rethrowUnlessTrpcFailure } from "#lib";
import { useCreateAdminProvider, useUpdateAdminProvider } from "../hooks/use-admin-mutations.ts";
import { useAdminProviderForm } from "../hooks/use-admin-provider-form.ts";
import type { FeatureLeaf } from "../lib/admin-provider-features.ts";
import { featureChoiceItems, ROUTE_FEATURE_LEAVES, SERVER_FEATURE_LEAVES } from "../lib/admin-provider-features.ts";
import type { AdminProviderField, AdminProviderFormValues, AdminProviderProblem, AdminRouteFormValues } from "../lib/admin-provider-model.ts";
import {
  AUTH_ITEMS,
  adminProviderDraft,
  adminProviderFormValuesOf,
  adminProviderPatch,
  adminProviderRefusal,
  CATALOG_ITEMS,
  DIALECT_ITEMS,
  providerTakesBaseUrl,
  WIRE_ITEMS,
  wireApiItems,
  wireTaskItems,
} from "../lib/admin-provider-model.ts";
import {
  ADMIN_ADD_PROVIDER_NAME,
  ADMIN_EDIT_PROVIDER_NAME,
  ADMIN_PROVIDER_APIS_NAME,
  ADMIN_PROVIDER_AUTH_NAME,
  ADMIN_PROVIDER_AUTH_NOTE,
  ADMIN_PROVIDER_BASE_URL_NAME,
  ADMIN_PROVIDER_BASE_URL_PLACEHOLDER,
  ADMIN_PROVIDER_CATALOG_NAME,
  ADMIN_PROVIDER_DIALECT_NAME,
  ADMIN_PROVIDER_DIALOG_NOTE,
  ADMIN_PROVIDER_DOCS_URL_NAME,
  ADMIN_PROVIDER_DOCS_URL_PLACEHOLDER,
  ADMIN_PROVIDER_ENDPOINT_FIXED_NOTE,
  ADMIN_PROVIDER_ID_NAME,
  ADMIN_PROVIDER_ID_NOTE,
  ADMIN_PROVIDER_ID_PLACEHOLDER,
  ADMIN_PROVIDER_LABEL_NAME,
  ADMIN_PROVIDER_LABEL_PLACEHOLDER,
  ADMIN_PROVIDER_METERED_NAME,
  ADMIN_PROVIDER_METERED_NOTE,
  ADMIN_PROVIDER_QUIRKS_NAME,
  ADMIN_PROVIDER_QUIRKS_NOTE,
  ADMIN_PROVIDER_ROUTE_QUIRKS_NAME,
  ADMIN_PROVIDER_ROUTE_QUIRKS_NOTE,
  ADMIN_PROVIDER_SERVES_NAME,
  ADMIN_PROVIDER_SERVES_NOTE,
  ADMIN_PROVIDER_WIRE_NAME,
  adminProviderRouteControlName,
  adminProviderRouteLegend,
  adminProviderSubmitLabel,
} from "../lib/user-admin-names.ts";

export interface AdminProviderDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The row to edit; absent for a new row. */
  readonly editing?: AdminProviderView | undefined;
}

/** The dialog shell; the form body mounts fresh per open (Base UI unmounts closed popups). */
export function AdminProviderDialog({ open, onOpenChange, editing }: AdminProviderDialogProps): ReactElement {
  return (
    <FormDialogRoot onOpenChange={onOpenChange} open={open}>
      <ProviderFormBody editing={editing?.provider} onDone={(): void => onOpenChange(false)} />
    </FormDialogRoot>
  );
}

/** What the last save said, and which attempt said it: a repeat of the same refusal mounts afresh, so it is brought into view again. */
interface Refusals {
  readonly list: readonly AdminProviderProblem[];
  readonly attempt: number;
}

function ProviderFormBody({ editing, onDone }: { readonly editing: ProviderDef | undefined; readonly onDone: () => void }): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const failureShownInline = "the provider dialog's field and alert lines";
  const create = useCreateAdminProvider({ trpc, invalidation, failureShownInline });
  const update = useUpdateAdminProvider({ trpc, invalidation, failureShownInline });
  const [refusals, setRefusals] = useState<Refusals>({ list: [], attempt: 0 });
  const mode = editing === undefined ? "create" : "edit";
  const pending = create.isPending || update.isPending;
  // A non-suspense read: an unresolved config hides the buddy task, never the form.
  const buddyEnabled = useQuery(trpc.settings.getAppSettingsWithOverrides.queryOptions()).data?.resolved.buddyEnabled === true;
  const controls: Record<AdminProviderField, RefObject<HTMLInputElement | null>> = {
    id: useRef<HTMLInputElement>(null),
    label: useRef<HTMLInputElement>(null),
    baseUrl: useRef<HTMLInputElement>(null),
    docsUrl: useRef<HTMLInputElement>(null),
  };
  const lineIds: Record<AdminProviderField, string> = { id: useId(), label: useId(), baseUrl: useId(), docsUrl: useId() };
  // The quirk panels open by the form field that holds their drafts: the server's, or one route's.
  const [openPanels, setOpenPanels] = useState<readonly string[]>([]);
  const togglePanel = (panel: string, open: boolean): void =>
    setOpenPanels((prev) => (open ? [...prev.filter((other) => other !== panel), panel] : prev.filter((other) => other !== panel)));
  const quirkLineBase = useId();
  const quirkProblem = (leafId: string): AdminProviderProblem | undefined => refusals.list.find((problem) => problem.leafId === leafId);
  const clearQuirk = (leafId: string): void => {
    setRefusals((prev) =>
      prev.list.some((problem) => problem.leafId === leafId) ? { ...prev, list: prev.list.filter((problem) => problem.leafId !== leafId) } : prev,
    );
  };
  const problemOn = (field: AdminProviderField): AdminProviderProblem | undefined => refusals.list.find((problem) => problem.field === field);
  const firstMarked = refusals.list.find((problem) => problem.field !== null)?.field;
  // A refusal says its piece on the field it is about and goes when that field is edited, so the line never accuses a value already changed.
  const clear = (field: AdminProviderField): void => {
    setRefusals((prev) =>
      prev.list.some((problem) => problem.field === field) ? { ...prev, list: prev.list.filter((problem) => problem.field !== field) } : prev,
    );
  };
  const marked = (field: AdminProviderField): { readonly invalid?: boolean; readonly describedBy?: string } =>
    problemOn(field) === undefined ? {} : { invalid: true, describedBy: lineIds[field] };
  const lineOn = (field: AdminProviderField): ReactElement | null => {
    const problem = problemOn(field);
    return problem === undefined ? null : (
      <FieldRefusal key={refusals.attempt} control={controls[field]} focus={firstMarked === field} id={lineIds[field]} text={problem.text} />
    );
  };

  const save = async (values: AdminProviderFormValues): Promise<AdminProviderFormValues> => {
    const draft = adminProviderDraft(values);
    if (!draft.ok) {
      setRefusals((prev) => ({ list: draft.problems, attempt: prev.attempt + 1 }));
      // A quirk's refusal sits inside a closed panel, so the panel holding it opens to show it.
      const refusedPanels = draft.problems.flatMap((problem) =>
        problem.leafId === undefined ? [] : [problem.leafId.slice(0, problem.leafId.lastIndexOf("."))],
      );
      if (refusedPanels.length > 0) {
        setOpenPanels((prev) => [...prev.filter((panel) => !refusedPanels.includes(panel)), ...refusedPanels]);
      }
      return values;
    }
    setRefusals((prev) => ({ list: [], attempt: prev.attempt + 1 }));
    try {
      if (editing === undefined) {
        await create.mutateAsync({ provider: draft.draft });
      } else {
        await update.mutateAsync({ providerId: editing.id, patch: adminProviderPatch(editing, draft) });
      }
    } catch (error) {
      // A refusal from the server is said in the dialog; anything else is a fault and goes on up.
      rethrowUnlessTrpcFailure(error);
      setRefusals((prev) => ({ list: [adminProviderRefusal(error)], attempt: prev.attempt + 1 }));
      return values;
    }
    onDone();
    return values;
  };

  const { form } = useAdminProviderForm({
    mountKey: editing === undefined ? "admin-provider-create" : `admin-provider-edit-${editing.id}`,
    serverValues: editing === undefined ? undefined : adminProviderFormValuesOf(editing),
    save,
  });
  const fixed = editing !== undefined;
  const quirkField = (panel: "featureDrafts" | `routes[${number}].featureDrafts`, entry: FeatureLeaf, named: (control: string) => string): ReactElement => {
    const name = `${panel}.${entry.id}` as const;
    const problem = quirkProblem(name);
    const lineId = `${quirkLineBase}-${name}`;
    return (
      <Stack key={entry.id} gap="field">
        <form.AppField name={name} listeners={{ onChange: (): void => clearQuirk(name) }}>
          {(field): ReactElement =>
            entry.control.kind === "enum" || entry.control.kind === "boolean" || entry.control.kind === "switch" ? (
              <field.SelectField label={named(entry.label)} items={featureChoiceItems(entry.control)} />
            ) : (
              <field.TextField
                label={named(entry.label)}
                autoComplete="off"
                {...(entry.control.kind === "list" ? { placeholder: "Separate names with commas" } : {})}
                {...(problem === undefined ? {} : { invalid: true, describedBy: lineId })}
              />
            )
          }
        </form.AppField>
        {problem === undefined ? null : <DialogFailure id={lineId}>{problem.text}</DialogFailure>}
      </Stack>
    );
  };

  const quirkPanel = (
    panel: "featureDrafts" | `routes[${number}].featureDrafts`,
    { name, note, leaves }: { readonly name: string; readonly note: string; readonly leaves: readonly FeatureLeaf[] },
    named: (control: string) => string = (control): string => control,
  ): ReactElement => (
    <Collapsible open={openPanels.includes(panel)} onOpenChange={(open): void => togglePanel(panel, open)}>
      <CollapsibleTrigger width="full">
        <Text voice="label">{named(name)}</Text>
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <Stack gap="row" padding="field">
          <Text cap="prose" voice="gloss">
            {note}
          </Text>
          {leaves.map((entry) => quirkField(panel, entry, named))}
        </Stack>
      </CollapsiblePanel>
    </Collapsible>
  );
  // One route's own fields: its endpoint (chosen at create, fixed after), the apis and tasks it carries, and its quirks.
  // In a row with several routes each control names its route, so assistive tech never hears two controls by one name.
  const routeFields = (route: AdminRouteFormValues, at: number, several: boolean): ReactElement => {
    const named = (control: string): string => (several ? adminProviderRouteControlName(control, at) : control);
    return (
      <>
        <form.AppField name={`routes[${at}].wire`}>
          {(field): ReactElement => <field.SelectField label={named(ADMIN_PROVIDER_WIRE_NAME)} items={WIRE_ITEMS} disabled={fixed} />}
        </form.AppField>
        {WIRE_DEFS[route.wire].takesDialect ? (
          <form.AppField name={`routes[${at}].dialect`}>
            {(field): ReactElement => <field.SelectField label={named(ADMIN_PROVIDER_DIALECT_NAME)} items={DIALECT_ITEMS} disabled={fixed} />}
          </form.AppField>
        ) : null}
        <form.AppField name={`routes[${at}].apis`}>
          {(field): ReactElement => <field.MultiToggleField label={named(ADMIN_PROVIDER_APIS_NAME)} items={wireApiItems(route.wire)} />}
        </form.AppField>
        <form.AppField name={`routes[${at}].serves`}>
          {(field): ReactElement => (
            <field.MultiToggleField
              label={named(ADMIN_PROVIDER_SERVES_NAME)}
              description={ADMIN_PROVIDER_SERVES_NOTE}
              items={wireTaskItems(route.wire, buddyEnabled, editing?.routes[at]?.serves ?? [])}
            />
          )}
        </form.AppField>
        {quirkPanel(
          `routes[${at}].featureDrafts`,
          { name: ADMIN_PROVIDER_ROUTE_QUIRKS_NAME, note: ADMIN_PROVIDER_ROUTE_QUIRKS_NOTE, leaves: ROUTE_FEATURE_LEAVES },
          named,
        )}
      </>
    );
  };

  return (
    <FormDialogPopup
      description={ADMIN_PROVIDER_DIALOG_NOTE}
      submit={{
        label: adminProviderSubmitLabel(mode, pending),
        disabled: pending,
        onSubmit: (): void => {
          form.handleSubmit().catch(rethrowUnlessTrpcFailure);
        },
      }}
      title={editing === undefined ? ADMIN_ADD_PROVIDER_NAME : ADMIN_EDIT_PROVIDER_NAME}
    >
      {fixed ? (
        <Text cap="prose" voice="gloss">
          {ADMIN_PROVIDER_ENDPOINT_FIXED_NOTE}
        </Text>
      ) : null}
      <form.AppField name="id" listeners={{ onChange: (): void => clear("id") }}>
        {(field): ReactElement => (
          <field.TextField
            label={ADMIN_PROVIDER_ID_NAME}
            description={ADMIN_PROVIDER_ID_NOTE}
            placeholder={ADMIN_PROVIDER_ID_PLACEHOLDER}
            autoComplete="off"
            disabled={fixed}
            inputRef={controls.id}
            {...marked("id")}
          />
        )}
      </form.AppField>
      {lineOn("id")}
      <form.AppField name="label" listeners={{ onChange: (): void => clear("label") }}>
        {(field): ReactElement => (
          <field.TextField
            label={ADMIN_PROVIDER_LABEL_NAME}
            placeholder={ADMIN_PROVIDER_LABEL_PLACEHOLDER}
            autoComplete="off"
            inputRef={controls.label}
            {...marked("label")}
          />
        )}
      </form.AppField>
      {lineOn("label")}
      <form.AppField name="auth">
        {(field): ReactElement => (
          <field.SelectField label={ADMIN_PROVIDER_AUTH_NAME} description={ADMIN_PROVIDER_AUTH_NOTE} items={AUTH_ITEMS} disabled={fixed} />
        )}
      </form.AppField>
      <form.Subscribe selector={(state): AdminProviderFormValues["routes"] => state.values.routes}>
        {(routes): ReactElement => (
          <>
            <form.Subscribe selector={(state): AdminProviderFormValues["auth"] => state.values.auth}>
              {(auth): ReactElement | null =>
                providerTakesBaseUrl(
                  routes.map((route) => route.wire),
                  auth,
                ) ? (
                  <>
                    <form.AppField name="baseUrl" listeners={{ onChange: (): void => clear("baseUrl") }}>
                      {(field): ReactElement => (
                        <field.TextField
                          label={ADMIN_PROVIDER_BASE_URL_NAME}
                          placeholder={ADMIN_PROVIDER_BASE_URL_PLACEHOLDER}
                          autoComplete="off"
                          disabled={fixed}
                          inputRef={controls.baseUrl}
                          {...marked("baseUrl")}
                        />
                      )}
                    </form.AppField>
                    {lineOn("baseUrl")}
                  </>
                ) : null
              }
            </form.Subscribe>
            {routes.length === 1
              ? routeFields(routes[0], 0, false)
              : routes.map((route, at) => (
                  // The inset and its start hairline are the route's visible boundary: the row-level fields after the last
                  // route sit outside it.
                  <Stack data-slot="admin-provider-route" divider="start" gap="field" indent={true} key={`${route.wire}-${route.path}-${String(at)}`}>
                    <Fieldset>
                      <FieldsetLegend>{adminProviderRouteLegend(at, PROVIDER_WIRE_LABELS[route.wire], route.path)}</FieldsetLegend>
                      {routeFields(route, at, true)}
                    </Fieldset>
                  </Stack>
                ))}
          </>
        )}
      </form.Subscribe>
      <form.AppField name="catalog">{(field): ReactElement => <field.SelectField label={ADMIN_PROVIDER_CATALOG_NAME} items={CATALOG_ITEMS} />}</form.AppField>
      <form.AppField name="metered">
        {(field): ReactElement => <field.SwitchField label={ADMIN_PROVIDER_METERED_NAME} description={ADMIN_PROVIDER_METERED_NOTE} />}
      </form.AppField>
      <form.AppField name="docsUrl" listeners={{ onChange: (): void => clear("docsUrl") }}>
        {(field): ReactElement => (
          <field.TextField
            label={ADMIN_PROVIDER_DOCS_URL_NAME}
            placeholder={ADMIN_PROVIDER_DOCS_URL_PLACEHOLDER}
            autoComplete="off"
            inputRef={controls.docsUrl}
            {...marked("docsUrl")}
          />
        )}
      </form.AppField>
      {lineOn("docsUrl")}
      {quirkPanel("featureDrafts", { name: ADMIN_PROVIDER_QUIRKS_NAME, note: ADMIN_PROVIDER_QUIRKS_NOTE, leaves: SERVER_FEATURE_LEAVES })}
      {refusals.list
        .filter((problem) => problem.field === null && problem.leafId === undefined)
        .map((problem) => (
          <DialogFailure key={`${String(refusals.attempt)}-${problem.text}`}>{problem.text}</DialogFailure>
        ))}
    </FormDialogPopup>
  );
}

/** A refusal said under the field it is about, which it names as its error; it mounts per refusal, so the first one takes focus to its field. */
function FieldRefusal({
  id,
  text,
  control,
  focus,
}: {
  readonly id: string;
  readonly text: string;
  readonly control: RefObject<HTMLInputElement | null>;
  readonly focus: boolean;
}): ReactElement {
  // Read once: an edit that clears a neighbour's line must not hand focus to this field while the admin types elsewhere.
  const [takesFocus] = useState(focus);
  useEffect(() => {
    if (takesFocus) {
      control.current?.focus({ preventScroll: true });
    }
  }, [control, takesFocus]);
  return <DialogFailure id={id}>{text}</DialogFailure>;
}
