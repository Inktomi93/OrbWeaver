// A cast that tells the checker a lie it cannot catch: a double cast through `unknown`, a parsed JSON blob named as a
// type, an untyped value named as a contract, row, brand or object type, a cast or predicate that names a type parameter
// over an untyped value, a brand stripped to its string, and a plain value made a brand outside the seam that owns the
// brand. A brand, a phantom mark on a base type or a witness object keyed by a house mark, mints by any construct that
// asserts it with no check `tsc` reads: `castId`, `as` or an angle-bracket cast (to the brand or a union holding it), a
// type or assertion predicate, an overload whose brand return its implementation does not declare, and zod's `custom`
// schema named by a brand. zod's `custom` is recognised by its declaration in the zod package, through any import alias.

import { relative } from "node:path";
import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import ts from "typescript";
import type { CastSyntax, OpaquePort } from "../floor/shared-facts/cast-stand-ins.ts";
import { isStandIn, opaqueArm } from "../floor/shared-facts/cast-stand-ins.ts";
import { requireTypeServices } from "./checker.ts";
import type { LibrarySources } from "./library-source.ts";
import { librarySources, ZOD_PACKAGE } from "./library-source.ts";
import { targetOf } from "./literal-types.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";
import { homeReasons, posixPath } from "./syntax.ts";
import { CONTRACT_FILE, declaredInContract } from "./trpc-output.ts";

// Law 4 in docs/law/Spine-TypeScript-and-Patterns.md: a brand mints only at a trusted seam.
const MINT_RULING = "law 4 (a brand mints only at its trusted seam)";
// Tooling compiles without the DOM lib, so a function Playwright serializes into the page reaches the page's globals and
// elements through a local structural type; nothing on the Node side can check the other realm's objects.
const PAGE_REALM = "runs in the page as a Playwright evaluate callback, where the page's own globals and elements arrive untyped";
// The page→Node seam scope ruled in tooling/src/floor/browser/page-validate.ts: the container and every field the Node side
// reads are checked, and a deeper re-spelling of the contract would be a second copy that drifts.
const PAGE_SEAM = "a page read checked at the page→Node seam on its container and every field the Node side reads, then named as its contract";

const FORM_FIELD_WRITE =
  "a field written back by name from the form's own values or the stored row it was seeded from: setFieldValue's `DeepKeys` generic cannot take a name an entries walk yields, and the value is that field's own";
const SHAPE_KEEPING_WALK =
  "a shape-keeping walk: every string leaf is replaced by a string and every array and plain object is rebuilt with the same members, so the caller's type holds for the copy";

