// What the familiar is doing this visit, shared by the Den's band, where the pet acts it out, and its Familiar tab,
// where the user cares for it: the care action playing (its kind and step), the food last served, and the away story
// the visit's greeting told. The band and the tab are separate shell subtrees, so this is a store, not a parent's state.

import type { BuddyEvent, BuddyFood } from "@orb/contracts/buddy";
import { createGatedStore } from "./create-gated-store.ts";

/** The care events a pet acts out. */
export type DenCareKind = Extract<BuddyEvent, "fed" | "fed-favourite" | "played">;

interface DenCompanionState {
  /** The care playing now and the pose step it is on, or `null` once it is done. */
  readonly care: { readonly kind: DenCareKind; readonly step: number } | null;
  /** The food last served this visit; the room's food slot shows it. */
  readonly food: BuddyFood | null;
  /** What happened while the user was away, as the visit's greeting said it; `null` until it answers. */
  readonly greeting: string | null;
}

const useDenCompanionStore = createGatedStore<DenCompanionState>("den-companion", () => ({ care: null, food: null, greeting: null }));

/** Reactive: the care playing now. */
export const useDenCareMotion = (): DenCompanionState["care"] => useDenCompanionStore((s) => s.care);
/** Reactive: the food last served this visit. */
export const useDenServedFood = (): BuddyFood | null => useDenCompanionStore((s) => s.food);
/** Reactive: the visit's away story. */
export const useDenGreeting = (): string | null => useDenCompanionStore((s) => s.greeting);

/** A care action starts playing; a treat also sets the food on show. */
export function startDenCare(kind: DenCareKind, food: BuddyFood | null): void {
  useDenCompanionStore.setState((s) => ({ care: { kind, step: 0 }, food: food ?? s.food }), false, "den-companion/care");
}

/** The care moves to its next pose, or ends after its last of `poses`. */
export function stepDenCare(poses: number): void {
  useDenCompanionStore.setState(
    (s) => ({ care: s.care === null || s.care.step + 1 >= poses ? null : { ...s.care, step: s.care.step + 1 } }),
    false,
    "den-companion/step",
  );
}

/** The visit's greeting answered; the first answer is the one the familiar says. */
export function setDenGreeting(line: string): void {
  useDenCompanionStore.setState((s) => ({ greeting: s.greeting ?? line }), false, "den-companion/greeting");
}
