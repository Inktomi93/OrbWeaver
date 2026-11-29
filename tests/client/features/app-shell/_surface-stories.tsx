import { requireQueryBoundary } from "@orb/client/data";
import { AppShell } from "@orb/client/features/app-shell";
import type { ImageSubject, ImagineSeed, ModalSlotId, SectionId } from "@orb/client/state";
import {
  openCharacterTrust,
  openConfigTo,
  openImageDetail,
  openImageEdit,
  openImagine,
  openModal,
  openPluginDialog,
  selectPreset,
  setActiveSection,
  useSectionRegistry,
} from "@orb/client/state";
import type { AppearanceSettings } from "@orb/contracts/settings/appearance";
import type { ConfigGroupId } from "@orb/contracts/settings-catalog";
import { FORBID_EXTERNAL_MEDIA_CONFIG_SETTING, MEDIA_TRUST_CONFIG_SUB } from "@orb/contracts/settings-catalog";
import type { CharacterId, PresetId } from "@orb/kit/ids";
import { CtAppearanceChannels, CtClientProviders } from "@orb/testkit/browser";
import { Container } from "@orb/ui/layout";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

// Every mount through these stories checks that each suspending read sits under a QueryBoundary.
requireQueryBoundary();

/** The production shell with one registered section active: its rail, header, list, content and context panes. */
export function SectionShellStory({ section }: { readonly section: SectionId }): ReactElement {
  useState(() => {
    setActiveSection(section);
    return true;
  });
  return (
    <CtClientProviders>
      <AppShell />
    </CtClientProviders>
  );
}

/** The production shell on the presets section with one preset open, so the editor and readout mount its loaded detail. */
export function PresetDetailShellStory({ presetId }: { readonly presetId: PresetId }): ReactElement {
  useState(() => {
    setActiveSection("presets");
    selectPreset(presetId);
    return true;
  });
  return (
    <CtClientProviders>
      <AppShell />
    </CtClientProviders>
  );
}

/** The production shell with one registered modal open over the home section. */
export function ModalShellStory({ modal }: { readonly modal: ModalSlotId }): ReactElement {
  // StrictMode runs this initializer twice, and a section write dismisses a content-scoped modal, so the open stays the only write.
  useState(() => {
    openModal(modal);
    return true;
  });
  return (
    <CtClientProviders>
      <AppShell />
    </CtClientProviders>
  );
}

function ConfigGroupContent({ group }: { readonly group: ConfigGroupId }): ReactElement {
  const definition = useSectionRegistry().get("config");
  useState(() => {
    openConfigTo(group);
    return true;
  });
  if (typeof definition.content !== "function") {
    throw new Error("The production settings section has no content renderer");
  }
  return <>{definition.content()}</>;
}

/**
 * The production settings content for one registered group, isolated from route and shell mounting. Named appearance
 * reaches the root through the production channel writer the shell would otherwise run.
 */
export function ConfigGroupStory({ group, appearance }: { readonly group: ConfigGroupId; readonly appearance?: Partial<AppearanceSettings> }): ReactElement {
  const content = (
    <div style={{ height: 900, width: 900, minHeight: 0, display: "flex" }}>
      <Container style={{ flex: 1, minWidth: 0 }}>
        <ConfigGroupContent group={group} />
      </Container>
    </div>
  );
  return (
    <CtClientProviders>{appearance === undefined ? content : <CtAppearanceChannels settings={appearance}>{content}</CtAppearanceChannels>}</CtClientProviders>
  );
}

// StrictMode runs this initializer twice, and a section write dismisses a content-scoped modal, so the seed stays the only write.
function SeededShell({ seed }: { readonly seed: () => void }): ReactElement {
  useState(() => {
    seed();
    return true;
  });
  return <AppShell />;
}

/** The `imagine` modal opened with a slash-command seed, the way the composer opens it. */
export function ImagineModalStory({ seed }: { readonly seed: ImagineSeed }): ReactElement {
  return (
    <CtClientProviders>
      <SeededShell seed={(): void => openImagine(seed)} />
    </CtClientProviders>
  );
}

/** The image `imageDetail` or `imageEdit` modal opened on one subject, the way a room image opens it. */
export function ImageSubjectModalStory({ modal, subject }: { readonly modal: "imageDetail" | "imageEdit"; readonly subject: ImageSubject }): ReactElement {
  return (
    <CtClientProviders>
      <SeededShell seed={(): void => (modal === "imageDetail" ? openImageDetail(subject) : openImageEdit(subject))} />
    </CtClientProviders>
  );
}

/** The `pluginDialog` modal opened on one registered dialog surface. */
export function PluginDialogModalStory({ subject }: { readonly subject: Parameters<typeof openPluginDialog>[0] }): ReactElement {
  return (
    <CtClientProviders>
      <SeededShell seed={(): void => openPluginDialog(subject)} />
    </CtClientProviders>
  );
}

/** The production shell with the two doors the row notice's controls call, pressed by the window events the spec names. */
export function TrustDoorsShellStory({
  characterId,
  events,
}: {
  readonly characterId: CharacterId;
  readonly events: { readonly trust: string; readonly admin: string };
}): ReactElement {
  useEffect(() => {
    const openTrust = (): void => openCharacterTrust(characterId);
    const openAdmin = (): void => openConfigTo("admin", MEDIA_TRUST_CONFIG_SUB, FORBID_EXTERNAL_MEDIA_CONFIG_SETTING);
    globalThis.addEventListener(events.trust, openTrust);
    globalThis.addEventListener(events.admin, openAdmin);
    return (): void => {
      globalThis.removeEventListener(events.trust, openTrust);
      globalThis.removeEventListener(events.admin, openAdmin);
    };
  }, [characterId, events.trust, events.admin]);
  return (
    <CtClientProviders>
      <AppShell />
    </CtClientProviders>
  );
}