/** The casts that are the boundary itself: data that arrives untyped by construction, or a brand's own minting seam. */
export const UNSAFE_CAST_HOMES = homeReasons({
  "packages/inference/src/backends/local-light/model-worker.ts": {
    workerData: "`workerData` arrives untyped across the thread boundary from this worker's own spawner",
    posted: "a host message is structured-cloned across the thread boundary from this worker's own spawner, which carries no type",
  },
  "packages/inference/src/backends/local-light/worker-cache.ts": {
    posted: "a worker message is structured-cloned across the thread boundary from this host's own worker, which carries no type",
  },
  "packages/inference/src/contract/sanitize.ts": {
    literals: `${MINT_RULING}: a ProviderScrubSet is minted only here, from the literals a resolved connection or the keyless constant states`,
    scrubbed: `${MINT_RULING}: the scrubber is the one mint of a \`ScrubbedText\` from a raw string, over text it scrubbed of the connection's secrets and of credential shapes`,
    rebuilt: `${MINT_RULING}: the scrubber is the one mint of a \`ScrubbedError\`, over an error \`scrubbedError\` rebuilt from a thrown value`,
    walked: `${MINT_RULING}: \`quotedFields\` is the one mint of a \`QuotedFields\`, over a record whose every string leaf \`quotedText\` minted and every thrown value \`scrubbedError\` rebuilt`,
  },
  "packages/inference/src/contract/scrubbed.ts": {
    sentence: `${MINT_RULING}: \`ownText\` mints a \`ScrubbedText\` only from a sentence whose every part \`tsc\` read as scrubbed text, a number, a literal or a parsed brand, never a widened string`,
    joined: `${MINT_RULING}: \`joinedText\` mints a \`ScrubbedText\` only from pieces already minted and a separator \`tsc\` read as a literal`,
  },
  "packages/server/src/infra/plugin-host/worker-runtime.ts": {
    workerData: "`workerData` arrives untyped across the thread boundary from this worker's own broker",
    "message.value": "a command value is structured-cloned across the thread boundary from this worker's own broker, which carries no type",
    posted: "a broker message is structured-cloned across the thread boundary from this worker's own broker, which carries no type",
  },
  "packages/ui/src/lib/class-merge.ts": {
    "Reflect.apply(target, thisArg, args)":
      "Tailwind Variants' overloads resolve to `any` through `Reflect.apply`; every one of them returns a variant component",
  },
  "tests/support/node/corpus-procedure.ts": {
    "JSON.parse(JSON.stringify(answer ?? null))":
      "the JSON round trip of a real procedure's own answer is the wire form by construction; a generic path has no runtime output schema, because a procedure without `.output()` only infers its output",
  },
  "packages/contracts/src/inference/wire-subset.ts": {
    walked:
      "a brand-transparent transform (`WireReady`, packages/kit/src/json-schema/index.ts): the scrub rebuilds the caller's schema node by node and hands back the caller's own type without minting it; no factory fits, because the brand is phantom and a parse cannot carry it",
  },
  "packages/server/src/domain/rpg/substrate/structured-round.ts": {
    changes: `${MINT_RULING}: the structured round's wrapper is the one other \`WireReady\` producer (packages/kit/src/json-schema/index.ts). \`projectJsonSchema\` takes a zod schema, and each arm's arguments are a fragment of the already projected and per-call constrained extraction schema, which carries nullable fields that \`liftJsonSchema\` refuses, so no zod lift can carry it back; every node the wrapper adds pins \`additionalProperties: false\``,
  },
  "packages/ui/src/markdown/reveal-plugin.ts": {
    tree: "unified hands the transformer an untyped hast tree; the local node type is the subset the walk reads",
  },
  "packages/server/src/domain/automation/contract/presets.ts": {
    knobs:
      "the registry erases a preset's knob generic; `resolveRulePresetKnobs` validates every bag against the def's own knob schema before a builder runs, so each key it reads is present and of its declared kind; that parser answers the erased record, and no parser is typed by a def's own knob generic",
  },
  "packages/server/src/domain/credentials/substrate/mint-secret.ts": {
    "{ ...args }": `${MINT_RULING}: \`mintSecret\` is the one credential-mint site of a \`ResolvedSecret\` that docs/law/Core-0-Architecture-and-Structure.md names, called only after credential ownership and AAD verification`,
  },
  "packages/server/src/domain/credentials/substrate/execution-witness.ts": {
    "Object.freeze({})": `${MINT_RULING}: \`mintCredentialExecutionWitness\` is the one mint of a \`CredentialExecutionWitness\`, an identity token the module's own map resolves, minted after ownership and AAD verification; the phantom-symbol interface has no runtime constructor`,
  },
  "packages/server/src/domain/workloads/engine/runner.ts": {
    "Object.freeze({})": `${MINT_RULING}: the claimed run of an ownerless workload is the one source of an \`EveryOwnerRun\`, an identity token that only marks the every-owner arm; the phantom-symbol interface has no runtime constructor`,
  },
  "packages/server/src/domain/workloads/verbs/estimate-model-calls.ts": {
    "Object.freeze({})": `${MINT_RULING}: the estimate of an ownerless workload is the one source of an \`EveryOwnerEstimate\`, an identity token that only marks the every-owner arm; the phantom-symbol interface has no runtime constructor`,
  },
  "packages/server/src/primitives/role-data/index.ts": {
    "Object.freeze({})": `${MINT_RULING}: \`captureUserRole\` and \`captureParticipantRole\` are the one mints of a \`UserRoleState\` and a \`ParticipantRoleState\`, identity tokens the module's own maps resolve to the role each loader read; the phantom-symbol interfaces have no runtime constructor`,
  },
  "packages/kit/src/handle-key/index.ts": {
    "keyPass(keyPass(text, data), data)": `${MINT_RULING}: \`handleKey\` is the one mint of a comparison key, and an empty handle keys to an empty key`,
  },
  "packages/client/src/data/use-session-recovery.ts": {
    "me.userId": `${MINT_RULING}: the \`sessions.me\` result is the one source of a \`VerifiedUserId\`, which no text parser may mint`,
  },
  "packages/contracts/src/identity/index.ts": {
    "principal.userId": `${MINT_RULING}: \`ownFunderOf\` mints an \`AdmittedFunder\` from a \`RequestPrincipal\`, which only the request seam's paths mint and each of them admits an enabled account only (Spine-Identity-and-Auth §1.8)`,
    userId: `${MINT_RULING}: \`admitFunder\` mints an \`AdmittedFunder\` only after its own fresh read finds the account enabled, so a disabled account stands as a departed one`,
  },
  "packages/server/src/entry/auth/request-principal-mint.ts": {
    admitted: `${MINT_RULING}: \`mintRequestPrincipal\` is the one mint of a \`RequestPrincipal\`, called only by the request seam's paths after each refused a disabled account (Spine-Identity-and-Auth §1.8)`,
  },
  "packages/server/src/domain/chat/substrate/participants-humans.ts": {
    hostUserId: `${MINT_RULING}: \`hostConsentOf\` is the one source of a \`ConsentingHostId\`, minted only on its \`consents\` arm after the host is proven seated, present and enabled (D17)`,
  },
  "packages/server/src/domain/import/substrate/owned-character.ts": {
    "{ ownerId, characterId: found.characterId }": `${MINT_RULING}: \`resolveOwnedCharacter\` is the one source of an \`OwnedCharacter\`, pairing the owner it scoped a character lookup by with that lookup's answer`,
  },
  "packages/server/src/domain/chat/substrate/owned-asset.ts": {
    "{ ownerId, assetId }": `${MINT_RULING}: \`resolveOwnedAsset\` is the one source of an \`OwnedAsset\`, minted only for an asset the owner-scoped asset read returned for that owner`,
  },
  "packages/server/src/domain/imagery/verbs/generate-picture.ts": {
    assetId: `${MINT_RULING}: \`roomPicture\` is the one source of a \`HostOwnedAssetId\`, minted only on a room picture, whose images were stored or reused under the room host chat's \`resolveRoomRunAs\` answered (D298)`,
  },
  "packages/contracts/src/persona/schemas.ts": {
    "raw is PersonaImportName": `${MINT_RULING}: the predicate is the brand's whole validation, a name that is not blank once trimmed`,
  },
  "packages/kit/src/json/index.ts": {
    "JSON.parse(text)":
      "the one place decoded JSON text is named `JsonValue`: `JSON.parse` builds only JSON values, so a deep re-check adds only a stack fault on deep input",
    "schema.parse(raw)": `${MINT_RULING}: \`narrowJsonObject\` is the one mint of a \`NarrowedJsonObject\`, over the value its owner's schema just parsed`,
  },
  "packages/contracts/src/chat/messages.ts": {
    "z.custom<ToolCallId>()": `${MINT_RULING}: \`toolCallIdSchema\` is the one mint of a \`ToolCallId\`, a provider's call handle kept verbatim, the empty string included, which \`brandedId\` refuses; the string schema before it is the whole validation`,
  },
  "packages/contracts/src/chat/roster.ts": {
    seq: `${MINT_RULING}: \`historyFloor\` is the one mint of a \`HistoryFloorSeq\`, reserved for the floor resolver and \`NO_HISTORY_FLOOR\``,
  },
  "packages/inference/src/plan/role-floor.ts": {
    floored: `${MINT_RULING}: \`roleFloorTurnOf\` is the one mint of a \`FlooredHistory\`, the only history \`buildWirePlan\` takes, after the step made it legal for the route's floor`,
  },
  "packages/kit/src/json-schema/index.ts": {
    "normalizeSchemaNode(projected)": `${MINT_RULING}: \`projectJsonSchema\` is the one producer of a \`WireReady\` schema`,
    schema: `${MINT_RULING}: \`toolInputOf\` is the one mint of an \`ObjectRootSchema\`, and it casts only after \`isObjectRootSchema\` checked the root`,
  },
  "packages/kit/src/json-schema/lift.ts": {
    "new RuntimeGeneratedSchemaBox(schema)": `${MINT_RULING}: \`boxGeneratedSchema\` is the one constructor of a \`RuntimeGeneratedSchema\``,
  },
  "packages/kit/src/time/index.ts": {
    '"UTC"': `${MINT_RULING}: UTC is the zone a clock with no recorded zone reads in, a name every platform resolves`,
    id: `${MINT_RULING}: \`parseIanaTimeZone\` mints an \`IanaTimeZone\` only from the platform's own canonical zone id`,
  },
  "packages/server/src/domain/tool-use/substrate/partition.ts": {
    '`${owner ?? ""}:${name}`': `${MINT_RULING}: \`toolRegistryKey\` is the one derivation of a \`ToolRegistryKey\`, which partitions the registry per owner`,
  },
  "packages/ui/src/primitives/icons/fillable.ts": {
    glyph: `${MINT_RULING}: \`fillableGlyph\` is the one mint of a \`FillableIcon\`, over the glyphs this module curates as fill-suitable`,
  },
  "packages/kit/src/strings/index.ts": {
    plain: `${MINT_RULING}: \`nonBlankLiteral\` is the one mint of a \`NonBlankText\`, over a literal whose every member \`tsc\` read as not blank, never a widened \`string\``,
  },
  "tooling/src/snap/lib/disk-safe-argv.ts": {
    masked: `${MINT_RULING}: \`diskSafeUrl\` is the one mint of a \`DiskSafeUrl\`, over a URL whose userinfo and sensitive query values it masked`,
    kept: `${MINT_RULING}: \`diskSafeArgv\` is the one mint of a \`DiskSafeArgv\`, over arguments whose every private value it masked`,
    op: `${MINT_RULING}: \`diskSafeOp\` is the one mint of a \`DiskSafeOp\`, joined from a \`DiskSafeArgv\` or the caller's fixed fallback`,
  },
  "tooling/src/cpu-profile/ops/boot-trace.ts": { "globalThis as unknown": PAGE_REALM },
  "tooling/src/floor/browser/browser-diagnostics.ts": { "globalThis as unknown": PAGE_REALM },
  "tooling/src/floor/browser/upload.ts": { "element as unknown": PAGE_REALM },
  "tooling/src/snap/lib/map-browser.ts": { "globalThis as unknown": PAGE_REALM },
  "tooling/src/snap/ops/appearance-invariant-dom.ts": { "globalThis as unknown": PAGE_REALM },
  "tooling/src/snap/ops/appearance-surface-drive.ts": { "globalThis as unknown": PAGE_REALM },
  "tooling/src/snap/ops/arms/motion.ts": { "globalThis as unknown": PAGE_REALM },
  "tooling/src/snap/ops/arms/perf.ts": { "performance as unknown": PAGE_REALM },
  "tooling/src/snap/ops/contrast-edge.ts": { element: PAGE_REALM, "globalThis as unknown": PAGE_REALM },
  "tooling/src/snap/ops/named-wait.ts": { element: PAGE_REALM },
  "tooling/src/snap/ops/overflow.ts": { element: PAGE_REALM, "globalThis as unknown": PAGE_REALM },
  "tooling/src/motion-audit/ops/page-validate.ts": { "record as unknown": PAGE_SEAM },
  "tooling/src/ui-audit/ops/page-validate.ts": { "record as unknown": PAGE_SEAM, "shell as unknown": PAGE_SEAM },
  "tooling/src/ui-audit/ops/hover-validate.ts": { census: PAGE_SEAM, value: PAGE_SEAM },
  "tooling/src/ui-facts/recipe-check.ts": {
    exported:
      "a recipe table module imported by path at run time; the export the census named in that file is its Tailwind Variants recipe, and a module namespace carries no type",
  },
  "tooling/src/snap/lib/private-values.ts": {
    "scrubJsonValue(value, scrubPrivateText)": SHAPE_KEEPING_WALK,
    scrubbed: `${MINT_RULING}: \`scrubPrivateText\` is the one mint of a \`DiskSafeText\`, over page text it replaced every revealed private value in, or the mask itself`,
  },
  "packages/kit/src/content/index.ts": {
    "target.slice(ASSET_SCHEME.length)": `${MINT_RULING}: an \`asset:\` ref in prose is a lookup key; every resolver reads it by owner and treats an unknown id as a miss`,
  },
  "packages/server/src/domain/chat/substrate/viewer-visibility-registry.ts": {
    "Object.freeze({ ...answer })": `${MINT_RULING}: \`mintViewerVisibility\` is the one mint of a \`ViewerVisibility\`, called only by \`resolveViewerVisibility\` after it loaded the viewer's present participant row; the registry's identity set refuses any copy`,
  },
  "packages/server/src/primitives/role-data/decode/index.ts": {
    "value is UserRoleState": `${MINT_RULING}: the predicate admits only an object a canonical role producer captured into the private registry, the role state's whole validation`,
    "value is ParticipantRoleState": `${MINT_RULING}: the predicate admits only an object a canonical role producer captured into the private registry, the role state's whole validation`,
  },
  "packages/server/src/transport/trpc/role-output.ts": {
    'z.custom<UserRoleState>(isUserRoleState, { error: "expected captured global role data" })': `${MINT_RULING}: the codec admits a role state only through the registry predicate, the role state's whole validation`,
    'z\n  .custom<ParticipantRoleState>(isParticipantRoleState, { error: "expected captured participant role data" })': `${MINT_RULING}: the codec admits a role state only through the registry predicate, the role state's whole validation`,
  },
  "packages/server/src/transport/trpc/bus-channel.ts": {
    "args[0]":
      "`on()` yields the untyped emit arguments of an emitter this module never hands out; its own `publish`, typed by the channel's `Event`, is the only emitter",
  },
  "tests/support/iso/forged.ts": {
    value:
      "the refusal-input helper names a deliberately invalid value as the type a refusal test hands the product, so the product's own parser is what refuses it",
  },
  "packages/server/src/domain/rpg/substrate/hidden-spans.ts": {
    "Object.fromEntries(entries)": SHAPE_KEEPING_WALK,
    "stripHiddenSpans(value).content": SHAPE_KEEPING_WALK,
    "value.map((entry: unknown) => stripHiddenDeep(entry))": SHAPE_KEEPING_WALK,
  },
  "packages/client/src/forms/editor/create-autosave-entity-form.tsx": {
    "stored.get(name)": FORM_FIELD_WRITE,
    value: FORM_FIELD_WRITE,
  },
  "packages/client/src/forms/editor/create-saved-entity-form.ts": {
    value:
      "`promote` writes a field by a name known only at run time: setFieldValue's `DeepKeys` generic cannot take it, and the form's own validators judge the value on save",
  },
  "packages/client/src/data/use-gated-query.ts": {
    // biome-ignore lint/style/useNamingConvention: a home key is the cast operand's source text, here a module constant.
    GATED_OFF_KEY:
      "the gated-off options run no query: `skipToken` keeps the key from reaching a query function, and the result is read only as the gate's empty state, so no reader holds the key as the caller's type",
  },
  "packages/kit/src/zod-schema/index.ts": {
    "twin(schema)":
      "a brand-transparent transform: `z.core.clone` keeps the schema's class and def kind, so the strict twin is the caller's own schema type; a switch over zod's kinds cannot carry the caller's type parameter",
  },
  "tooling/src/snap/ops/session.ts": {
    "{ cpuRate, network }": `${MINT_RULING}: \`appliedLoadEmulation\` is the one mint of an \`AppliedLoadEmulation\`, over the rate and network \`applyLoadEmulation\` just sent the pages, or the unemulated state`,
  },
});

