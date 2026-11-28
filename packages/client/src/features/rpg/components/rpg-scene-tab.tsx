// The SCENE tab ("Scene" — the NOW window): AmbientStrip → present-cast
// NpcCards → GOALS (a PROJECTION of the quest plane — active-only compact echo of the SAME `quests` rows
// the Quests tab homes; one datum, two lenses) → subjectName-grouped custom widgets (accent rides
// the strict-grammar ward: a stored `widget.accent` must pass the strict hex/OKLCH grammar, else it heals to the
// ordinal ramp) → the P5 CHOICE-echo shell (wired-when-ready — no choice plane exists; renders nothing
// until CYOA lands) → last-3 BeatLines ("Just now"). Scene = window; Journal = archive.
//
// EDIT-in-place, all host-only in v1 (`canEditShared`, which also folds the read-only pill's honest
// arm): ambient fields + game-tracker values + the cast IDENTITY rows ride `editSnapshot` (record/array
// overlay under [merge-clear]); a npc's TRACKED VALUES ride `patchActor` (the op door — an npc's
// values live on the per-actor plane, which left the image contract in R1); goals ride `upsertQuest`. Beats
// are a log (read-only by nature).

import type { RpgActorOp, RpgActorRef, RpgSnapshotState, RpgTrackerEntry, RpgTrackerView, RpgWeather } from "@orb/contracts/rpg";
import { clockTimeOfDay, RPG_TRACKER_VALUE_EMPTY, RPG_WEATHER_TYPES, TIME_OF_DAY_HOURS, trackerCeiling, trackerNumber } from "@orb/contracts/rpg";
import { InlineAction } from "@orb/ui/inline-action";
import { Stack } from "@orb/ui/layout";
import type { ReactElement, ReactNode } from "react";
import { MutedLine, Tip } from "#components";
import { useInvalidation, useTRPC } from "#data";
import { revealContextPanel } from "#state";
import type { RpgPanelState } from "../hooks/use-rpg-context-state.ts";
import { useDismissActor, useEditSnapshot, usePatchActor, usePromoteActor, useResyncFromStory } from "../hooks/use-rpg-mutations.ts";
import { resolveTrackerIcon, TRACKER_SHAPE_GLYPHS } from "../lib/glyphs.ts";
import { resolveTrackerColor, trackColorProps } from "../lib/track-color.ts";
import { RpgChoiceEcho } from "./rpg-choice-echo.tsx";
import { RpgFieldLock } from "./rpg-field-lock.tsx";
import { Kicker } from "./rpg-kicker.tsx";
import { RpgSceneCards } from "./rpg-scene-cards.tsx";
import type { SceneNpcEdit } from "./rpg-scene-npcs.tsx";
import { SceneKnownCharacters, SceneNpcs } from "./rpg-scene-npcs.tsx";
import type { AmbientStripProps } from "./tracker-blocks/index.ts";
import { AmbientStrip, BeatLine, GoalLine, MeterRow } from "./tracker-blocks/index.ts";

const RECENT_BEATS = 3;

// The strip's own field vocabulary, read off its props so this tab never re-spells the key union.
type AmbientField = Parameters<NonNullable<AmbientStripProps["onEditField"]>>[0];

/** An `editSnapshot` overlay for the ambient fields. The weather arrives PARTIAL: the merge keeps the leaves a
 *  patch omits, so one reading is written without restating the sky it belongs to. */
type AmbientPatch = { readonly [K in keyof RpgSnapshotState]?: K extends "weather" ? Partial<RpgWeather> | null : RpgSnapshotState[K] };

/** The CLEAR overlay for one ambient field — the [merge-clear] `null` where the leaf is nullable, and the
 *  leaf's own empty value where it is not. `location` is a TOTAL string in the snapshot state (its empty
 *  value is `""`), and the hand door REFUSES a `null` there rather than coercing it (edit-snapshot.ts gate 2),
 *  so the two arms are not interchangeable. A TOTAL map keyed by the strip's own field vocabulary: a new
 *  ambient field must state how it clears rather than silently inheriting the wrong arm.
 *
 *  `timeOfDay` IS NOT IN THIS MAP, and that is the point: its clear is the only one that needs a value the
 *  host is CARRYING (see {@link clearTimePatch}). Clearing the whole `clock` plane would take `day N` with
 *  it — a fact with no other host-side door to restore — so the field-scoped clears that CAN be constants
 *  live here and the one that cannot is built per call rather than smuggled in as `{clock: null}`. */
