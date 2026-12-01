# DOM Contracts (P0 Inventory)

> Inventory of static HTML IDs and JS modules referencing them.  
> Purpose: make HTML decomposition/refactors safe by preserving contracts before moving markup.

- Total IDs in HTML sources (`index.html` + `src/ui/templates/*.html`): **146**
- Generated during P0 baseline. Re-run the inventory after HTML refactors.

## Rules

- Do not rename/remove an ID in the same PR as unrelated HTML extraction.
- When moving markup, preserve IDs, ARIA attributes, class hooks, and input names/types.
- If an ID must change, update all references in the same commit and add a smoke test note.
- Prefer adding a `ui/dom/refs.js` or module-local `refs` object in later P0/P1 work.

## HTML Sources

- `index.html`
- `src/ui/templates/peripheral-modals.html`

## ID Map

| ID | Referenced by | Notes |
|---|---|---|
| `menuFileBtn` | `src/ui/controls.js` |  |
| `menuFileDropdown` | `src/ui/controls.js` |  |
| `optNewWorkspace` | `src/ui/new-workspace-dialog.js` |  |
| `optOpenWorkspace` | `src/ui/controls.js` |  |
| `optSaveWorkspace` | `src/ui/controls.js` |  |
| `optSaveWorkspaceAs` | `src/ui/controls.js` |  |
| `optExportWav` | `src/ui/controls.js` |  |
| `optExportLoop` | `src/ui/controls.js` |  |
| `optLoadKit` | `src/ui/controls.js` |  |
| `optUnloadSamples` | `src/ui/controls.js` |  |
| `optResetWorkspace` | `src/ui/controls.js` |  |
| `menuHelpBtn` | `src/ui/controls.js` |  |
| `btnDonationMobile` | `src/ui/controls.js` |  |
| `workspaceStatusPill` | _(no direct JS ref found)_ |  |
| `workspaceStatusText` | `src/app.js`, `src/ui/controls.js` |  |
| `btnToggleTopbar` | `src/ui/controls.js` |  |
| `btnPatternsDrawer` | `src/ui/controls.js` |  |
| `btnNew` | `src/ui/new-workspace-dialog.js` |  |
| `btnOpen` | `src/ui/controls.js` |  |
| `workspaceFileInput` | `src/ui/controls.js` |  |
| `btnSave` | `src/ui/controls.js` |  |
| `btnPlay` | `src/ui/controls.js` |  |
| `btnClearKit` | `src/ui/controls.js` |  |
| `btnClearAll` | `src/ui/controls.js` |  |
| `btnToolbarMore` | `src/ui/controls.js` |  |
| `tempoNumber` | `src/ui/controls.js` |  |
| `tempoSlider` | `src/ui/controls.js` |  |
| `timeSigSelect` | `src/ui/controls.js` |  |
| `globalVolumeBox` | `src/ui/controls.js` |  |
| `globalVolumeNum` | `src/ui/controls.js` |  |
| `globalVolumeSlider` | `src/ui/controls.js` |  |
| `btnDonation` | `src/ui/controls.js`, `src/ui/donation-dialog.js` |  |
| `patternsSidebar` | _(no direct JS ref found)_ |  |
| `btnNewGroup` | `src/ui/patterns-panel.js` |  |
| `btnNewPattern` | `src/ui/patterns-panel.js` |  |
| `btnRestoreActivePattern` | `src/ui/patterns-panel.js` |  |
| `btnToggleHiddenGroups` | `src/ui/patterns-panel.js` |  |
| `btnToggleSidebar` | `src/ui/controls.js` |  |
| `patternSearch` | `src/ui/patterns-panel.js` |  |
| `patternsList` | `src/ui/patterns-panel.js` |  |
| `sidebarSplitter` | `src/ui/resize-handles.js` |  |
| `sidebarBackdrop` | `src/app.js` |  |
| `patternMetaDisplay` | `src/ui/grid.js` |  |
| `openTracksModalBtn` | `src/ui/grid.js` |  |
| `openKitModalBtn` | `src/ui/grid.js` |  |
| `matrixViewport` | `src/ui/resize-handles.js` |  |
| `sequencerMatrix` | `src/ui/grid.js`, `src/ui/resize-handles.js` |  |
| `loopSplitter` | `src/ui/resize-handles.js` |  |
| `loopPanel` | `src/ui/loop-panel.js` |  |
| `loopMeta` | `src/ui/loop-panel.js` |  |
| `btnLoopMode` | `src/ui/loop-panel.js` |  |
| `btnAddLoopPattern` | `src/ui/loop-panel.js` |  |
| `btnClearLoop` | `src/ui/loop-panel.js` |  |
| `btnExportLoop` | `src/ui/loop-panel.js` |  |
| `btnMaximizeLoopPanel` | `src/ui/loop-panel.js` |  |
| `btnToggleLoopPanel` | `src/ui/loop-panel.js` |  |
| `loopGrid` | `src/ui/loop-panel.js` |  |
| `confirmModal` | `src/ui/modals.js` |  |
| `confirmModalTitle` | `src/ui/modals.js` |  |
| `closeConfirmBtn` | `src/ui/modals.js` |  |
| `confirmModalMessage` | `src/ui/modals.js` |  |
| `cancelConfirmBtn` | `src/ui/modals.js` |  |
| `acceptConfirmBtn` | `src/ui/modals.js` |  |
| `loopPatternModal` | `src/ui/loop-panel.js` |  |
| `closeLoopPatternModalBtn` | `src/ui/loop-panel.js` |  |
| `loopPatternDraftSummary` | `src/ui/loop-panel.js` |  |
| `loopPatternList` | `src/ui/loop-panel.js` |  |
| `cancelLoopPatternModalBtn` | `src/ui/loop-panel.js` |  |
| `addLoopPatternsBtn` | `src/ui/loop-panel.js` |  |
| `clearLoopModal` | `src/ui/loop-panel.js` |  |
| `closeClearLoopBtn` | `src/ui/loop-panel.js` |  |
| `cancelClearLoopBtn` | `src/ui/loop-panel.js` |  |
| `clearLoopCellsBtn` | `src/ui/loop-panel.js` |  |
| `clearLoopAllBtn` | `src/ui/loop-panel.js` |  |
| `tracksModal` | `src/ui/tracks-panel.js` |  |
| `closeTracksModalBtn` | `src/ui/tracks-panel.js` |  |
| `tracksDraftSummary` | `src/ui/tracks-panel.js` |  |
| `tracksChecklist` | `src/ui/tracks-panel.js` |  |
| `cancelTracksModalBtn` | `src/ui/tracks-panel.js` |  |
| `doneTracksModalBtn` | `src/ui/tracks-panel.js` |  |
| `itemEditorModal` | `src/ui/modals.js` |  |
| `itemEditorTitle` | `src/ui/modals.js` |  |
| `closeItemEditorBtn` | `src/ui/modals.js` |  |
| `itemEditorNameInput` | `src/ui/modals.js` |  |
| `itemEditorGroupWrap` | `src/ui/modals.js` |  |
| `itemEditorGroupSelect` | `src/ui/modals.js` |  |
| `cancelItemEditorBtn` | `src/ui/modals.js` |  |
| `saveItemEditorBtn` | `src/ui/modals.js` |  |
| `kitModal` | `src/ui/kit-panel.js` |  |
| `closeKitModalBtn` | `src/ui/kit-panel.js` |  |
| `importKitBtn` | `src/ui/kit-panel.js` |  |
| `clearCustomSamplesBtn` | `src/ui/kit-panel.js` |  |
| `kitSlotList` | `src/ui/kit-panel.js` |  |
| `doneKitModalBtn` | `src/ui/kit-panel.js` |  |
| `startupModal` | `src/ui/startup-dialog.js` |  |
| `startupNewBtn` | `src/ui/startup-dialog.js` |  |
| `startupOpenBtn` | `src/ui/startup-dialog.js` |  |
| `startupLastBtn` | `src/ui/startup-dialog.js` |  |
| `startupLastLabel` | `src/ui/startup-dialog.js` |  |
| `newWorkspaceModal` | `src/ui/new-workspace-dialog.js` |  |
| `closeNewWorkspaceBtn` | `src/ui/new-workspace-dialog.js` |  |
| `newBlankWorkspaceBtn` | `src/ui/new-workspace-dialog.js` |  |
| `newDefaultKitBtn` | `src/ui/new-workspace-dialog.js` |  |
| `cancelNewWorkspaceBtn` | `src/ui/new-workspace-dialog.js` |  |
| `kitImportModal` | `src/ui/kit-import.js` |  |
| `closeKitImportBtn` | `src/ui/kit-import.js` |  |
| `chooseKitZipBtn` | `src/ui/kit-import.js` |  |
| `kitImportName` | `src/ui/kit-import.js` |  |
| `kitZipInput` | `src/ui/kit-import.js` |  |
| `kitLabelSuggestions` | `src/ui/kit-import.js` |  |
| `kitImportStatus` | `src/ui/kit-import.js` |  |
| `kitImportList` | `src/ui/kit-import.js` |  |
| `importKitCancelBtn` | `src/ui/kit-import.js` |  |
| `importKitConfirmBtn` | `src/ui/kit-import.js` |  |
| `peripheralModalsMount` | `src/ui/templates/load-templates.js` |  |
| `toastEl` | `src/ui/toast.js` |  |
| `toastText` | `src/ui/toast.js` |  |
| `toastUndoBtn` | `src/ui/toast.js` |  |
| `exportFormatModal` | `src/ui/export-format-dialog.js` | template |
| `exportFormatTitle` | `src/ui/export-format-dialog.js` | template |
| `closeExportFormatBtn` | `src/ui/export-format-dialog.js` | template |
| `exportFormatMessage` | `src/ui/export-format-dialog.js` | template |
| `exportFormatList` | `src/ui/export-format-dialog.js` | template |
| `cancelExportFormatBtn` | `src/ui/export-format-dialog.js` | template |
| `donationModal` | `src/ui/donation-dialog.js` | template |
| `donationModalTitle` | _(no direct JS ref found)_ | template |
| `closeDonationModalBtn` | `src/ui/donation-dialog.js` | template |
| `donationTabKofi` | `src/ui/donation-dialog.js` | template |
| `donationTabPix` | `src/ui/donation-dialog.js` | template |
| `donationTabBitcoin` | `src/ui/donation-dialog.js` | template |
| `donationPanelKofi` | `src/ui/donation-dialog.js` | template |
| `donationKofiFrame` | `src/ui/donation-dialog.js` | template |
| `donationPanelPix` | `src/ui/donation-dialog.js` | template |
| `donationPixQr` | `src/ui/donation-dialog.js` | template |
| `donationPixKey` | `src/ui/donation-dialog.js` | template |
| `donationPixCopy` | `src/ui/donation-dialog.js` | template |
| `donationPixFeedback` | `src/ui/donation-dialog.js` | template |
| `donationPanelBitcoin` | `src/ui/donation-dialog.js` | template |
| `donationBitcoinQr` | `src/ui/donation-dialog.js` | template |
| `donationBitcoinAddress` | `src/ui/donation-dialog.js` | template |
| `donationBitcoinCopy` | `src/ui/donation-dialog.js` | template |
| `donationBitcoinFeedback` | `src/ui/donation-dialog.js` | template |
| `doneDonationModalBtn` | `src/ui/donation-dialog.js` | template |
| `helpModal` | `src/ui/controls.js` | template |
| `closeHelpModalBtn` | `src/ui/controls.js` | template |
| `okHelpModalBtn` | `src/ui/controls.js` | template |