/** The files that mint brands from plain strings. Add one only for the module that owns brand validation. */
export const BRAND_MINT_HOMES = homeReasons({
  "packages/kit/src/ids/index.ts": `${MINT_RULING}: the id module defines \`castId\`, \`mintTypeId\` and the brand schemas every other mint goes through`,
});

const KIT_IDS = "/packages/kit/src/ids/index.ts";
// zod's schema of a value its own callback vouches for; its output type is whatever type argument names it.
const ZOD_CUSTOM = "custom";
// The shape of a drizzle row alias; the inferred select type of a table has no name to test.
const ROW_NAME = "Row";
const DB_FILE = "/packages/db/";

const UNTYPED = new Set<string>([AST_NODE_TYPES.TSUnknownKeyword, AST_NODE_TYPES.TSAnyKeyword]);

// The constraint of `castId`'s type parameter is the repo's own `Branded<string>`: every brand is assignable to it and a bare string is not.
const brandCache = new WeakMap<ts.Program, ts.Type | null>();

export function brandedString(program: ts.Program, checker: ts.TypeChecker): ts.Type | null {
  const cached = brandCache.get(program);
  if (cached !== undefined) {
    return cached;
  }
  const source = program.getSourceFiles().find(({ fileName }) => fileName.endsWith(KIT_IDS));
  const symbol = source === undefined ? undefined : checker.getSymbolAtLocation(source)?.exports?.get(ts.escapeLeadingUnderscores("castId"));
  const [signature] =
    symbol === undefined || source === undefined ? [] : checker.getSignaturesOfType(checker.getTypeOfSymbolAtLocation(symbol, source), ts.SignatureKind.Call);
  const parameter = signature?.typeParameters?.[0];
  const brand = parameter === undefined ? null : (checker.getBaseConstraintOfType(parameter) ?? null);
  brandCache.set(program, brand);
  return brand;
}

const isJsonParse = (node: TSESTree.Node): boolean =>
  node.type === AST_NODE_TYPES.CallExpression &&
  node.callee.type === AST_NODE_TYPES.MemberExpression &&
  !node.callee.computed &&
  node.callee.object.type === AST_NODE_TYPES.Identifier &&
  node.callee.object.name === "JSON" &&
  node.callee.property.type === AST_NODE_TYPES.Identifier &&
  node.callee.property.name === "parse";

