// The syntax restriction rows that no family suite names: each refuses its spelling where the composed config mounts
// it and passes the allowed shape beside it. The level comes from the real flat config, so a row that loses its mount
// or its selectors fails here.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { resolvedConfig } from "./_eslint-config.ts";
import { scopePath } from "./_source-homes.ts";

const ROOT = join(import.meta.dirname, "../..");
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

beforeAll(async () => {
  await eslint.calculateConfigForFile(join(ROOT, "packages/client/src/main.tsx"));
}, 120_000);

async function findings(rule: string, path: string, source: string): Promise<readonly Linter.LintMessage[]> {
  const filename = join(ROOT, scopePath(path));
  const config = await resolvedConfig(eslint, filename);
  const found = new Linter({ cwd: ROOT }).verify(
    source,
    {
      files: ["**/*.{ts,tsx}"],
      plugins: config.plugins,
      languageOptions: { parser: tseslint.parser, parserOptions: { project: false, projectService: false, ecmaFeatures: { jsx: true } } },
      rules: { [rule]: config.rules[rule] ?? "off" },
    },
    { filename },
  );
  expect(found, source).not.toContainEqual(expect.objectContaining({ fatal: true }));
  return found.filter(({ ruleId }) => ruleId === rule);
}

const FEATURE = "packages/client/src/features/chat/components/probe.tsx";
const UI_COMPONENT = "packages/ui/src/primitives/probe/probe.tsx";
const INFRA_AUTH = "packages/server/src/infra/auth/probe.ts";
const CHAT_DOMAIN = "packages/server/src/domain/chat/probe.ts";

