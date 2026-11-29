// The Background appearance SECTION (SET-SEAMS stage 1) — the background image kind + its library, fit and
// blur. The scrim is derived, not chosen (`BACKGROUND_SCRIM_DIM`). A settings-SECTION CONTRIBUTION at the `appearance` anchor owned by features/app-shell:
// app-shell PAINTS the background (`surfaces/app-shell.tsx` mounts the image/video layers off
// `#lib`'s `resolveThemeBackground`), so under §6 it owns the editor too.
//
// S1 — PATCH MINIMALITY: `OWNS` is spelled once and drives the projection, the seeded defaults, the form
// type and the contribution's `owns` claim. The background keys are ONE section deliberately — a
// newly-added background writes `backgroundLibrary` + the three `backgroundAsset*` selection fields in ONE
// patch (BG-D), so splitting them across sections would split an atomic write.

import { blobUrl } from "@orb/contracts/assets";
import type { AppearanceSettings, BackgroundLibraryEntry } from "@orb/contracts/settings";
import { DEFAULT_APPEARANCE_SETTINGS } from "@orb/contracts/settings";
import { pickKeys } from "@orb/kit/objects";
import { Button } from "@orb/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@orb/ui/collapsible";
import { Icon, Trash } from "@orb/ui/icons";
import { Row, Section, Stack } from "@orb/ui/layout";
import { removeActionName } from "@orb/ui/lib";
import type { MediaGridItem } from "@orb/ui/media-grid";
import { MediaGrid } from "@orb/ui/media-grid";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { ConfigTeachScope, QueryBoundary, SettingRow, SettingRowGroup } from "#components";
import { QueryErrorState, SkeletonRows, useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import type { AutosaveSession } from "#forms/editor";
import { createAutosaveEntityForm, SectionSaveStatus } from "#forms/editor";
import { appearanceDependenciesSet } from "#lib";
import { useUpdateBackground } from "../hooks/use-appearance-mutations.ts";
import { ADD_BACKGROUND_NAME, BACKGROUND_UNPICKED_REASON, OWNED_BACKGROUND_NAME } from "../lib/app-shell-names.ts";
import { BACKGROUND_BLUR_LABEL, BACKGROUND_FIT_LABEL, BACKGROUND_IMAGE_NAME } from "../lib/appearance-background-labels.ts";
import { APPEARANCE_BACKGROUND_KEYS, APPEARANCE_BACKGROUND_SUBCATEGORY } from "../lib/appearance-background-model.ts";
import { BACKGROUND_BLUR_MAX, BACKGROUND_BLUR_MIN } from "../lib/appearance-bounds.ts";
import { BACKGROUND_FIT_ITEMS } from "../lib/appearance-select-items.ts";
import { BackgroundUploadField } from "./background-upload-field.tsx";
import { ExternalBackgroundField } from "./external-background-field.tsx";
import { OwnedBackgroundField } from "./owned-background-field.tsx";

type BackgroundForm = Pick<AppearanceSettings, (typeof APPEARANCE_BACKGROUND_KEYS)[number]>;

const BackgroundAutosaveForm = createAutosaveEntityForm<BackgroundForm>({
  defaultValues: pickKeys(DEFAULT_APPEARANCE_SETTINGS, APPEARANCE_BACKGROUND_KEYS),
});

const BACKGROUND_ENTITY_ID = "appearance-background";

/** The Background section body — mounted at the appearance pane's contributed-sections anchor. */
export function AppearanceBackgroundSection({ anchorId, sectionId }: { readonly anchorId: string; readonly sectionId: string }): ReactElement {
  return (
    <QueryBoundary
      resetKeys={[]}
      fallback={<SkeletonRows count={4} shape="line" />}
      renderError={(_error, retry): ReactElement => <QueryErrorState label="your background settings" onRetry={retry} />}
    >
      <BackgroundFormBody anchorId={anchorId} sectionId={sectionId} />
    </QueryBoundary>
  );
}

function BackgroundFormBody({ anchorId, sectionId }: { readonly anchorId: string; readonly sectionId: string }): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const { data } = useSuspenseQuery(trpc.settings.getUserSettings.queryOptions());
  const update = useUpdateBackground({ trpc, invalidation });

  const save = (values: BackgroundForm): Promise<unknown> => update.mutateAsync({ section: "appearance", patch: values });

  return (
    <BackgroundAutosaveForm entityId={BACKGROUND_ENTITY_ID} serverValues={pickKeys(data.config.appearance, APPEARANCE_BACKGROUND_KEYS)} save={save}>
      {(session): ReactElement => <BackgroundBody anchorId={anchorId} sectionId={sectionId} session={session} />}
    </BackgroundAutosaveForm>
  );
}

const NONE_TILE_ID = "none";
const ASSET_PREFIX = "entry:";
const THUMB_WIDTH = 96;