const isConstCast = (annotation: TSESTree.TypeNode): boolean =>
  annotation.type === AST_NODE_TYPES.TSTypeReference && annotation.typeName.type === AST_NODE_TYPES.Identifier && annotation.typeName.name === "const";

// `(LIST as readonly string[]).includes(value)` widens a literal tuple to test a string against it; nothing is asserted about the value.
const isIncludesReceiver = (node: Assertion): boolean =>
  node.parent.type === AST_NODE_TYPES.MemberExpression &&
  node.parent.object === node &&
  node.parent.property.type === AST_NODE_TYPES.Identifier &&
  node.parent.property.name === "includes";

const DOUBLE_CAST = "a double cast through `unknown` hides the real mismatch from the checker: parse the value with its schema, or narrow it with a guard";
const JSON_CAST = "`JSON.parse` returns an untyped value: parse it with the schema of the type you name, never assert it";
const UNTYPED_CAST =
  "an untyped value named as a contract, row or branded type is a promise nothing checks: validate it at the boundary with the type's schema (`castId` is for a trusted seam only)";
const UNTYPED_SHAPE = "an untyped value named as an object type is a promise nothing checks: parse it with the owning schema, or narrow it with a type guard";
const UNTYPED_PRIMITIVE = "an untyped value named as a primitive is a promise nothing checks: narrow it with `typeof`, or parse it with its schema";
const STRIPPED_BRAND = "`as string` strips a brand the checker was holding: a branded id is already a string where a string is wanted";
const MINTED_BRAND =
  "a plain string named as a brand is a promise nothing checks: parse it with the brand's schema (`typeIdSchema`, `brandedId`), or mint it at a home seam";
const MINTED_VALUE_BRAND =
  "a plain value named as a brand on a number, list or object is a promise nothing checks: build it through the brand's one mint, or list that mint as a home";
const REDUNDANT_CAST_ID = "`castId` of a value that already carries the brand asserts nothing: drop the call";
const MINTED_BY_PREDICATE =
  "a type predicate that adds a brand mints it with no cast for this rule to see: parse the value with the brand's schema, or mint it at a home seam";
const MINTED_BY_OVERLOAD =
  "an overload that returns a brand its implementation does not declare mints it with no cast for this rule to see: return the brand from the implementation through its one mint";
const MINTED_BY_CUSTOM_SCHEMA =
  "a zod `custom` schema named by a brand mints it from whatever its callback lets through: parse with the brand's schema (`typeIdSchema`, `brandedId`), or mint it at a home seam";
const GENERIC_CAST =
  "a cast of an untyped value to a type parameter names it whatever the caller asks for, a brand or a contract included: take the schema that checks it";
const GENERIC_TYPED_CAST =
  "a cast of a typed value to a type parameter names it whatever the caller instantiates, a brand included: return a value of the parameter's own type, or mint at a home seam";
const GENERIC_PREDICATE =
  "a predicate that names a type parameter over an untyped value narrows it to whatever the caller asks for, a brand or a contract included: take the schema that checks it";

// biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
const isUntyped = (type: ts.Type): boolean => (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0;
// biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
const isNullish = (type: ts.Type): boolean => (type.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void)) !== 0;
// biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
const isNonPrimitiveKeyword = (type: ts.Type): boolean => (type.flags & ts.TypeFlags.NonPrimitive) !== 0;
// `never` is assignable to every brand, so `as never` would read as a brand cast though it names none.
// biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
const isNever = (type: ts.Type): boolean => (type.flags & ts.TypeFlags.Never) !== 0;
// biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
const isObjectFlagged = (type: ts.Type): boolean => (type.flags & (ts.TypeFlags.Object | ts.TypeFlags.NonPrimitive)) !== 0;
// biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
const PRIMITIVE_FLAGS = ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike | ts.TypeFlags.BigIntLike | ts.TypeFlags.BooleanLike | ts.TypeFlags.ESSymbolLike;
// biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
const isPrimitive = (type: ts.Type): boolean => (type.flags & PRIMITIVE_FLAGS) !== 0;

// An object, array, function or interface type, or a union holding one. An intersection with a primitive is a brand, not a shape.
function isShape(type: ts.Type): boolean {
  if (type.isUnion()) {
    return type.types.some(isShape);
  }
  if (type.isIntersection()) {
    return !type.types.some(isPrimitive) && type.types.some(isShape);
  }
  return isObjectFlagged(type);
}

// A function, method, accessor, constructor or arrow: the declarations `ts.FunctionLikeDeclaration` names, which TypeScript 6
// tests only internally.
const isFunctionLikeDeclaration = (node: ts.Node): node is ts.FunctionLikeDeclaration =>
  ts.isFunctionDeclaration(node) ||
  ts.isMethodDeclaration(node) ||
  ts.isConstructorDeclaration(node) ||
  ts.isGetAccessorDeclaration(node) ||
  ts.isSetAccessorDeclaration(node) ||
  ts.isFunctionExpression(node) ||
  ts.isArrowFunction(node);

// The stand-in predicates' syntax tests over TypeScript 6's AST, which numbers `SyntaxKind` its own way.
const TS6_CAST_SYNTAX: CastSyntax<ts.Node> = {
  thisKeyword: ts.SyntaxKind.ThisKeyword,
  unknownKeyword: ts.SyntaxKind.UnknownKeyword,
  isIdentifier: ts.isIdentifier,
  isSourceFile: ts.isSourceFile,
  isArrowFunction: ts.isArrowFunction,
  isFunctionExpression: ts.isFunctionExpression,
  isReturnStatement: ts.isReturnStatement,
  isFunctionLikeDeclaration,
  isFunctionTypeNode: ts.isFunctionTypeNode,
  isCallExpression: ts.isCallExpression,
  isPropertyAccessExpression: ts.isPropertyAccessExpression,
  isWrapper: (node): node is ts.ParenthesizedExpression | ts.AsExpression | ts.TypeAssertion =>
    ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node),
};

// The checker answers synchronously, so each query is a generator that yields nothing.
function* answered<T>(value: T): Generator<never, T, unknown> {
  yield* [];
  return value;
}

function ts6OpaquePort(checker: ts.TypeChecker): OpaquePort<ts.Type, never, unknown> {
  return {
    flaggedOpaque: (type) => isUntyped(type) || isNonPrimitiveKeyword(type),
    // As the scanner reads it: an empty value (`null`, `undefined`, `void`, `never`) names no members to read blind.
    primitive: (type) => isPrimitive(type) || isNullish(type) || isNever(type),
    // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
    typeParameter: (type) => (type.flags & ts.TypeFlags.TypeParameter) !== 0,
    intersection: (type) => type.isIntersection(),
    shape: (type) =>
      answered({
        members: checker.getPropertiesOfType(type).length,
        calls: type.getCallSignatures().length,
        constructs: type.getConstructSignatures().length,
      }),
    indexValues: (type) => answered(checker.getIndexInfosOfType(type).map((info) => info.type)),
    members: (type) => answered(checker.getPropertiesOfType(type).length),
  };
}

// A generator that yields nothing, run to its answer.
function settle<T>(run: Generator<never, T, unknown>): T {
  const step = run.next();
  if (step.done !== true) {
    throw new Error("a synchronous type query yielded");
  }
  return step.value;
}