const CASES: readonly (readonly [name: string, rule: string, path: string, source: string, count: number])[] = [
  // context-shell-chrome
  ["a feature painting the shell header class", "orb/context-shell-chrome", FEATURE, 'export const P = () => <div className="shell-panel-header" />;\n', 1],
  ["the class in a template", "orb/context-shell-chrome", FEATURE, "export const c = `row shell-panel-header`;\n", 1],
  ["a feature composing its own band", "orb/context-shell-chrome", FEATURE, 'export const P = () => <div className="panel-band" />;\n', 0],
  [
    "the app shell paints its own chrome",
    "orb/context-shell-chrome",
    "packages/client/src/features/app-shell/probe.tsx",
    'export const P = () => <div className="shell-panel-header" />;\n',
    0,
  ],
  // ui-variants-barrel-private
  ["a barrel star re-export of variants", "orb/ui-variants-barrel-private", "packages/ui/src/primitives/probe/index.ts", 'export * from "./variants.ts";\n', 1],
  [
    "a barrel named re-export of variants",
    "orb/ui-variants-barrel-private",
    "packages/ui/src/primitives/probe/index.ts",
    'export { probeVariants } from "./variants";\n',
    1,
  ],
  [
    "a barrel re-exporting its component",
    "orb/ui-variants-barrel-private",
    "packages/ui/src/primitives/probe/index.ts",
    'export { Probe } from "./probe.tsx";\n',
    0,
  ],
  // ui-no-inline-svg
  ["an inline svg in a ui component", "orb/ui-no-inline-svg", UI_COMPONENT, "export const P = () => <svg />;\n", 1],
  ["the governed icon in a ui component", "orb/ui-no-inline-svg", UI_COMPONENT, "declare const Icon: () => null;\nexport const P = () => <Icon />;\n", 0],
  ["an inline svg in the chart layer", "orb/ui-no-inline-svg", "packages/ui/src/charts/probe/probe.tsx", "export const P = () => <svg />;\n", 0],
  // ui-ct-no-inline-provider
  ["an inline provider in a ui CT", "orb/ui-ct-no-inline-provider", "tests/ui/probe.ct.tsx", "export const P = () => <ThemeProvider />;\n", 1],
  ["a context provider member in a ui CT", "orb/ui-ct-no-inline-provider", "tests/ui/probe.ct.tsx", "export const P = () => <Theme.Provider />;\n", 1],
  ["the shared CT providers", "orb/ui-ct-no-inline-provider", "tests/ui/probe.ct.tsx", "export const P = () => <CtProviders />;\n", 0],
  // ui-overlay-anchored-anatomy
  [
    "an anchored popup with no positioner",
    "orb/ui-overlay-anchored-anatomy",
    "packages/ui/src/primitives/popover/popover.tsx",
    "export const P = () => <Base.Popup />;\n",
    1,
  ],
  [
    "an anchored popup inside its positioner",
    "orb/ui-overlay-anchored-anatomy",
    "packages/ui/src/primitives/popover/popover.tsx",
    "export const P = () => <Base.Positioner><Base.Popup /></Base.Positioner>;\n",
    0,
  ],
  // ui-overlay-modal-anatomy
  [
    "a modal popup with no backdrop",
    "orb/ui-overlay-modal-anatomy",
    "packages/ui/src/primitives/dialog/dialog.tsx",
    "export const P = () => <Base.Popup />;\n",
    1,
  ],
  [
    "a modal with a positioner",
    "orb/ui-overlay-modal-anatomy",
    "packages/ui/src/primitives/dialog/dialog.tsx",
    "export const P = () => <><Base.Backdrop /><Base.Positioner><Base.Popup /></Base.Positioner></>;\n",
    1,
  ],
  [
    "a modal backdrop and popup",
    "orb/ui-overlay-modal-anatomy",
    "packages/ui/src/primitives/dialog/dialog.tsx",
    "export const P = () => <><Base.Backdrop /><Base.Popup /></>;\n",
    0,
  ],
  // no-raw-zustand-persist-registry
  [
    "a registry reset outside the blindfold",
    "orb/no-raw-zustand-persist-registry",
    "packages/client/src/state/durable-local.ts",
    "declare const store: { reset(): void };\nexport function clear(): void {\n  store.reset();\n}\n",
    1,
  ],
  [
    "a registry reset inside the blindfold",
    "orb/no-raw-zustand-persist-registry",
    "packages/client/src/state/durable-local.ts",
    "declare const store: { reset(): void };\nexport function resetWithoutPersisting(): void {\n  store.reset();\n}\n",
    0,
  ],
  // fetch-fn-in-features
  ["a bare fetch in a feature", "orb/fetch-fn-in-features", FEATURE, 'export const load = () => fetch("/api/x");\n', 1],
  ["fetch off the window", "orb/fetch-fn-in-features", FEATURE, 'export const load = () => window.fetch("/api/x");\n', 1],
  ["fetch off globalThis by a computed name", "orb/fetch-fn-in-features", FEATURE, 'export const load = () => globalThis["fetch"]("/api/x");\n', 1],
  [
    "the data fetch fn imported through the door",
    "orb/fetch-fn-in-features",
    FEATURE,
    'import { useUploadAsset } from "#data";\nexport const load = () => useUploadAsset();\n',
    0,
  ],
  // no-static-staletime
  ["a static staleTime", "orb/no-static-staletime", "packages/client/src/data/probe.ts", 'export const q = { staleTime: "static" };\n', 1],
  ["a static staleTime in a template", "orb/no-static-staletime", "packages/client/src/data/probe.ts", "export const q = { staleTime: `static` };\n", 1],
  ["an infinite staleTime", "orb/no-static-staletime", "packages/client/src/data/probe.ts", "export const q = { staleTime: Infinity };\n", 0],
  // infra-auth-no-userid
  ["a userId in infra/auth", "orb/infra-auth-no-userid", INFRA_AUTH, "export const userId = 1;\n", 1],
  ["a pre-row subject in infra/auth", "orb/infra-auth-no-userid", INFRA_AUTH, "export const subject = 1;\n", 0],
  ["a userId outside infra/auth", "orb/infra-auth-no-userid", CHAT_DOMAIN, "export const userId = 1;\n", 0],
  // infra-auth-pre-row-imports
  [
    "a post-row identity import in infra/auth",
    "orb/infra-auth-pre-row-imports",
    INFRA_AUTH,
    'import type { Principal } from "@orb/contracts/identity";\nexport type P = Principal;\n',
    1,
  ],
  [
    "a namespace of the identity door",
    "orb/infra-auth-pre-row-imports",
    INFRA_AUTH,
    'import * as identity from "@orb/kit/message-author";\nexport const i = identity;\n',
    1,
  ],
  ["a star re-export of the identity door", "orb/infra-auth-pre-row-imports", INFRA_AUTH, 'export * from "@orb/contracts/identity";\n', 1],
  [
    "a pre-row verification import",
    "orb/infra-auth-pre-row-imports",
    INFRA_AUTH,
    'import { CSRF_HEADER } from "@orb/contracts/identity";\nexport const header = CSRF_HEADER;\n',
    0,
  ],
  // discovery-no-stats-rollups
  [
    "a stats rollup table in discovery",
    "orb/discovery-no-stats-rollups",
    "packages/server/src/domain/discovery/verbs/probe.ts",
    'import { ownerStats } from "@orb/db";\nexport const t = ownerStats;\n',
    1,
  ],
  [
    "another table in discovery",
    "orb/discovery-no-stats-rollups",
    "packages/server/src/domain/discovery/verbs/probe.ts",
    'import { characters } from "@orb/db";\nexport const t = characters;\n',
    0,
  ],
  // member-card-clamped
  ["a re-spelled member card view", "orb/member-card-clamped", CHAT_DOMAIN, "export interface MemberCardView {\n  readonly id: string;\n}\n", 1],
  ["a member card view alias", "orb/member-card-clamped", CHAT_DOMAIN, "export type MemberCardView = { readonly id: string };\n", 1],
  [
    "the contracts home declares the view",
    "orb/member-card-clamped",
    "packages/contracts/src/chat/probe.ts",
    "export interface MemberCardView {\n  readonly id: string;\n}\n",
    0,
  ],
  // member-card-clamped-verb
  [
    "the roster card verb",
    "orb/member-card-clamped-verb",
    CHAT_DOMAIN,
    "export const v = (chat: Record<string, () => void>) => chat.getRosterCardView();\n",
    1,
  ],
  ["the member card read", "orb/member-card-clamped-verb", CHAT_DOMAIN, "export const v = (chat: Record<string, () => void>) => chat.getMemberCard();\n", 0],
  // membership-fan-guard
  ["an actor-only event in chat", "orb/membership-fan-guard", CHAT_DOMAIN, "export const v = (bus: Record<string, () => void>) => bus.emitUserEvent();\n", 1],
  ["a member fan-out in chat", "orb/membership-fan-guard", CHAT_DOMAIN, "export const v = (bus: Record<string, () => void>) => bus.emitChatChanged();\n", 0],
  [
    "an actor-only event outside chat",
    "orb/membership-fan-guard",
    "packages/server/src/domain/settings/probe.ts",
    "export const v = (bus: Record<string, () => void>) => bus.emitUserEvent();\n",
    0,
  ],
  // types-in-contract
  [
    "a contract service with no interface",
    "orb/types-in-contract",
    "packages/server/src/domain/probe/contract/service.ts",
    "export type ProbeService = { readonly run: () => void };\n",
    1,
  ],
  [
    "a contract service interface",
    "orb/types-in-contract",
    "packages/server/src/domain/probe/contract/service.ts",
    "export interface ProbeService {\n  readonly run: () => void;\n}\n",
    0,
  ],
  // no-test-fabrication
  ["an assertion to any in a test", "orb/no-test-fabrication", "tests/server/probe.test.ts", "declare const x: number;\nexport const y = x as any;\n", 1],
  [
    "an unknown double cast in a test",
    "orb/no-test-fabrication",
    "tests/server/probe.test.ts",
    "declare const x: number;\nexport const y = x as unknown as string;\n",
    1,
  ],
  ["a plain assertion in a test", "orb/no-test-fabrication", "tests/server/probe.test.ts", "declare const x: number;\nexport const y = x as 1;\n", 0],
];

test.for(CASES)("%s: %s", { timeout: 60_000 }, async ([, rule, path, source, count]) => {
  expect(await findings(rule, path, source)).toHaveLength(count);
});
