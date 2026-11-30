// The config-SECTION contributor assembly, extracted from the authed door into its own `compose/` sibling
// (§7 + `client-compose-door-only`, the `home-tiles.ts` precedent): still ONE assembly, still door-owned. The door re-imports `configSections` and delivers it
// through `ConfigSectionRegistryProvider`.
//
// The config-SECTION contributor seam (§6c / pain-point §7 / SET-SEAMS §5.2, re-anchored on `ConfigGroupId`
// by the config revamp #866 S1): a feature raises ONE anchored section, the config host skims it — no growth
// of the host. ONE registry for EVERY anchor, delivered by a context mint: the LIST reads it for its rows +
// search, each host group's surface reads it for render. Adding a section is ONE line here.
//
// DOOR ORDER IS RENDER ORDER: within a group, sections render in the order they appear below.

import { DEFAULT_USER_SETTINGS } from "@orb/contracts/settings";
import {
  appearanceAccessibilitySection,
  appearanceBackgroundSection,
  appearanceEffectsSection,
  appearanceReadingSection,
  appearanceSizingSection,
} from "#features/app-shell";
import { automationBudgetSection, automationLibraryRulesSection } from "#features/automation";
import { familiarSections } from "#features/buddy";
import {
  appearanceAvatarsSection,
  appearanceMessageDetailsSection,
  appearanceMessageStyleSection,
  chatAttachmentQualitySection,
  chatMessageHandlingSection,
  chatStreamingSection,
  databankSettingsSection,
  memorySettingsSection,
  proseSettingsSection,
} from "#features/chat";
import { appearanceLooksSection } from "#features/config";
import { connectionsKeysSection, connectionsListSection, connectionsRolesSection } from "#features/credentials";
import { notificationDeliverySections } from "#features/notifications";
import { personaListSection, personaNotificationsSection } from "#features/persona";
import { pluginDistributeSection, pluginsBuddySection, pluginsInstalledSection, pluginsInstallSection } from "#features/plugin";
import {
  aboutSection,
  aboutUpdatesSection,
  adminApprovalsSection,
  adminCatalogSection,
  adminEmbeddingsSection,
  adminGlobalSettingsSection,
  adminLinkSsoSection,
  adminProvidersSection,
  adminUsersSection,
  mediaTrustSection,
  memoryTuningSection,
  multiUserSection,
  operationsSection,
  rateLimitsSection,
  systemTuningSection,
} from "#features/user-admin";
import { backupExportSection, backupImportSection, workloadsJobsSection, workloadsSchedulesSection, workloadsTuningSection } from "#features/workloads";
import { worldInfoSettingsSection } from "#features/world-info";
import { createContributorRegistry } from "#lib";
import type { ConfigSectionContribution } from "#state";
import { assertSettingsKeyPartition, assertTeachHonesty } from "#state";