// A value the checker holds nothing usable about, alone or beside `null` and `undefined`: every other arm is opaque by
// the shared ruling (`opaqueArm`). A cast from one is as blind as from `unknown`.
function isOpaque(checker: ts.TypeChecker, type: ts.Type): boolean {
  const port = ts6OpaquePort(checker);
  const arms = (type.isUnion() ? type.types : [type]).filter((member) => !isNullish(member));
  return arms.length > 0 && arms.every((arm) => settle(opaqueArm(port, arm)));
}

// A cast to a type parameter, alone or beside `null` and `undefined`, from a value whose every arm the parameter does not
// already hold is opaque: `(raw ?? fallback) as T` adds `T` to the `{}` arm as blindly as `raw as T` adds it to `unknown`.
function launders(checker: ts.TypeChecker, target: ts.Type, carried: ts.Type): boolean {
  const added = addedToParameters(checker, target, carried);
  const port = ts6OpaquePort(checker);
  return added !== null && added.length > 0 && added.every((arm) => settle(opaqueArm(port, arm)));
}

// The type parameters a cast names, alone or beside `null` and `undefined`, and the arms of the value it names as one:
// each arm the parameter does not already hold. Null when the target is not a type parameter.
function addedToParameters(checker: ts.TypeChecker, target: ts.Type, carried: ts.Type): readonly ts.Type[] | null {
  const named = (target.isUnion() ? target.types : [target]).filter((arm) => !isNullish(arm));
  if (named.length === 0 || !named.every((arm) => arm.isTypeParameter())) {
    return null;
  }
  return (carried.isUnion() ? carried.types : [carried]).filter((arm) => !(isNullish(arm) || checker.isTypeAssignableTo(arm, target)));
}

// A typed value cast to a type parameter becomes whatever the caller instantiates it with. Every base type has a brand
// subtype (a string brand, a phantom mark on a number or a list, a witness on an object), so an arm the constraint
// admits can be instantiated as a brand and is minted by the cast. An arm the constraint excludes, as `number` under
// `T extends string`, can never be a `T` and mints nothing.
function mintsByParameter(checker: ts.TypeChecker, target: ts.Type, carried: ts.Type): boolean {
  const added = addedToParameters(checker, target, carried);
  if (added === null) {
    return !checker.isTypeAssignableTo(carried, target) && namesParameterValue(checker, target, carried);
  }
  const constraints = (target.isUnion() ? target.types : [target])
    .filter((arm) => arm.isTypeParameter())
    .map((parameter) => checker.getBaseConstraintOfType(parameter));
  return added.some((arm) =>
    constraints.some(
      (constraint) =>
        constraint === undefined || isUntyped(constraint) || checker.isTypeAssignableTo(arm, constraint) || checker.isTypeAssignableTo(constraint, arm),
    ),
  );
}

// A target whose value the caller instantiates: a type parameter in an arm or an intersection (`T & string`), or an
// indexed access over one (`T[K]`). A cast to it that the value does not already satisfy holds only by the caller's
// choice, as a cast to a bare parameter does. An indexed access whose constraint the value already covers only picks
// among the value's own arms, so it mints nothing. A parameter inside a container (`readonly T[]`, `Promise<T>`), a key
// set (`keyof T`) or a conditional type is outside this check.
function namesParameterValue(checker: ts.TypeChecker, type: ts.Type, carried: ts.Type): boolean {
  if (type.isUnionOrIntersection()) {
    return type.types.some((part) => namesParameterValue(checker, part, carried));
  }
  // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
  if ((type.flags & ts.TypeFlags.IndexedAccess) === 0) {
    return type.isTypeParameter();
  }
  const constraint = checker.getBaseConstraintOfType(type);
  return constraint === undefined || isUntyped(constraint) || !checker.isTypeAssignableTo(constraint, carried);
}

// The platform's library declares this identifier: its global scope (`globalThis`, a module symbol with no declaration)
// or a symbol every declaration of which sits in a default library file. A binding of ours under the same name is not it.
function platformDeclared(program: ts.Program, checker: ts.TypeChecker): (identifier: ts.Node) => boolean {
  return (identifier) => {
    const symbol = checker.getSymbolAtLocation(identifier);
    const declarations = symbol?.declarations ?? [];
    if (symbol === undefined) {
      return false;
    }
    // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript SymbolFlags is a compiler-owned bitfield.
    if (declarations.length === 0 && (symbol.flags & ts.SymbolFlags.ValueModule) !== 0) {
      return true;
    }
    return declarations.length > 0 && declarations.every((declaration) => program.isSourceFileDefaultLibrary(declaration.getSourceFile()));
  };
}

// A primitive, a literal or a union of them, with or without `null`: what a `typeof` guard proves and a cast only claims.
function isPrimitiveTarget(type: ts.Type): boolean {
  if (type.isUnion() && !isPrimitive(type)) {
    const kept = type.types.filter((member) => !isNullish(member));
    return kept.length > 0 && kept.every(isPrimitive);
  }
  return isPrimitive(type);
}

// The symbol an identifier names, through any import alias.
function resolveAlias(checker: ts.TypeChecker, symbol: ts.Symbol | undefined): ts.Symbol | undefined {
  // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript SymbolFlags is a compiler-owned bitfield.
  return symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(symbol) : symbol;
}

// A declaration with no runtime value: in a declaration file, or under a `declare` modifier on itself or on an
// enclosing declaration, which covers a mark inside `declare global` as well as a top-level `declare const`.
function isAmbient(declaration: ts.Node): boolean {
  if (declaration.getSourceFile().isDeclarationFile) {
    return true;
  }
  for (let node: ts.Node = declaration; !ts.isSourceFile(node); node = node.parent) {
    if (ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.DeclareKeyword)) {
      return true;
    }
  }
  return false;
}

// A `const` whose declared type is the `unique symbol` keyword itself. An alias typed `typeof Symbol.iterator` is also a
// unique symbol type, but it names a well-known symbol that real values carry.
function declaresUniqueSymbol(declaration: ts.VariableDeclaration): boolean {
  const type = declaration.type;
  return type !== undefined && ts.isTypeOperatorNode(type) && type.operator === ts.SyntaxKind.UniqueKeyword && type.type.kind === ts.SyntaxKind.SymbolKeyword;
}

// A module `const` bound to a fresh `Symbol(...)` call: the key exists only where its module hands it out, so only that
// module builds a value carrying it. `Symbol.for` reads a registry any file can reach, so its key is not a mark.
function isModuleSymbol(sources: LibrarySources, checker: ts.TypeChecker, declaration: ts.VariableDeclaration): boolean {
  const { initializer } = declaration;
  // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript NodeFlags is a compiler-owned bitfield.
  if (initializer === undefined || (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) === 0 || !ts.isCallExpression(initializer)) {
    return false;
  }
  const callee = initializer.expression;
  const declarations = ts.isIdentifier(callee) ? (resolveAlias(checker, checker.getSymbolAtLocation(callee))?.declarations ?? []) : [];
  return declarations.length > 0 && declarations.every((global) => sources.isDefaultLibrary(global.getSourceFile()));
}

// What decides a brand mark for the file being linted.
interface MarkScope {
  readonly sources: LibrarySources;
  readonly checker: ts.TypeChecker;
  // The linted file. A module symbol declared in it is no mark here: this file holds the symbol's value, so it is the
  // minter of every witness the symbol keys.
  readonly file: ts.SourceFile | undefined;
}

