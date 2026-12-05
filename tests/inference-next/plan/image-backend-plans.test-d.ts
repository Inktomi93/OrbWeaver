// @subject packages/inference-next/src/plan/media.ts
// A backend is handed a plan of its own wires only: the openai-compat backend cannot receive the Google plan and the
// Google backend cannot receive an openai-compat one, so neither needs a runtime check that the wire is the one it serves.
import type { ImageGenerateRequest } from "@orb/inference-next";
import { expectTypeOf, test } from "vitest";
import type { GoogleImagePlan, OpenAiCompatImagePlan } from "#inference-next/plan/media.ts";
import { GOOGLE_IMAGES, OPENAI_COMPAT_IMAGES, requireImagePlan } from "#inference-next/plan/media.ts";

declare const req: ImageGenerateRequest;

test("each backend's required image plan carries only the wires that backend serves", () => {
  expectTypeOf(requireImagePlan(req, GOOGLE_IMAGES)).toEqualTypeOf<GoogleImagePlan>();
  expectTypeOf(requireImagePlan(req, OPENAI_COMPAT_IMAGES)).toEqualTypeOf<OpenAiCompatImagePlan>();
  expectTypeOf(requireImagePlan(req, GOOGLE_IMAGES).wire).toEqualTypeOf<"google">();
  expectTypeOf(requireImagePlan(req, OPENAI_COMPAT_IMAGES).wire).not.toExtend<"google">();
  // @ts-expect-error the Google backend cannot hold an openai-compat plan
  const crossed: GoogleImagePlan = requireImagePlan(req, OPENAI_COMPAT_IMAGES);
  expectTypeOf(crossed).toBeObject();
});