const AMBIENT_CLEAR: Readonly<Record<Exclude<AmbientField, "timeOfDay">, AmbientPatch>> = {
  location: { location: "" },
  date: { calendarDate: null },
  weather: { weather: null },
  temperature: { weather: { temperatureC: null } },
  visibility: { weather: { visibility: "" } },
};

/** THE DAY-PRESERVING TIME CLEAR. `clock` fuses two facts a story moves independently — a CALENDAR counter
 *  (`day`) and a TIME OF DAY (`hour`/`minute`) — so "clear the time" must clear the time and nothing else.
 *
 *  `{clock: null}` would destroy the day counter: `day 4` would vanish from the band, from the steering
 *  reminder's structured line and from `{{expr::rpg.scene.day}}`, and the next time-pick would resurrect the
 *  clock at a FABRICATED `day 1` (the rebuild's `?? 1`). Nothing in the panel can put the day back — the Date
 *  field writes `calendarDate`, and `update_scene.day` is the MODEL's door, not the host's. `hour`/`minute` are separately nullable for exactly this (`@orb/contracts/rpg` `ambient.ts`), so
 *  the clear keeps the day it is standing on and nulls only the time. */
function clearTimePatch(currentDay: number): AmbientPatch {
  return { clock: { day: currentDay, hour: null, minute: null } };
}

/** Build the `editSnapshot` overlay for one ambient field edit (timeOfDay steers the clock through
 *  the label→hour mapping). `next === null` is the strip's CLEAR (a closed-vocab field has no "nothing"
 *  member, so the clear rides the field's nullability — see the strip's header). Returns `null` for an
 *  unknown timeOfDay label (no-op). */
function ambientPatch(field: AmbientField, next: string | null, currentDay: number): AmbientPatch | null {
  if (next === null) {
    return field === "timeOfDay" ? clearTimePatch(currentDay) : AMBIENT_CLEAR[field];
  }
  if (field === "location") {
    return { location: next };
  }
  if (field === "date") {
    return { calendarDate: next };
  }
  if (field === "weather") {
    // The strip's Weather control is the closed-vocab PICKER, so `next` is already one of the eight types;
    // an unknown string is a no-op rather than a write the snapshot's write-boundary would reject. The
    // label is CLEARED: the host just overrode the sky, so the model's old flavor phrasing would now lie.
    const picked = RPG_WEATHER_TYPES.find((t) => t === next);
    return picked === undefined ? null : { weather: { type: picked, label: "" } };
  }
  if (field === "visibility") {
    return { weather: { visibility: next } };
  }
  if (field === "temperature") {
    // A blank box is the clear; anything that is not a number is a no-op rather than a write the snapshot's
    // write-boundary would reject.
    const text = next.trim();
    const degrees = Number(text);
    if (text === "") {
      return AMBIENT_CLEAR.temperature;
    }
    return Number.isFinite(degrees) ? { weather: { temperatureC: degrees } } : null;
  }
  // Honest lookup (no cast): an unknown label reads `undefined` off the record, so the guard is meaningful.
  const hours: Readonly<Record<string, number | undefined>> = TIME_OF_DAY_HOURS;
  const hour = hours[next];
  return hour === undefined ? null : { clock: { day: currentDay, hour, minute: 0 } };
}

export interface RpgSceneTabProps {
  readonly state: RpgPanelState;
}

/** The ambient field → snapshot lock-path map — the domain knowledge that lives in the feature,
 *  not the shared AmbientStrip. A hand edit of `date` locks the `calendarDate` path, `timeOfDay` locks
 *  `clock`; `location`/`weather` are their own paths. The weather's temperature and visibility write under
 *  `weather`, so the one pin sits on the Weather field and the two readings carry none. */
const AMBIENT_LOCK_PATH: Readonly<Record<AmbientField, keyof typeof LOCK_PATH_NAME | null>> = {
  location: "location",
  date: "calendarDate",
  timeOfDay: "clock",
  weather: "weather",
  temperature: null,
  visibility: null,
};

