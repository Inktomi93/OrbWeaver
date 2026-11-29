// A form-level validator TanStack Form calls returns its errors as `{ form, fields }`, and form-core reads both off
// the result (its `isGlobalFormValidationError`), so a validator's result type has its `fields` and `form` read. Our
// own option of the same name is no validator, and a result member form-core does not read stays judged.
import { expect, test } from "@orb/testkit/tooling";
import { MEMBER_BUCKETS } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan, labelsIn, libraryModule } from "./_planted.ts";

const FORM_CORE = "@tanstack/form-core";
const FORM = `${GRAPH_SOURCE}/form.ts`;

const FORM_LIBRARY = libraryModule(
  [
    "export type FormValidateFn<T> = (props: { readonly value: T }) => unknown;",
    "export type FormValidateAsyncFn<T> = (props: { readonly value: T }) => Promise<unknown>;",
    "export interface FormValidators<T> { readonly onChange?: FormValidateFn<T>; readonly onDynamic?: FormValidateFn<T>; readonly onSubmitAsync?: FormValidateAsyncFn<T> }",
    "export interface FormOptions<T> { readonly defaultValues: T; readonly validators?: FormValidators<T> }",
    "export declare function useForm<T>(options: FormOptions<T>): void;",
  ],
  FORM_CORE,
);

test("a form validator's result has the members form-core reads read", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...FORM_LIBRARY,
    [FORM]: [
      `import type { FormOptions } from "${FORM_CORE}";`,
      `import { useForm } from "${FORM_CORE}";`,
      "export interface Values { readonly name: string }",
      "export function validate(value: Values): { fields: Record<string, string>; spare: number } | undefined {",
      '  return value.name === "" ? { fields: { name: "required" }, spare: 1 } : undefined;',
      "}",
      'export async function check(value: Values): Promise<{ form: string } | undefined> { return value.name === "" ? { form: "empty" } : undefined; }',
      // the factory shape the client's createSavedEntityForm takes: form-core's options, spread through our own config
      'export function createForm<T>(config: { readonly defaultValues: T; readonly options?: Partial<Omit<FormOptions<T>, "defaultValues">> }): () => void {',
      "  return () => useForm<T>({ defaultValues: config.defaultValues, ...config.options });",
      "}",
      'export const useNamed = createForm<Values>({ defaultValues: { name: "" }, options: { validators: { onDynamic: ({ value }) => validate(value), onChange: ({ value }): { fields: Record<string, string> } | undefined => validate(value) } } });',
      'export const useDirect = (): void => useForm<Values>({ defaultValues: { name: "" }, validators: { onSubmitAsync: ({ value }) => check(value) } });',
      // an option of ours that shares form-core's name hands its result to nothing that reads it
      "export interface Mine { readonly onChange: () => { fields: number } }",
      "export function ours(): { fields: number } { return { fields: 1 }; }",
      "export const mine: Mine = { onChange: ours };",
    ].join("\n"),
  });
  expect(MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, FORM).map((label) => `${bucket} ${label}`))).toEqual([
    "member-write-only Mine.onChange",
    "member-write-only Mine.onChange.fields",
    "member-write-only ours.fields",
    "member-sent-only validate.spare",
  ]);
});