interface BackgroundTile extends MediaGridItem {
  readonly apply: (form: AutosaveSession<BackgroundForm>["form"]) => void;
}

/** The picked-tile write — kind DERIVES from the tile (R-BG: `backgroundImageKind` is storage detail, not
 *  a control), and every selection field lands in ONE autosave patch (BG-D). There used to be a second
 *  writer here for the bundled plates (`kind:"seeded"` + a catalog slug); the plates are ordinary library
 *  entries since 2026-09-18, so `asset` is the only image writer. */
function writeAsset(form: AutosaveSession<BackgroundForm>["form"], entry: BackgroundLibraryEntry): void {
  form.setFieldValue("backgroundImageKind", "asset");
  form.setFieldValue("backgroundAssetId", entry.assetId);
  form.setFieldValue("backgroundAssetHash", entry.assetHash);
  form.setFieldValue("backgroundAssetMime", entry.mime);
}

function writeNone(form: AutosaveSession<BackgroundForm>["form"]): void {
  form.setFieldValue("backgroundImageKind", "none");
}

function BackgroundBody({
  anchorId,
  sectionId,
  session,
}: {
  readonly anchorId: string;
  readonly sectionId: string;
  readonly session: AutosaveSession<BackgroundForm>;
}): ReactElement {
  const { form, saveState, retrySave } = session;
  // A newly-added background — uploaded or materialized from a URL — SAVES to the library (BG-D) and becomes
  // the live one in the same autosave patch. Byte-identical adds legitimately produce two rows: `assetId` is
  // content-addressed and shared, `entryId` is the per-row identity (F-P2), so no de-duplication here.
  const addBackground = (entry: BackgroundLibraryEntry): void => {
    form.setFieldValue("backgroundLibrary", [...form.state.values.backgroundLibrary, entry]);
    form.setFieldValue("backgroundImageKind", "asset");
    form.setFieldValue("backgroundAssetId", entry.assetId);
    form.setFieldValue("backgroundAssetHash", entry.assetHash);
    form.setFieldValue("backgroundAssetMime", entry.mime);
  };
  // Removing the SELECTED entry also clears the selection in the SAME patch (BG-D — a dangling assetId
  // would paint a background the library no longer names).
  const removeEntry = (entry: BackgroundLibraryEntry): void => {
    const values = form.state.values;
    form.setFieldValue(
      "backgroundLibrary",
      values.backgroundLibrary.filter((row) => row.entryId !== entry.entryId),
    );
    if (values.backgroundImageKind === "asset" && values.backgroundAssetId === entry.assetId) {
      writeNone(form);
    }
  };
  return (
    <Section container={true} divider={true} heading={APPEARANCE_BACKGROUND_SUBCATEGORY.label} id={anchorId}>
      {/* R-BG (#866 S4): an inherently VISUAL choice picks by THUMBNAIL — one grid: None · every library
          entry (which is where the bundled scene plates live since `kind:"seeded"` retired); the selected
          tile wears the ring; `backgroundImageKind` derives from the tap and is never a user-facing
          control. */}
      <ConfigTeachScope value={{ group: "appearance", sub: APPEARANCE_BACKGROUND_SUBCATEGORY }}>
        <Stack gap="block">
          {/* `span` (#932): a thumbnail grid is a CANVAS, so the row draws the registry lead (name · `i` ·
              gloss) above it instead of pretending to be a two-column knob row with an empty label. */}
          <SettingRowGroup>
            <SettingRow settingId="background-image" span={true}>
              <form.Subscribe selector={(state): BackgroundForm => state.values}>
                {(values): ReactElement => <BackgroundPickGrid form={form} values={values} />}
              </form.Subscribe>
            </SettingRow>
          </SettingRowGroup>

          {/* MANAGE — the grid above IS the library, so removal acts on the picked tile instead of listing every
              background a second time. */}
          <form.Subscribe selector={(state): BackgroundForm => state.values}>
            {(values): ReactElement | null => {
              const picked =
                values.backgroundImageKind === "asset" ? values.backgroundLibrary.find((entry) => entry.assetId === values.backgroundAssetId) : undefined;
              return picked === undefined ? null : (
                <Button self="start" variant="ghost" onClick={(): void => removeEntry(picked)} size="sm" type="button">
                  <Icon icon={Trash} size="sm" />
                  {removeActionName(picked.name)}
                </Button>
              );
            }}
          </form.Subscribe>

          {/* ADD — one door at the grid's end; both ways in funnel through the SAME append+select path
              (BG-D), so `/setbackground <name>` and the carried-background picker see every background. */}
          <Collapsible>
            {/* `interactiveKicker`, NOT `kicker` (#1216). This label IS the visible name of a control, and
                `kicker` rides `--text-micro` (10.5px) — design-audit measured it there, under the 11px
                functional floor for interactive copy. The voice beside it exists for exactly this case and
                keeps the tracked instrument register while taking the readable 13px label step, so the door
                stays typographically part of the band it ends without being a footnote you have to lean in
                to read. Not a bare size class: the register is a voice decision, and voices are the closed
                axis a feature may speak. */}
            <CollapsibleTrigger size="control">
              <Text as="span" voice="interactiveKicker">
                {ADD_BACKGROUND_NAME}
              </Text>
            </CollapsibleTrigger>
            <CollapsiblePanel>
              <Stack gap="field">
                <form.Subscribe selector={(state): string => state.values.backgroundAssetHash}>
                  {(hash): ReactElement => <BackgroundUploadField currentHash={hash} onUploaded={addBackground} />}
                </form.Subscribe>
                <ExternalBackgroundField onAdded={addBackground} />
              </Stack>
            </CollapsiblePanel>
          </Collapsible>

          {/* FROM YOUR IMAGES — a gallery or generated picture becomes a backdrop with no second upload. Its own disclosure
              so the owned-image read costs nothing until it opens, and it ends in the SAME append+select path. */}
          <Collapsible>
            <CollapsibleTrigger size="control">
              <Text as="span" voice="interactiveKicker">
                {OWNED_BACKGROUND_NAME}
              </Text>
            </CollapsibleTrigger>
            <CollapsiblePanel>
              <OwnedBackgroundField onPicked={addBackground} />
            </CollapsiblePanel>
          </Collapsible>

          {/* Fit and blur shape a picked image, so each stays on screen but disabled, with its reason, until its manifest
              dependencies are set. */}
          <form.Subscribe selector={(state): BackgroundForm => state.values}>
            {(values): ReactElement => {
              const fitLive = appearanceDependenciesSet("backgroundFit", values);
              const blurLive = appearanceDependenciesSet("backgroundBlur", values);
              return (
                <SettingRowGroup>
                  <SettingRow settingId="background-fit">
                    <form.AppField name="backgroundFit">
                      {(field): ReactElement => (
                        <field.SelectField
                          label={BACKGROUND_FIT_LABEL}
                          items={BACKGROUND_FIT_ITEMS}
                          disabled={!fitLive}
                          {...(fitLive ? {} : { description: BACKGROUND_UNPICKED_REASON })}
                        />
                      )}
                    </form.AppField>
                  </SettingRow>
                  <SettingRow settingId="background-blur">
                    <form.AppField name="backgroundBlur">
                      {(field): ReactElement => (
                        <field.SliderField
                          label={BACKGROUND_BLUR_LABEL}
                          min={BACKGROUND_BLUR_MIN}
                          max={BACKGROUND_BLUR_MAX}
                          disabled={!blurLive}
                          {...(blurLive ? {} : { description: BACKGROUND_UNPICKED_REASON })}
                        />
                      )}
                    </form.AppField>
                  </SettingRow>
                </SettingRowGroup>
              );
            }}
          </form.Subscribe>
        </Stack>
      </ConfigTeachScope>
      <Row gap="field" align="center">
        <SectionSaveStatus id={sectionId} state={saveState} onRetry={retrySave} />
      </Row>
    </Section>
  );
}