/** The Scene tab's edit callbacks, gated once on `canEditShared` (host on a game — hand edits are NOT
 *  gated by `trackersReadOnly`, D108). Splitting them out keeps the tab body under the complexity gate.
 *  Goals are NOT edited here (dual-homing) — the Quests tab is the quest plane's ONE edit home;
 *  a Scene goal row NAVIGATES there (`revealContextPanel("rpg.quests")`), never a second editor. */
interface SceneEditCallbacks {
  readonly onEditAmbient?: (field: AmbientField, next: string | null) => void;
  readonly npcEdit?: SceneNpcEdit;
  readonly onEditGameTracker?: (entry: RpgTrackerEntry, next: number) => void;
  /** Release a hand-lock path back to the model. Present only for a host (same gate as the edits). */
  readonly onReleaseLock?: (path: string) => void;
}

function useSceneEdits(state: RpgPanelState): SceneEditCallbacks {
  const { tracker, canEditShared, chatId } = state;
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const editSnapshot = useEditSnapshot({ trpc, invalidation });
  const patchActor = usePatchActor({ trpc, invalidation });
  const dismissActor = useDismissActor({ trpc, invalidation });
  const promoteActor = usePromoteActor({ trpc, invalidation });
  if (!canEditShared) {
    return {};
  }
  const write = (targetRef: RpgActorRef, op: RpgActorOp): void => patchActor.mutate({ chatId, targetRef, ops: [op] });
  return {
    onEditAmbient: (field, next): void => {
      const patch = ambientPatch(field, next, tracker.ambient?.clock?.day ?? 1);
      if (patch !== null) {
        editSnapshot.mutate({ chatId, patch });
      }
    },
    // EVERY cast edit is an OP on the actor's own row — identity and volatile alike — never a whole-plane image
    // rebuilt from the live npcs, which would pin the entire plane on one NPC's mood edit.
    npcEdit: {
      onEditIdentityText: (targetRef, field, text): void => write(targetRef, { op: "setIdentityText", field, text }),
      onEditRelationship: (targetRef, relationship): void => write(targetRef, { op: "setRelationship", relationship }),
      onEditTracker: (targetRef, def, next): void => {
        write(
          targetRef,
          def.shape === "list"
            ? {
                op: "setTracker",
                key: def.key,
                value: {
                  items: String(next)
                    .split(",")
                    .map((x) => x.trim()),
                },
              }
            : { op: "setTracker", key: def.key, value: { value: next } },
        );
      },
      onDismiss: (targetRef): void => dismissActor.mutate({ chatId, targetRef }),
      // R4 — the panel names the ACTOR and nothing else: the card's name, handle and description are all
      // DERIVED server-side off her own identity row. A client that could only ever see the plane in
      // projections must not author what lands in it (the R1 lesson, applied to the promotion door).
      onPromote: (targetRef): void => promoteActor.mutate({ chatId, targetRef }),
    },
    // GAME-subject tracker values ride editSnapshot's `trackerValues` record, keyed by tracker KEY (never a
    // label, so a rename never orphans the value). The written value is TOTAL
    // (`{value,max,items}` whole) because the snapshot merge recurses into it.
    onEditGameTracker: (entry, next): void =>
      editSnapshot.mutate({
        chatId,
        patch: { trackerValues: { [entry.def.key]: { ...RPG_TRACKER_VALUE_EMPTY, ...entry.value, value: Math.max(0, next) } } },
      }),
    // Release-only edit: an empty patch + the lock path to clear (a lock is metadata, not a leaf).
    onReleaseLock: (path): void => editSnapshot.mutate({ chatId, patch: {}, releaseLocks: [path] }),
  };
}

/** Every lock path this tab can pin → the plane's name in the reader's words (side-eye 08-01: five pins on
 *  one tab all announced the same sentence). ONE map: a new lockable path fails `tsc` here, never ships mute. */
const LOCK_PATH_NAME = {
  presentCharacters: "the present characters",
  trackerValues: "the game trackers",
  location: "the location",
  calendarDate: "the date",
  clock: "the time of day",
  weather: "the weather",
} as const;

/** The section-scoped hand-lock pin: `editSnapshot` stamps TOP-LEVEL patch paths, so one lock ⇒ one
 *  pin ⇒ one Release beside the section label, NAMED off the map above. `null` unless locked AND host. */
function sectionLockPin(locked: ReadonlySet<string>, path: keyof typeof LOCK_PATH_NAME, onReleaseLock: ((path: string) => void) | undefined): ReactNode {
  if (onReleaseLock === undefined || !locked.has(path)) {
    return null;
  }
  return <RpgFieldLock field={LOCK_PATH_NAME[path]} onRelease={(): void => onReleaseLock(path)} />;
}

