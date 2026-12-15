// The plan file shared by the workflow, the transform and the checker-backed plan producer: one entry per door with
// stars, each star naming the source specifier and the exports to write in source order.

import type { PlanReader } from "../../lib/plan.ts";
import { PlanError, planField, planList, planObject, planText } from "../../lib/plan.ts";

export const DEFAULT_PLAN_FILE = "codemod-named-reexports.json";

/** One name a star source exports, with whether the export carries only a type. */
export interface PlannedName {
  readonly name: string;
  readonly typeOnly: boolean;
}

/** One `export * from` statement and its checked export list. */
export interface PlannedStar {
  readonly source: string;
  readonly names: readonly PlannedName[];
}

/** One front door file and its stars in source order. */
export interface PlannedDoor {
  readonly file: string;
  readonly stars: readonly PlannedStar[];
}

/** The checked plan for every package door with a star. */
export interface NamedReexportPlan {
  readonly doors: readonly PlannedDoor[];
}

const planBoolean: PlanReader<boolean> = (value, at) => {
  if (typeof value !== "boolean") {
    throw new PlanError(at, "a boolean");
  }
  return value;
};

const readName: PlanReader<PlannedName> = (value, at) => {
  const record = planObject(value, at);
  return {
    name: planField(record, at, "name", planText),
    typeOnly: planField(record, at, "typeOnly", planBoolean),
  };
};

const readStar: PlanReader<PlannedStar> = (value, at) => {
  const record = planObject(value, at);
  return {
    source: planField(record, at, "source", planText),
    names: planField(record, at, "names", planList(readName)),
  };
};

const readDoor: PlanReader<PlannedDoor> = (value, at) => {
  const record = planObject(value, at);
  return {
    file: planField(record, at, "file", planText),
    stars: planField(record, at, "stars", planList(readStar)),
  };
};

/** Reads a checked named-reexport plan, refusing a malformed entry. */
export const readNamedReexportPlan: PlanReader<NamedReexportPlan> = (value, at) => {
  const record = planObject(value, at);
  const doors = planField(record, at, "doors", planList(readDoor));
  const seen = new Set<string>();
  for (const door of doors) {
    if (seen.has(door.file)) {
      throw new PlanError(`${at}.doors`, `a door listed once (${door.file})`);
    }
    seen.add(door.file);
  }
  return { doors };
};