// A property keyed by a house brand mark, a unique symbol this program declares: a `declare const` mark, which has no
// runtime value, or a module `const` symbol only its module builds values with. A well-known symbol (`[Symbol.iterator]`,
// `[Symbol.dispose]`) or an alias of one, a registry symbol and a library's symbol key members that real values carry. A
// library is the program's answer under `isLibrarySource`: a sibling workspace package reached through its `node_modules`
// link is an external import to the compiler, and its marks are still house marks.
function isBrandMarkKeyed({ sources, checker, file: linted }: MarkScope, property: ts.Symbol): boolean {
  // A homomorphic mapped type (`Readonly`, `Required`, `Pick`) makes new member symbols with no value declaration; each
  // keeps its source member's declarations, which name the mark.
  const member = property.valueDeclaration ?? property.getDeclarations()?.[0];
  const name = member === undefined ? undefined : ts.getNameOfDeclaration(member);
  if (name === undefined || !ts.isComputedPropertyName(name) || !ts.isIdentifier(name.expression)) {
    return false;
  }
  const declarations = resolveAlias(checker, checker.getSymbolAtLocation(name.expression))?.declarations ?? [];
  return (
    declarations.length > 0 &&
    declarations.every((declaration) => {
      const file = declaration.getSourceFile();
      return (
        ts.isVariableDeclaration(declaration) &&
        ((declaresUniqueSymbol(declaration) && isAmbient(declaration)) || (file !== linted && isModuleSymbol(sources, checker, declaration))) &&
        !(sources.isDefaultLibrary(file) || sources.isLibrary(file))
      );
    })
  );
}

// A phantom brand on any base: an intersection of a base type with an object type whose every member is keyed by a
// house brand mark, as `number & { readonly [floor]: true }` or `readonly string[] & { readonly [scrubSet]: true }`.
function isPhantomBrand(marks: MarkScope, type: ts.Type): boolean {
  if (!type.isIntersection()) {
    return false;
  }
  const marked = type.types.filter((member) => {
    const properties = isObjectFlagged(member) ? marks.checker.getPropertiesOfType(member) : [];
    return properties.length > 0 && properties.every((property) => isBrandMarkKeyed(marks, property));
  });
  return marked.length > 0 && marked.length < type.types.length;
}

// A witness: an object type, or an intersection of them, with a required member keyed by a house brand mark, as
// `interface PaintedArt { readonly [PAINTED]: true; readonly bare: Rgb }`. Only the mark's own module builds one, so any
// cast that names it, whatever the operand, forges it.
function isWitness(marks: MarkScope, type: ts.Type): boolean {
  return (
    !type.isUnion() &&
    isShape(type) &&
    marks.checker
      .getPropertiesOfType(type)
      // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript SymbolFlags is a compiler-owned bitfield.
      .some((property) => (property.flags & ts.SymbolFlags.Optional) === 0 && isBrandMarkKeyed(marks, property))
  );
}

// `castId` imported from the kit id module, through any import alias; a local function of the same name is not it.
function isKitCastId(checker: ts.TypeChecker, callee: ts.Node): boolean {
  const target = resolveAlias(checker, checker.getSymbolAtLocation(callee));
  return (
    target?.getName() === "castId" &&
    (target.declarations ?? []).some((declaration) => declaration.getSourceFile().fileName.replaceAll("\\", "/").endsWith(KIT_IDS))
  );
}

function namesRow(type: ts.Type): boolean {
  const symbol = type.aliasSymbol ?? type.getSymbol();
  return (
    symbol !== undefined &&
    (symbol.getName().endsWith(ROW_NAME) || (symbol.declarations ?? []).some((declaration) => declaration.getSourceFile().fileName.includes(DB_FILE)))
  );
}

// What the syntax alone settles; null when the checker has to be asked.
function syntacticReason(node: Assertion): string | null {
  const { expression } = node;
  if (
    (expression.type === AST_NODE_TYPES.TSAsExpression || expression.type === AST_NODE_TYPES.TSTypeAssertion) &&
    UNTYPED.has(expression.typeAnnotation.type)
  ) {
    return DOUBLE_CAST;
  }
  return isJsonParse(expression) ? JSON_CAST : null;
}

interface Judge {
  readonly checker: ts.TypeChecker;
  // A value that carries a brand: the brand, alone or beside `null` and `undefined`.
  readonly isBrand: (type: ts.Type) => boolean;
  // A type a cast or predicate names that holds a brand in any arm: `raw as ProbeId | number` mints the `ProbeId` arm.
  readonly namesBrand: (type: ts.Type) => boolean;
  // Naming `target` over `carried` adds a brand the value does not already hold. A whole brand is added unless the
  // checker already accepts the value as it. A union is judged by its brand arms: one is added when no arm of the
  // value carries its marks, so narrowing a row that already carries a witness's mark (`row is Row & { id: ChatId }`)
  // adds nothing.
  readonly addsBrand: (target: ts.Type, carried: ts.Type) => boolean;
  // The file is a mint home: a plain string may become a brand here.
  readonly mints: boolean;
}

function untypedReason({ checker, namesBrand }: Judge, target: ts.Type): string | null {
  if (declaredInContract(checker, target) || namesRow(target) || namesBrand(target)) {
    return UNTYPED_CAST;
  }
  if (isShape(target)) {
    return UNTYPED_SHAPE;
  }
  return isPrimitiveTarget(target) ? UNTYPED_PRIMITIVE : null;
}

// An empty `{}` built here and filled after the cast names nothing to read blind. Any other literal is judged by its own
// type: a spread of an opaque value (`{ ...JSON.parse(raw) }`) or a computed key that opens an index signature makes it opaque.
const isSpelledLiteral = (expression: TSESTree.Expression): boolean =>
  expression.type === AST_NODE_TYPES.ObjectExpression && expression.properties.length === 0;

// The arms a stand-in's cast names: each non-nullish member, an array by its element.
function namedArms(checker: ts.TypeChecker, target: ts.Type): readonly ts.Type[] {
  return (target.isUnion() ? target.types : [target])
    .filter((arm) => !isNullish(arm))
    .map((arm) => (checker.isArrayLikeType(arm) ? (checker.getIndexTypeOfType(arm, ts.IndexKind.Number) ?? arm) : arm));
}

// A shape the asserting file declares for the supplier's object: every declaration of the arm's alias or symbol sits in
// that file. A contract, a row or an inferred schema type is declared elsewhere.
function declaredIn(arm: ts.Type, file: ts.SourceFile): boolean {
  const declarations = (arm.aliasSymbol ?? arm.getSymbol())?.getDeclarations() ?? [];
  return declarations.length > 0 && declarations.every((declaration) => declaration.getSourceFile() === file);
}

// A bare call or construct signature, the platform `URL` constructor's shim: no property a wire shape could carry.
function isBareSignature(checker: ts.TypeChecker, arm: ts.Type): boolean {
  return (arm.getCallSignatures().length > 0 || arm.getConstructSignatures().length > 0) && checker.getPropertiesOfType(arm).length === 0;
}