/** The ambient card's props — the field values (nullable-honest), the edit callback, and the per-field
 *  lock pins, split from the tab body for the complexity gate. */
function ambientStripProps(
  ambient: RpgTrackerView["ambient"],
  locked: ReadonlySet<string>,
  onEditAmbient: ((field: AmbientField, next: string | null) => void) | undefined,
  onReleaseLock: ((path: string) => void) | undefined,
): Parameters<typeof AmbientStrip>[0] {
  // A clock with a day but NO time reads `null` and the Time field renders unset ("—"), which is exactly
  // what the host asked for when they cleared it — the day it kept is the band's business, not this field's.
  const timeLabel = ambient === null ? null : clockTimeOfDay(ambient.clock);
  const weather = ambient?.weather ?? null;
  return {
    ...(ambient !== null && ambient.location !== "" ? { location: ambient.location } : {}),
    ...(ambient !== null && ambient.calendarDate !== null ? { date: ambient.calendarDate } : {}),
    ...(timeLabel === null ? {} : { timeOfDay: timeLabel }),
    ...(weather === null ? {} : { weather: weather.type }),
    ...(weather === null || weather.temperatureC === null ? {} : { temperature: String(weather.temperatureC) }),
    ...(weather === null || weather.visibility === "" ? {} : { visibility: weather.visibility }),
    ...(onEditAmbient === undefined ? {} : { onEditField: onEditAmbient }),
    // The pin + Release on a hand-locked ambient field — host-only (rides `onReleaseLock`).
    ...(onReleaseLock === undefined
      ? {}
      : {
          lockSlot: (field: AmbientField): ReactNode => {
            const path = AMBIENT_LOCK_PATH[field];
            return path === null ? null : sectionLockPin(locked, path, onReleaseLock);
          },
        }),
  };
}

/** The lite Scene tab — ambient, cast, goals, the live choice echo, game trackers, beats. */
export function RpgSceneTab({ state }: RpgSceneTabProps): ReactElement {
  const { tracker } = state;
  const { onEditAmbient, npcEdit, onEditGameTracker, onReleaseLock } = useSceneEdits(state);

  const beats = tracker.recentBeats.slice(-RECENT_BEATS).reverse();
  const locked = new Set(tracker.lockedPaths);
  const ambient = tracker.ambient;
  // ONE actor list, partitioned by presence (R2) — the same two-boolean split the reminder makes, so what the
  // host sees on stage and what the model is told are the same set by construction.
  const npcActors = tracker.actors.filter((a) => a.actorRef.kind === "npc");
  const onStage = npcActors.filter((a) => a.presence);
  const offstage = npcActors.filter((a) => !a.presence);

  return (
    <Stack gap="section" data-slot="rpg-scene-tab">
      {ambient === null && onEditAmbient === undefined ? null : <AmbientStrip {...ambientStripProps(ambient, locked, onEditAmbient, onReleaseLock)} />}
      <SceneNpcs npcs={onStage} {...(npcEdit === undefined ? {} : { edit: npcEdit })} lockPin={sectionLockPin(locked, "presentCharacters", onReleaseLock)} />
      <SceneKnownCharacters offstage={offstage} {...(npcEdit === undefined ? {} : { edit: npcEdit })} />
      {/* The Goals section is a filtered ECHO of the quest plane: ACTIVE only, compact rows —
          the Quests tab is the plane's ONE edit home. A goal row NAVIGATES there. */}
      <SceneGoals quests={tracker.quests.filter((q) => q.status === "active")} />
      <RpgChoiceEcho state={state} />
      <SceneGameTrackers
        trackers={tracker.gameTrackers}
        {...(onEditGameTracker === undefined ? {} : { onEditGameTracker })}
        lockPin={sectionLockPin(locked, "trackerValues", onReleaseLock)}
      />
      <SceneBeats beats={beats} />
      <RpgSceneCards chatId={state.chatId} enabled={state.game.publicConfig.immersiveHtml} />
      <SceneResyncDoorway state={state} />
    </Stack>
  );
}