export const configSections = createContributorRegistry<ConfigSectionContribution>("config-sections", [
  // personas ← the MANAGE surface as two sections: the list (the editor and the persona concepts are its
  // search leaves), then the notify switch. Playing a persona is the switcher's job, not a section here.
  personaListSection,
  personaNotificationsSection,
  // backup ← the two halves of the portability system, export ahead of import (§6.8).
  backupExportSection,
  backupImportSection,
  // connections ← the user's connection rows first (the unit every role references), then Model roles
  // (what a turn resolves), then the saved-key reuse view (inference program §5.3a).
  connectionsListSection,
  connectionsRolesSection,
  connectionsKeysSection,
  // automation ← C5's owner-global rule list + picker, then the owner ceiling (§6.8).
  automationLibraryRulesSection,
  automationBudgetSection,
  // chat-behavior ← the DECOMPOSED chat-behavior pane (SET-SEAMS stage 2) leading, then the sections that
  // were already contributions: chat/memory ① (the master switch), world-info ② (scanDepth/tokenBudget),
  // databank ④ (retrieval), prose (the model-facing wording, image prompts included). The two chat-owned knob groups come FIRST, which
  // reproduces the pre-split pane exactly (its own sections rendered above the contributed ones).
  chatMessageHandlingSection,
  chatStreamingSection,
  memorySettingsSection,
  chatAttachmentQualitySection,
  worldInfoSettingsSection,
  databankSettingsSection,
  proseSettingsSection,
  // notifications ← the per-kind delivery choice (pop up · inbox only · off), one section per kind group.
  ...notificationDeliverySections,
  ...familiarSections,
  // admin ← the former SYSTEM pane's five sections lead (SET-SEAMS stage 4 / §10 Q2 merged `system` INTO
  // `admin`, "system's sections becoming the first group"), in their pre-merge pane order …
  mediaTrustSection,
  multiUserSection,
  operationsSection,
  // … then the DECOMPOSED admin pane (SET-SEAMS stage 3) in its pre-split order (users · engines · model
  // catalog · card embeddings), then the AppSettings admin-tier sections that were already contributions.
  // All twelve are owned by user-admin (it owns the admin verbs + the admin-tier config).
  adminUsersSection,
  // A2 — the OIDC_REQUIRE_APPROVAL account-approval queue, right after Users.
  adminApprovalsSection,
  // B5 — the db-surgery-free "Link SSO identity" migration surface, right after Approvals.
  adminLinkSsoSection,
  adminProvidersSection,
  adminCatalogSection,
  adminEmbeddingsSection,
  adminGlobalSettingsSection,
  memoryTuningSection,
  rateLimitsSection,
  systemTuningSection,
  // about ← what this box IS (every member), then the admin's manual update check.
  aboutSection,
  aboutUpdatesSection,
  // workloads ← the DECOMPOSED workloads pane (SET-SEAMS stage 3): the jobs list and the schedules, ahead of
  // the analysis-tuning knobs (dupThreshold/computeThemesK/maxPairs/hubFraction) that were already a
  // contribution — reproducing the pre-split pane exactly.
  workloadsJobsSection,
  workloadsSchedulesSection,
  workloadsTuningSection,
  // appearance ← LOOKS leads (#866 S4/#297 — the first appearance decision; the theme picker + builder
  // folded in from the retired `theme` modal), then the DECOMPOSED appearance pane (SET-SEAMS stage 1) in
  // its pre-split order. Each section is owned by the feature that READS its knobs (§6): settings owns the
  // theme (D114), chat renders the message chrome, and app-shell paints accessibility/sizing/reading/effects/
  // background. Accessibility stays outside the fold, so nobody who needs it has to open one. The `advanced`
  // sections render inside the group's "Customize this look" fold (collapsed by default — the #297 explicit
  // custom arm).
  appearanceLooksSection,
  appearanceMessageStyleSection,
  appearanceAvatarsSection,
  appearanceSizingSection,
  appearanceMessageDetailsSection,
  appearanceBackgroundSection,
  appearanceAccessibilitySection,
  appearanceReadingSection,
  appearanceEffectsSection,
  // plugins ← Installed, then the buddy's waiting plugins (only once the viewer hatched one, D362), then Add-a-plugin
  // (UNGATED — everyone has their own plugins, D147), then the admin half (D147 clause (d), `when: viewer.isAdmin`)
  // LAST: your plugins first, the deployment-wide one after — the order a person meets them in (§6.8).
  pluginsInstalledSection,
  pluginsBuddySection,
  pluginsInstallSection,
  pluginDistributeSection,
]);

// S2 — the key partition (SET-SEAMS §2.3). N sections patching ONE UserSettings namespace (or the ONE
// AppSettings blob) is safe only while their claims are DISJOINT — the server merges per key and serializes
// the write, so disjoint patches commute. THROWS here, at the door's assembly sibling, on an overlap
// (including a claim NESTED inside another section's, e.g. two owners of one `rateLimits`) or on an
// uneditable knob inside a claimed user namespace.
assertSettingsKeyPartition(configSections, DEFAULT_USER_SETTINGS);

// S3 — teach honesty (owner rider R-TEACH). The TYPE makes a leaf's teach unforgettable; this sweep makes
// it unfakeable: an empty summary/affects, a reasonless {none}, or a related ref that resolves to nothing
// throws HERE, at assembly, over the real population — never a hollow pane at read time.
assertTeachHonesty(configSections);
