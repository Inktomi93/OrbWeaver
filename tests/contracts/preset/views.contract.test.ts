import { COMPOSE_AXES } from "@orb/contracts/inference";
import { byCapabilityKnob, effectivePresetSchema, presetDetailSchema, presetSummarySchema, presetUsageViewSchema } from "@orb/contracts/preset";
import { VERSIONED_PARSE_FAILURES } from "@orb/contracts/versioned-config";
import { testModelId } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { makeCachePolicy, makePresetDetail, makePresetSummary } from "@orb/testkit/node/helpers";

test("preset output parsers retain normalized configuration and unreadable disclosure without admitting private config fields", () => {
  const detail = makePresetDetail();
  expect(presetDetailSchema.parse(detail)).toEqual(detail);
  expect(presetDetailSchema.safeParse({ ...detail, config: { ...detail.config, params: { ...detail.config.params, privateKnob: true } } }).success).toBe(false);
  for (const configUnreadable of [null, ...Object.values(VERSIONED_PARSE_FAILURES)]) {
    const summary = makePresetSummary({ configUnreadable });
    expect(presetSummarySchema.parse(summary)).toEqual(summary);
    expect(presetDetailSchema.parse({ ...detail, configUnreadable }).configUnreadable).toBe(configUnreadable);
  }
  expect(presetSummarySchema.safeParse({ ...makePresetSummary(), ownerId: "private-owner" }).success).toBe(false);
});

test("effective output keeps partial knobs and nullable mapping while refusing undeclared nested readings", () => {
  const reading = { value: 0.7, provenance: "explicit" };
  const effective = {
    cache: makeCachePolicy(),
    cacheWarnings: [],
    model: testModelId("chat-model"),
    knobs: { temperature: reading },
    qualityMapping: { quality: "deep", entries: [{ knob: "temperature", value: 0.8 }] },
    carriage: {
      axes: Object.fromEntries(COMPOSE_AXES.map((axis) => [axis, { status: "blocked" }])),
      controls: byCapabilityKnob(() => ({ status: "refused", code: "model-unstated" })),
      warnings: [],
    },
    route: { provider: "deepseek", wire: "openai-compat", api: "chat-completions", path: "/beta", nativeChat: null, samplerEnvelope: null },
    outputCoversThinking: false,
  };
  expect(effectivePresetSchema.parse(effective)).toEqual(effective);
  // The previewed route is part of the read: a readout that names none is refused.
  const { route: _route, ...routeless } = effective;
  expect(effectivePresetSchema.safeParse(routeless).success).toBe(false);
  // Every control has a verdict and every verdict a declared shape: a missing control or an unknown refusal is refused.
  const { temperature: _dropped, ...partialControls } = effective.carriage.controls;
  expect(effectivePresetSchema.safeParse({ ...effective, carriage: { ...effective.carriage, controls: partialControls } }).success).toBe(false);
  const unknownCode = { ...effective.carriage.controls, temperature: { status: "refused", code: "private-reason" } };
  expect(effectivePresetSchema.safeParse({ ...effective, carriage: { ...effective.carriage, controls: unknownCode } }).success).toBe(false);
  expect(effectivePresetSchema.parse({ ...effective, knobs: {}, qualityMapping: null }).knobs).toEqual({});
  expect(effectivePresetSchema.safeParse({ ...effective, knobs: { temperature: { ...reading, privateKnob: true } } }).success).toBe(false);
  expect(effectivePresetSchema.safeParse({ ...effective, knobs: { privateKnob: reading } }).success).toBe(false);
  expect(
    effectivePresetSchema.safeParse({
      ...effective,
      qualityMapping: { ...effective.qualityMapping, entries: [{ knob: "temperature", value: 0.8, privateDial: true }] },
    }).success,
  ).toBe(false);
  const usage = { isUserDefault: false, gmRooms: [] };
  expect(presetUsageViewSchema.parse(usage)).toEqual(usage);
  expect(presetUsageViewSchema.safeParse({ ...usage, privateRooms: ["hidden"] }).success).toBe(false);
});
