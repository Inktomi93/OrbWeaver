// components/ front door — client-shared composites over @orb/ui (UI-Arch §2.1: NOT @orb/ui itself —
// ui stays parts-only; these are cross-feature composites with no single feature owner).
export type { AvatarUploadParts } from "./avatar-upload.tsx";
export { useAvatarUpload } from "./avatar-upload.tsx";
export { BackgroundSourceField } from "./background-source-field.tsx";
export type { BandProps } from "./band.tsx";
export { Band } from "./band.tsx";
export type { BuddyProposalCardData } from "./buddy-proposal-card.tsx";
export { BuddyProposalCard } from "./buddy-proposal-card.tsx";
export { CharacterPicker } from "./character-picker.tsx";
export { CollectionGrid } from "./collection-grid.tsx";
export { CommitRow } from "./commit-row.tsx";
export { ConfirmDialog, DestructiveAction } from "./confirm-dialog.tsx";
export type { ConfirmedAction } from "./confirmed-action.ts";
export { connectionItems } from "./connection-role-items.ts";
export { useSetBinding, useUpdateConnection } from "./connection-role-mutations.ts";
export { ConnectionRoleSlot } from "./connection-role-slot.tsx";
export { ConnectionWindowDoor } from "./connection-window-door.tsx";
export type { ContentPaneMeasure } from "./content-pane.tsx";
export { ContentPane, ContentPaneBand, ContentPaneBody } from "./content-pane.tsx";
export { ContextTabBody } from "./context-tab-body.tsx";
export { CountText } from "./count-text.tsx";
export { DescribedMenuItem } from "./described-menu-item.tsx";
export { DetailHeader } from "./detail-header.tsx";
export { DialogFailure } from "./dialog-failure.tsx";
export { EditableTagChip } from "./editable-tag-chip.tsx";
export { EditorPage } from "./editor-page.tsx";
export { EmbedRefusalAlert } from "./embed-refusal-alert.tsx";
export { useEmbedRefusalToastAfterUnmount } from "./embedder-refusal-toast.ts";
export { EntryListEditor } from "./entry-list-editor.tsx";
export type { FaceStripItem } from "./face-strip.tsx";
export { FaceStrip } from "./face-strip.tsx";
export { FlowDialog } from "./flow-dialog.tsx";
export { CommitFooter, CommitForm, DismissDialog, FormDialog, FormDialogPopup, FormDialogRoot, RequiredFormDialog } from "./form-dialog.tsx";
export { FormingChip } from "./forming-chip.tsx";
export { useFramedLinkConfirm } from "./framed-link-confirm.tsx";
export { ImportedChatsMemoryOffer } from "./imported-chats-memory-offer.tsx";
export type { LibraryRowActions } from "./library-row.tsx";
export { LibraryRow } from "./library-row.tsx";
export { LibraryListRows, LibrarySurfaceShell } from "./library-surface.tsx";
export { ListPage } from "./list-page.tsx";
export { ListPaneHeaderHost } from "./list-pane-header-host.tsx";
export { MacroBrowser } from "./macro-browser.tsx";
export { SCHEDULE_SAVE_ESTIMATE_FAILED, SCHEDULE_SAVE_OWNER_ONLY } from "./model-run-confirm-copy.ts";
export type { ModelRunConfirmDialogProps } from "./model-run-confirm-dialog.tsx";
export { ModelRunConfirmDialog } from "./model-run-confirm-dialog.tsx";
export { MutedLine } from "./muted-line.tsx";
export { Notice } from "./notice.tsx";
export type { OverflowAction } from "./overflow-actions.tsx";
export { OverflowActions, OverflowMenuForms } from "./overflow-actions.tsx";
export type { PanelEdgeSide } from "./panel-edge-control.tsx";
export { PanelEdgeControl } from "./panel-edge-control.tsx";
export { PickerDialog } from "./picker-dialog.tsx";
export { CharacterTrustNotice, HeldCardsNotice, PlainReplyNotice, RowTrustScope } from "./plain-content-notice.tsx";
export { QueryBoundary } from "./query-boundary.tsx";
export { RegexAxesGlyphs } from "./regex-axes-glyphs.tsx";
export { RegexScopeOrder } from "./regex-scope-order.tsx";
export { RegexScriptPicker } from "./regex-script-picker.tsx";
export type { GateVerdict, ReindexConfirm } from "./reindex-confirm.tsx";
export { useReindexConfirm } from "./reindex-confirm.tsx";
export type { RelationManagerItem } from "./relation-manager-section.tsx";
export { RelationManagerSection } from "./relation-manager-section.tsx";
export type { RolePresetSelectProps } from "./role-preset-select.tsx";
export { RolePresetSelect } from "./role-preset-select.tsx";
export type { RowDestructiveAction } from "./row-actions-menu.tsx";
export { RowActionsMenu } from "./row-actions-menu.tsx";
export { RowToggleAction } from "./row-toggle-action.tsx";
export type { ReportedFrame } from "./row-trust.ts";
export { useReportFrameTrust, useRowFrames } from "./row-trust.ts";
export { SettingRowGroup } from "./setting-row-group.tsx";
export { SettingCheckboxRow, SettingSwitchRow } from "./setting-switch-row.tsx";
export { ConfigTeachScope, SettingRow } from "./setting-teach-row.tsx";
export { SettingTrackRow } from "./setting-track-row.tsx";
export { SettingsPane } from "./settings-pane.tsx";
export { BACKGROUND_GRID_NAME, CHARACTER_SEARCH_NAME, CORNER_RADIUS_NAME, FONT_FIELD_NAME, TAG_READ_LABEL } from "./shared-control-names.ts";
export { SheetDialog } from "./sheet-dialog.tsx";
export { SkipToFirstRow } from "./skip-to-first-row.tsx";
export type { StatusVocabulary } from "./status-chip.tsx";
export { StatusChip } from "./status-chip.tsx";
export { StoredConfigUnreadableNotice } from "./stored-config-unreadable-notice.tsx";
export { TagEditorBody } from "./tag-editor-body.tsx";
export {
  CREATE_TAG_CONFLICT_TOAST,
  isTagNameConflict,
  useAcceptSuggestion,
  useCreateTag,
  usePruneUnusedTags,
  useRejectSuggestion,
  useRemoveTag,
  useSetTagOrder,
} from "./tag-mutations.ts";
export { TagPickerDialog } from "./tag-picker-dialog.tsx";
export { Tip } from "./tip.tsx";
export { TitleReveal } from "./title-reveal.tsx";
export { TrailingArrow } from "./trailing-arrow.tsx";
export type { ConfigLeafValue } from "./use-config-leaf.ts";
export { configLeafKey, useConfigLeaf, useConfigLeafReadings } from "./use-config-leaf.ts";
export { useEmbedderRebuild } from "./use-embedder-rebuild.ts";
export type { FileDrop } from "./use-file-drop.ts";
export { useFileDrop } from "./use-file-drop.ts";
export { useFirstBootRows } from "./use-first-boot-rows.ts";
export { useCutPart } from "./use-is-cut.ts";
export { useModelRunConfirm } from "./use-model-run-confirm.ts";
export type { RowDeleteFocus } from "./use-row-delete-focus.ts";
export { returnFocusToRow, useReturnToRowOnClose, useRowDeleteFocus } from "./use-row-delete-focus.ts";
export { useImageModel, useRerankModel, useUtilityModel } from "./use-utility-model.ts";
export { UserMacroEditorDialog } from "./user-macro-editor-dialog.tsx";
export type { UserMacrosFormValues } from "./user-macro-editor-model.ts";
export { admitUserMacroValues, canonicalUserMacroValues, macroRowIdsMatch, newMacroRowIds } from "./user-macro-editor-model.ts";
export { roleChipAddsToHandle, USER_ROLE_STATUS } from "./user-role-status.ts";
export { RerankModelDoor, UtilityModelDoor } from "./utility-model-door.tsx";
export { ViewerDialog } from "./viewer-dialog.tsx";
export type { WireView } from "./wire-view.tsx";
export { WireSlabSection, WireViewer } from "./wire-view.tsx";
export { WordEffectBadge } from "./word-effect-badge.tsx";
export { WordEffectControl } from "./word-effect-control.tsx";
export type { NewListOutcome } from "./word-list-name-dialog.tsx";
export { NewListDialog } from "./word-list-name-dialog.tsx";
export { WordsSection } from "./words-section.tsx";
