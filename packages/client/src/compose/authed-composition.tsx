// The authenticated registry assembly stays behind the lazy route and accepts its data runtime explicitly.

import type { ClientRuntime } from "#data";
import { youModal } from "#features/app-shell";
import { reauthModal } from "#features/auth";
import { makeDenSection } from "#features/buddy";
import { makeCharactersSection } from "#features/character";
import { ChatsWithCharacterPane, commandModal, makeChatsSection, newChatModal } from "#features/chat";
import { bindConfigPaletteGroups, makeConfigSection } from "#features/config";
import { addDocumentModal, databankSection } from "#features/databank";
import { makeCorpusSection } from "#features/discovery";
import { makeHomeSection } from "#features/home";
import { imageDetailModal, imageEditModal, imagineModal } from "#features/imagery";
import { BuddyProposalReview, extensionsSection, pluginCommandArgsModal, pluginDialogModal } from "#features/plugin";
import { presetsSection } from "#features/preset";
import { refinerySection } from "#features/refinery";
import { savedRostersModal } from "#features/roster-preset";
import { insightsCorpusMode } from "#features/stats";
import { labelsCorpusMode } from "#features/tag";
import { createContributorRegistry, createRegistry } from "#lib";
import type { AuthedComposition } from "#state";
import { assembleChrome, MODAL_SLOT_IDS, SECTION_IDS } from "#state";
import { makeChatContextContributors, makeChatContextRegions, messageToolsRenderers } from "./chat-context.ts";
import { configGroups } from "./config-groups.ts";
import { configSections } from "./config-sections.ts";
import {
  chatSettingsSections,
  chatSurfaceContributors,
  chromeWidgets,
  commandPaletteSources,
  corpusContextTabs,
  slashCommands,
  toolRenderers,
} from "./contributors.ts";
import { homeTiles } from "./home-tiles.ts";

// The palette hook retains module identity while reading the immutable canonical registry.
bindConfigPaletteGroups(configGroups);

// Modal identity and triggers belong to the production door, not individual mounted stories.
const modals = createRegistry("modals", MODAL_SLOT_IDS, {
  command: commandModal,
  newChat: newChatModal,
  addDocument: addDocumentModal,
  you: youModal,
  reauth: reauthModal,
  imagine: imagineModal,
  imageDetail: imageDetailModal,
  imageEdit: imageEditModal,
  pluginDialog: pluginDialogModal,
  pluginCommandArgs: pluginCommandArgsModal,
  savedRosters: savedRostersModal,
});

/** Assemble the authenticated graph over the same data runtime its providers deliver. */
export function createAuthedComposition({ queryClient, trpcProxy }: Pick<ClientRuntime, "queryClient" | "trpcProxy">): AuthedComposition {
  const chatContextContributors = makeChatContextContributors({ trpc: trpcProxy, queryClient });
  const chatContextRegions = makeChatContextRegions({ trpc: trpcProxy, queryClient });
  const sections = createRegistry("sections", SECTION_IDS, {
    home: makeHomeSection(homeTiles),
    chats: makeChatsSection({
      contextTabs: chatContextContributors,
      contextRegions: chatContextRegions,
      surfaces: chatSurfaceContributors,
      toolRenderers,
      settingsSections: chatSettingsSections,
    }),
    characters: makeCharactersSection((view) => <ChatsWithCharacterPane {...view} />),
    corpus: makeCorpusSection({ insights: insightsCorpusMode, labels: labelsCorpusMode, contextTabs: corpusContextTabs }),
    den: makeDenSection((session) => <BuddyProposalReview headSnapshotId={session.headSnapshotId} name={session.name} sessionId={session.id} />),
    config: makeConfigSection(configGroups),
    extensions: extensionsSection,
    databank: databankSection,
    presets: presetsSection,
    refinery: refinerySection,
  });

  const chrome = createContributorRegistry("chrome", assembleChrome({ sections: sections.list(), modals: modals.list(), widgets: chromeWidgets }));
  return {
    sections,
    modals,
    chrome,
    configSections,
    messageToolsRenderers,
    slashCommands,
    commandPaletteSources,
  };
}