// The type arguments of a generic reference (`Promise<ProbeView>`) or of an alias (`Readonly<ProbeView>`).
function typeArguments(checker: ts.TypeChecker, type: ts.Type): readonly ts.Type[] {
  // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags and ObjectFlags are compiler-owned bitfields.
  const reference = isObjectFlagged(type) && ((type as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference) !== 0;
  return [...(type.aliasTypeArguments ?? []), ...(reference ? checker.getTypeArguments(type as ts.TypeReference) : [])];
}

// A member another file's contract or row declares, reached through `extends`, an intersection, `Pick` or another mapped
// type: the member keeps the declaration it was copied from.
const copiedFromContractOrRow = (property: ts.Symbol, file: ts.SourceFile): boolean =>
  (property.getDeclarations() ?? []).some((declaration) => {
    const source = declaration.getSourceFile();
    return source !== file && (CONTRACT_FILE.test(source.fileName) || source.fileName.includes(DB_FILE));
  });

// Whether a type a stand-in's cast names is, or wraps, another file's contract, a row or a brand: itself, an arm of its
// union or intersection, its element, or, for a shape the asserting file declares, a member it copies from one, a
// member's type, an index signature's value, or what its call and construct signatures take and return. A wrapper
// declared here would otherwise pass the cast the wrapped type fails. A platform or library type ends the walk: it is the supplier's own. A contracts module's own
// shapes are judged by `standInReason`.
function wrapsForeign(judge: Judge, type: ts.Type, file: ts.SourceFile, seen = new Set<ts.Type>()): boolean {
  const { checker, isBrand } = judge;
  if (seen.has(type)) {
    return false;
  }
  seen.add(type);
  const local = declaredIn(type, file);
  if (isBrand(type) || namesRow(type) || (!local && declaredInContract(checker, type))) {
    return true;
  }
  const inner = (part: ts.Type): boolean => wrapsForeign(judge, part, file, seen);
  if (type.isUnionOrIntersection()) {
    return type.types.some(inner);
  }
  const element = checker.isArrayLikeType(type) ? checker.getIndexTypeOfType(type, ts.IndexKind.Number) : undefined;
  if (element !== undefined) {
    return inner(element);
  }
  const properties = checker.getPropertiesOfType(type);
  if (typeArguments(checker, type).some(inner) || properties.some((property) => copiedFromContractOrRow(property, file))) {
    return true;
  }
  if (!local) {
    return false;
  }
  const signatures = [...type.getCallSignatures(), ...type.getConstructSignatures()];
  const parameters = signatures.flatMap((signature) => signature.getParameters());
  return (
    properties.some((property) => inner(checker.getTypeOfSymbolAtLocation(property, file))) ||
    checker.getIndexInfosOfType(type).some((info) => inner(info.type)) ||
    signatures.some((signature) => inner(signature.getReturnType())) ||
    parameters.some((parameter) => inner(checker.getTypeOfSymbolAtLocation(parameter, file)))
  );
}

// What a stand-in's cast may name: a shape the asserting file declares for the platform's or the library's object.
// Naming it is not blind, since the supplier's declaration is what the shim restates; naming anything declared
// elsewhere (a contract, a row, an inferred schema type), or a local shape that wraps one, is judged as any untyped value
// is, and a brand is never handed over by a supplier outside the tree. In a contracts module or a `contract/` folder,
// where every local shape is a wire shape, only a bare call or construct signature is a shim.
function standInReason(judge: Judge, target: ts.Type, file: ts.SourceFile): string | null {
  const { checker, namesBrand } = judge;
  const arms = namedArms(checker, target);
  const shim = (arm: ts.Type): boolean => declaredIn(arm, file) && isBareSignature(checker, arm);
  if (namesBrand(target) || arms.some((arm) => wrapsForeign(judge, arm, file))) {
    return UNTYPED_CAST;
  }
  const shims = arms.every((arm) => declaredIn(arm, file)) && (!CONTRACT_FILE.test(file.fileName) || arms.every(shim));
  return shims ? null : untypedReason(judge, target);
}

/** How a cast's operand is supplied: by the platform or a library outside the tree, as an object literal that spells
 *  its own type, or as any other value. */
const OPERANDS = ["stand-in", "spelled-literal", "value"] as const;
type Operand = (typeof OPERANDS)[number];

// `raw as T` and `<T>raw` assert the same thing.
type Assertion = TSESTree.TSAsExpression | TSESTree.TSTypeAssertion;

interface Cast {
  readonly node: Assertion;
  readonly operand: Operand;
  readonly file: ts.SourceFile;
}

function typedReason(judge: Judge, { node, operand, file }: Cast, target: ts.Type, carried: ts.Type): string | null {
  if (operand !== "spelled-literal" && launders(judge.checker, target, carried)) {
    return GENERIC_CAST;
  }
  if (!judge.mints && mintsByParameter(judge.checker, target, judge.checker.getNonNullableType(carried))) {
    return GENERIC_TYPED_CAST;
  }
  if (operand !== "spelled-literal" && isOpaque(judge.checker, carried)) {
    return operand === "stand-in" ? standInReason(judge, target, file) : untypedReason(judge, target);
  }
  if (node.typeAnnotation.type === AST_NODE_TYPES.TSStringKeyword && judge.isBrand(carried)) {
    return STRIPPED_BRAND;
  }
  // Only a cast that adds the brand is a mint. One the checker already accepts narrows nothing, and one that only drops
  // `null` or `undefined` from a value already branded is a non-null assertion, not a mint.
  if (judge.mints || !judge.addsBrand(target, carried)) {
    return null;
  }
  // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
  return (judge.checker.getNonNullableType(carried).flags & ts.TypeFlags.StringLike) === 0 ? MINTED_VALUE_BRAND : MINTED_BRAND;
}

// What a predicate asserts about its parameter: a brand it adds, or whatever a type parameter names over an untyped value.
function predicateReason({ checker, addsBrand }: Judge, node: TSESTree.TSTypePredicate, predicateNode: ts.Node): string | null {
  if (node.typeAnnotation === null || node.parameterName.type !== AST_NODE_TYPES.Identifier) {
    return null;
  }
  const { name } = node.parameterName;
  const signature = predicateNode.parent;
  const parameter = ts.isFunctionLike(signature) ? signature.parameters.find((p) => ts.isIdentifier(p.name) && p.name.text === name) : undefined;
  if (parameter === undefined || !ts.isTypePredicateNode(predicateNode) || predicateNode.type === undefined) {
    return null;
  }
  const target = checker.getTypeFromTypeNode(predicateNode.type);
  const narrowed = checker.getTypeAtLocation(parameter.name);
  if (target.isTypeParameter() && isOpaque(checker, narrowed)) {
    return GENERIC_PREDICATE;
  }
  return addsBrand(target, narrowed) ? MINTED_BY_PREDICATE : null;
}

// `function f(u: UserId): ConsentingHostId; function f(u: UserId): UserId { … }` mints the brand at every call: the
// overload's return is a promise the implementation never makes. An ambient overload set has no implementation to judge.
function overloadMints({ checker, addsBrand }: Judge, declaration: ts.Node): boolean {
  if (!ts.isFunctionLike(declaration) || declaration.name === undefined) {
    return false;
  }
  const implementation = (checker.getSymbolAtLocation(declaration.name)?.declarations ?? []).find(
    (candidate): candidate is ts.FunctionLikeDeclaration => isFunctionLikeDeclaration(candidate) && candidate.body !== undefined,
  );
  const promised = checker.getSignatureFromDeclaration(declaration)?.getReturnType();
  const kept = implementation === undefined ? undefined : checker.getSignatureFromDeclaration(implementation)?.getReturnType();
  return promised !== undefined && kept !== undefined && addsBrand(promised, kept);
}

// zod's `custom`, however it is reached: `z.custom`, a renamed `z`, or a named import, judged by its declaration.
function isZodCustom(checker: ts.TypeChecker, sources: LibrarySources, callee: ts.Node): boolean {
  const name = ts.isPropertyAccessExpression(callee) ? callee.name : callee;
  const symbol = checker.getSymbolAtLocation(name);
  const target = symbol === undefined ? undefined : targetOf(checker, symbol);
  return (
    target?.getName() === ZOD_CUSTOM && (target.declarations ?? []).some((declaration) => sources.packageOf(declaration.getSourceFile())?.name === ZOD_PACKAGE)
  );
}

/** Refuses `x as unknown as T`, `JSON.parse(x) as T`, an `unknown` or `any` value cast to a contract, row, branded or object
 *  type, a branded value cast to `string`, and a plain string made a brand by `castId`, `as` or a type predicate outside a
 *  mint home. A cast or predicate named in `homes` is exempt; a file in `mintHomes` may mint brands. */
export function noUnsafeCastRule(homes: Readonly<Record<string, Readonly<Record<string, string>>>>, mintHomes: Readonly<Record<string, string>>): OrbRule {
  return {
    meta: { type: "problem", schema: [] },
    create(context: OrbRuleContext): RuleVisitor {
      const { program, checker, esTreeNodeToTSNodeMap: toTs } = requireTypeServices(context);
      const filename = posixPath(relative(context.cwd, context.filename));
      const sites = homes[filename] ?? {};
      const brand = brandedString(program, checker);
      const platform = platformDeclared(program, checker);
      const sources = librarySources(program, context.cwd);
      const marks: MarkScope = { sources, checker, file: program.getSourceFile(context.filename) };
      // A brand beside `null` or `undefined` is still the brand: `raw as UserId | null` mints as `raw as UserId` does.
      const isBrand = (type: ts.Type): boolean => {
        const present = checker.getNonNullableType(type);
        // An intersection whose members conflict (`Row & { kind: "other" }`) is empty, so every type accepts it; it
        // names no brand.
        if (isUntyped(present) || isNever(present) || checker.isTypeAssignableTo(present, checker.getNeverType())) {
          return false;
        }
        return isPhantomBrand(marks, present) || isWitness(marks, present) || (brand !== null && checker.isTypeAssignableTo(present, brand));
      };
      // Every mark a brand arm keys is a member of the value's arm, of a type the mark's own type accepts.
      const carriesMarks = (held: ts.Type, arm: ts.Type): boolean => {
        const keyed = checker.getPropertiesOfType(arm).filter((property) => isBrandMarkKeyed(marks, property));
        const own = checker.getPropertiesOfType(held);
        return (
          keyed.length > 0 &&
          keyed.every((mark) =>
            own.some(
              (member) => member.escapedName === mark.escapedName && checker.isTypeAssignableTo(checker.getTypeOfSymbol(member), checker.getTypeOfSymbol(mark)),
            ),
          )
        );
      };
      const scope: Judge = {
        checker,
        isBrand,
        namesBrand: (type) => {
          const present = checker.getNonNullableType(type);
          return isBrand(present) || (present.isUnion() && present.types.some(isBrand));
        },
        addsBrand: (target, carried) => {
          const present = checker.getNonNullableType(target);
          const held = checker.getNonNullableType(carried);
          if (checker.isTypeAssignableTo(held, present)) {
            return false;
          }
          if (isBrand(present)) {
            return true;
          }
          const heldArms = held.isUnion() ? held.types : [held];
          return present.isUnion() && present.types.filter(isBrand).some((arm) => !heldArms.some((value) => carriesMarks(value, arm)));
        },
        mints: Object.hasOwn(mintHomes, filename),
      };
      const castIdCall = (node: TSESTree.CallExpression): void => {
        const [raw] = node.arguments;
        const { callee } = node;
        // `castId(x)`, or `ids.castId(x)` through a namespace import; `isKitCastId` proves the name is the kit's.
        const name = callee.type === AST_NODE_TYPES.MemberExpression && !callee.computed ? callee.property : callee;
        if (
          scope.mints ||
          raw === undefined ||
          name.type !== AST_NODE_TYPES.Identifier ||
          Object.hasOwn(sites, context.sourceCode.getText(raw)) ||
          !isKitCastId(checker, toTs.get(name))
        ) {
          return;
        }
        const minted = checker.isTypeAssignableTo(checker.getTypeAtLocation(toTs.get(raw)), checker.getTypeAtLocation(toTs.get(node)));
        context.report({ node, message: minted ? REDUNDANT_CAST_ID : MINTED_BRAND });
      };
      // A stand-in lifts only the blind-value judgement: its double cast and its brand mint are judged as any other.
      const operandOf = (expression: TSESTree.Expression): Operand => {
        if (isStandIn(TS6_CAST_SYNTAX, toTs.get(expression), platform)) {
          return "stand-in";
        }
        return isSpelledLiteral(expression) ? "spelled-literal" : "value";
      };
      // `never`, spelled or reached by an empty intersection (`ProbeId & number`), is assignable to every type, so the cast
      // names whatever the place the value goes wants: judge that type. With no such place, the cast hands the value to nothing.
      const namedTarget = (cast: ts.Node, written: ts.Type): ts.Type | null => {
        if (!isNever(written)) {
          return written;
        }
        const wanted = ts.isExpression(cast) ? checker.getContextualType(cast) : undefined;
        return wanted === undefined || isNever(wanted) ? null : wanted;
      };
      const judge = (node: Assertion): void => {
        if (
          isConstCast(node.typeAnnotation) ||
          UNTYPED.has(node.typeAnnotation.type) ||
          isIncludesReceiver(node) ||
          Object.hasOwn(sites, context.sourceCode.getText(node.expression))
        ) {
          return;
        }
        const target = namedTarget(toTs.get(node), checker.getTypeFromTypeNode(toTs.get(node.typeAnnotation) as ts.TypeNode));
        if (target === null) {
          return;
        }
        const message =
          syntacticReason(node) ??
          typedReason(
            scope,
            { node, operand: operandOf(node.expression), file: toTs.get(node).getSourceFile() },
            target,
            checker.getTypeAtLocation(toTs.get(node.expression)),
          );
        if (message !== null) {
          context.report({ node, message });
        }
      };
      // `(x: AssetId): x is HostOwnedAssetId` is the same mint as `x as HostOwnedAssetId`, spelled where no cast exists.
      const predicate = (node: TSESTree.TSTypePredicate): void => {
        const message = scope.mints || Object.hasOwn(sites, context.sourceCode.getText(node)) ? null : predicateReason(scope, node, toTs.get(node));
        if (message !== null) {
          context.report({ node, message });
        }
      };
      const overload = (node: TSESTree.TSDeclareFunction | TSESTree.TSEmptyBodyFunctionExpression): void => {
        if (!scope.mints && overloadMints(scope, toTs.get(node))) {
          context.report({ node, message: MINTED_BY_OVERLOAD });
        }
      };
      const customSchema = (node: TSESTree.CallExpression): void => {
        if (scope.mints || Object.hasOwn(sites, context.sourceCode.getText(node)) || !isZodCustom(checker, sources, toTs.get(node.callee))) {
          return;
        }
        const [argument] = node.typeArguments?.params ?? [];
        if (argument !== undefined && scope.namesBrand(checker.getTypeFromTypeNode(toTs.get(argument) as ts.TypeNode))) {
          context.report({ node, message: MINTED_BY_CUSTOM_SCHEMA });
        }
      };
      const call = (node: TSESTree.CallExpression): void => {
        castIdCall(node);
        customSchema(node);
      };
      return {
        TSAsExpression: judge,
        TSTypeAssertion: judge,
        CallExpression: call,
        TSTypePredicate: predicate,
        TSDeclareFunction: overload,
        TSEmptyBodyFunctionExpression: overload,
      };
    },
  };
}