/** The panel-doorway to the host resync (HOST-only — rides `canEditShared`, the same shared-plane gate the
 *  edits use). Offered only when the scene reads STALE/EMPTY (no present characters AND no location) — the exact "panel
 *  out of sync?" state the escape hatch exists for. A member never sees it (the verb would refuse anyway; the gate
 *  keeps them from seeing a control that can't fire). The full control lives in the GM console; this is the
 *  discoverable inline pointer. */
function SceneResyncDoorway({ state }: { readonly state: RpgPanelState }): ReactElement | null {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const resync = useResyncFromStory({ trpc, invalidation });
  const { tracker } = state;
  const sceneStale = tracker.cast.length === 0 && (tracker.ambient === null || tracker.ambient.location === "");
  if (!(state.canEditShared && sceneStale)) {
    return null;
  }
  return (
    <MutedLine action={{ label: resync.isPending ? "Resyncing…" : "Resync from story →", onAction: (): void => resync.mutate({ chatId: state.chatId }) }}>
      Panel out of sync with the story?
    </MutedLine>
  );
}

/** The Goals echo: read-only rows that NAVIGATE to the quest plane's ONE edit home
 *  (the Quests tab) on click — never a second editor, never a dead echo. The row is a real button
 *  (keyboard-reachable, named by its GoalLine text). The Quests tab opens with nothing highlighted, so the
 *  name never promises a specific quest; its tooltip says where the row goes. */
function SceneGoals({ quests }: { readonly quests: RpgTrackerView["quests"] }): ReactElement | null {
  if (quests.length === 0) {
    return null;
  }
  return (
    <Stack gap="field">
      <Kicker>Goals</Kicker>
      {quests.map((quest) => {
        const total = quest.objectives.length;
        const filled = quest.objectives.filter((o) => o.completed).length;
        return (
          <Tip key={quest.id} text="Open in Quests">
            <InlineAction
              type="button"
              variant="ghost"
              step="label"
              onClick={(): void => revealContextPanel("rpg.quests")}
              reserveEdge={true}
              inset="control"
              textAlign="start"
              width="full"
            >
              <GoalLine text={quest.name} done={quest.status === "completed"} {...(total > 0 ? { clock: { filled, total } } : {})} />
            </InlineAction>
          </Tip>
        );
      })}
    </Stack>
  );
}

function SceneGameTrackers({
  trackers,
  onEditGameTracker,
  lockPin,
}: {
  readonly trackers: RpgTrackerView["gameTrackers"];
  readonly onEditGameTracker?: SceneEditCallbacks["onEditGameTracker"];
  /** The section-scoped `trackerValues` hand-lock pin — ONE lock covers every game-tracker value,
   *  so the pin renders once beside the section label. `null` when unlocked/not-host. */
  readonly lockPin?: ReactNode;
}): ReactElement | null {
  if (trackers.length === 0) {
    return null;
  }
  return (
    <Stack gap="field">
      <Kicker trailing={lockPin}>Trackers</Kicker>
      {trackers.map((entry, i) => (
        <MeterRow
          key={entry.def.key}
          label={entry.def.label}
          // Unset stays unset (side-eye 08-01) — the em-dash arm, never a synthesized `0/0`.
          value={trackerNumber(entry.value ?? undefined)}
          max={trackerCeiling(entry.def, entry.value ?? undefined)}
          // The host's picked glyph, else the tracker SHAPE glyph (the closed-vocab Record) — aria-hidden decoration;
          // the label stays the datum.
          glyph={resolveTrackerIcon(entry.def.icon) ?? TRACKER_SHAPE_GLYPHS[entry.def.shape]}
          // The def's host-picked color, warded by the strict hex/OKLCH grammar; else the ordinal ramp.
          {...trackColorProps(resolveTrackerColor(entry.def.color, i))}
          {...(entry.def.hint === "" ? {} : { note: entry.def.hint })}
          {...(onEditGameTracker === undefined ? {} : { onEditValue: (next: number): void => onEditGameTracker(entry, next) })}
        />
      ))}
    </Stack>
  );
}

function SceneBeats({ beats }: { readonly beats: readonly string[] }): ReactElement | null {
  if (beats.length === 0) {
    return null;
  }
  return (
    <Stack gap="field">
      <Kicker>Just now</Kicker>
      {beats.map((beat, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the rolling beat window renders plain BeatLine text; its slots hold no local state or actions.
        <BeatLine key={i}>{beat}</BeatLine>
      ))}
    </Stack>
  );
}