/** The tile the CURRENT form values light — the grid speaks in tiles; the kind is storage detail. */
function selectedTileKey(values: BackgroundForm): string | null {
  if (values.backgroundImageKind === "none") {
    return NONE_TILE_ID;
  }
  const entryId = values.backgroundLibrary.find((entry) => entry.assetId === values.backgroundAssetId)?.entryId;
  return entryId === undefined ? null : `${ASSET_PREFIX}${entryId}`;
}

/** The ONE tile population over the FORM's own values (a just-added entry appears immediately). */
function BackgroundPickGrid({ form, values }: { readonly form: AutosaveSession<BackgroundForm>["form"]; readonly values: BackgroundForm }): ReactElement {
  const tiles: readonly BackgroundTile[] = [
    { id: NONE_TILE_ID, alt: "No background", apply: writeNone },
    ...values.backgroundLibrary.map(
      (entry): BackgroundTile => ({
        id: `${ASSET_PREFIX}${entry.entryId}`,
        alt: entry.name,
        ...(entry.mime.startsWith("video/") ? {} : { thumbUrl: `${blobUrl(entry.assetHash)}?w=${THUMB_WIDTH}` }),
        apply: (f): void => writeAsset(f, entry),
      }),
    ),
  ];
  const selectedKey = selectedTileKey(values);

  return (
    <MediaGrid
      ariaLabel={BACKGROUND_IMAGE_NAME}
      width="full"
      maxHeight="scrollMd"
      items={tiles}
      minCellWidth={THUMB_WIDTH}
      selection={{
        selectedIds: new Set(selectedKey === null ? [] : [selectedKey]),
        onToggle: (id): void => {
          tiles.find((tile) => tile.id === id)?.apply(form);
        },
      }}
    />
  );
}
