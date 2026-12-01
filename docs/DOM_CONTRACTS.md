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
- `src/ui/templates/core-modals.html`
- `src/ui/templates/peripheral-modals.html`
- `src/ui/templates/workflow-modals.html`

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
| `uiTemplatesMount` | `src/ui/templates/load-templates.js` |  |
| `toastEl` | `src/ui/toast.js` |  |
| `toastText` | `src/ui/toast.js` |  |
| `toastUndoBtn` | `src/ui/toast.js` |  |
| `confirmModal` | `src/ui/modals.js` | template: core-modals.html |
| `confirmModalTitle` | `src/ui/modals.js` | template: core-modals.html |
| `closeConfirmBtn` | `src/ui/modals.js` | template: core-modals.html |
| `confirmModalMessage` | `src/ui/modals.js` | template: core-modals.html |
| `cancelConfirmBtn` | `src/ui/modals.js` | template: core-modals.html |
| `acceptConfirmBtn` | `src/ui/modals.js` | template: core-modals.html |
| `itemEditorModal` | `src/ui/modals.js` | template: core-modals.html |
| `itemEditorTitle` | `src/ui/modals.js` | template: core-modals.html |
| `closeItemEditorBtn` | `src/ui/modals.js` | template: core-modals.html |
| `itemEditorNameInput` | `src/ui/modals.js` | template: core-modals.html |
| `itemEditorGroupWrap` | `src/ui/modals.js` | template: core-modals.html |
| `itemEditorGroupSelect` | `src/ui/modals.js` | template: core-modals.html |
| `cancelItemEditorBtn` | `src/ui/modals.js` | template: core-modals.html |
| `saveItemEditorBtn` | `src/ui/modals.js` | template: core-modals.html |
| `startupModal` | `src/ui/startup-dialog.js` | template: core-modals.html |
| `startupNewBtn` | `src/ui/startup-dialog.js` | template: core-modals.html |
| `startupOpenBtn` | `src/ui/startup-dialog.js` | template: core-modals.html |
| `startupLastBtn` | `src/ui/startup-dialog.js` | template: core-modals.html |
| `startupLastLabel` | `src/ui/startup-dialog.js` | template: core-modals.html |
| `newWorkspaceModal` | `src/ui/new-workspace-dialog.js` | template: core-modals.html |
| `closeNewWorkspaceBtn` | `src/ui/new-workspace-dialog.js` | template: core-modals.html |
| `newBlankWorkspaceBtn` | `src/ui/new-workspace-dialog.js` | template: core-modals.html |
| `newDefaultKitBtn` | `src/ui/new-workspace-dialog.js` | template: core-modals.html |
| `cancelNewWorkspaceBtn` | `src/ui/new-workspace-dialog.js` | template: core-modals.html |
| `exportFormatModal` | `src/ui/export-format-dialog.js` | template: peripheral-modals.html |
| `exportFormatTitle` | `src/ui/export-format-dialog.js` | template: peripheral-modals.html |
| `closeExportFormatBtn` | `src/ui/export-format-dialog.js` | template: peripheral-modals.html |
| `exportFormatMessage` | `src/ui/export-format-dialog.js` | template: peripheral-modals.html |
| `exportFormatList` | `src/ui/export-format-dialog.js` | template: peripheral-modals.html |
| `cancelExportFormatBtn` | `src/ui/export-format-dialog.js` | template: peripheral-modals.html |
| `donationModal` | `src/ui/donation-dialog.js` | template: peripheral-modals.html |
| `donationModalTitle` | _(no direct JS ref found)_ | template: peripheral-modals.html |
| `closeDonationModalBtn` | `src/ui/donation-dialog.js` | template: peripheral-modals.html |
| `donationTabKofi` | `src/ui/donation-dialog.js` | template: peripheral-modals.html |
| `donationTabPix` | `src/ui/donation-dialog.js` | template: peripheral-modals.html |
| `donationTabBitcoin` | `src/ui/donation-dialog.js` | template: peripheral-modals.html |
| `donationPanelKofi` | `src/ui/donation-dialog.js` | template: peripheral-modals.html |
| `donationKofiFrame` | `src/ui/donation-dialog.js` | template: peripheral-modals.html |
| `donationPanelPix` | `src/ui/donation-dialog.js` | template: peripheral-modals.html |
| `donationPixQr` | `src/ui/donation-dialog.js` | template: peripheral-modals.html |
| `donationPixKey` | `src/ui/donation-dialog.js` | template: peripheral-modals.html |
| `donationPixCopy` | `src/ui/donation-dialog.js` | template: peripheral-modals.html |
| `donationPixFeedback` | `src/ui/donation-dialog.js` | template: peripheral-modals.html |
| `donationPanelBitcoin` | `src/ui/donation-dialog.js` | template: peripheral-modals.html |
| `donationBitcoinQr` | `src/ui/donation-dialog.js` | template: peripheral-modals.html |
| `donationBitcoinAddress` | `src/ui/donation-dialog.js` | template: peripheral-modals.html |
| `donationBitcoinCopy` | `src/ui/donation-dialog.js` | template: peripheral-modals.html |
| `donationBitcoinFeedback` | `src/ui/donation-dialog.js` | template: peripheral-modals.html |
| `doneDonationModalBtn` | `src/ui/donation-dialog.js` | template: peripheral-modals.html |
| `helpModal` | `src/ui/controls.js` | template: peripheral-modals.html |
| `closeHelpModalBtn` | `src/ui/controls.js` | template: peripheral-modals.html |
| `okHelpModalBtn` | `src/ui/controls.js` | template: peripheral-modals.html |
| `loopPatternModal` | `src/ui/loop-panel.js` | template: workflow-modals.html |
| `closeLoopPatternModalBtn` | `src/ui/loop-panel.js` | template: workflow-modals.html |
| `loopPatternDraftSummary` | `src/ui/loop-panel.js` | template: workflow-modals.html |
| `loopPatternList` | `src/ui/loop-panel.js` | template: workflow-modals.html |
| `cancelLoopPatternModalBtn` | `src/ui/loop-panel.js` | template: workflow-modals.html |
| `addLoopPatternsBtn` | `src/ui/loop-panel.js` | template: workflow-modals.html |
| `clearLoopModal` | `src/ui/loop-panel.js` | template: workflow-modals.html |
| `closeClearLoopBtn` | `src/ui/loop-panel.js` | template: workflow-modals.html |
| `cancelClearLoopBtn` | `src/ui/loop-panel.js` | template: workflow-modals.html |
| `clearLoopCellsBtn` | `src/ui/loop-panel.js` | template: workflow-modals.html |
| `clearLoopAllBtn` | `src/ui/loop-panel.js` | template: workflow-modals.html |
| `tracksModal` | `src/ui/tracks-panel.js` | template: workflow-modals.html |
| `closeTracksModalBtn` | `src/ui/tracks-panel.js` | template: workflow-modals.html |
| `tracksDraftSummary` | `src/ui/tracks-panel.js` | template: workflow-modals.html |
| `tracksChecklist` | `src/ui/tracks-panel.js` | template: workflow-modals.html |
| `cancelTracksModalBtn` | `src/ui/tracks-panel.js` | template: workflow-modals.html |
| `doneTracksModalBtn` | `src/ui/tracks-panel.js` | template: workflow-modals.html |
| `kitModal` | `src/ui/kit-panel.js` | template: workflow-modals.html |
| `closeKitModalBtn` | `src/ui/kit-panel.js` | template: workflow-modals.html |
| `importKitBtn` | `src/ui/kit-panel.js` | template: workflow-modals.html |
| `clearCustomSamplesBtn` | `src/ui/kit-panel.js` | template: workflow-modals.html |
| `kitSlotList` | `src/ui/kit-panel.js` | template: workflow-modals.html |
| `doneKitModalBtn` | `src/ui/kit-panel.js` | template: workflow-modals.html |
| `kitImportModal` | `src/ui/kit-import.js` | template: workflow-modals.html |
| `closeKitImportBtn` | `src/ui/kit-import.js` | template: workflow-modals.html |
| `chooseKitZipBtn` | `src/ui/kit-import.js` | template: workflow-modals.html |
| `kitImportName` | `src/ui/kit-import.js` | template: workflow-modals.html |
| `kitZipInput` | `src/ui/kit-import.js` | template: workflow-modals.html |
| `kitLabelSuggestions` | `src/ui/kit-import.js` | template: workflow-modals.html |
| `kitImportStatus` | `src/ui/kit-import.js` | template: workflow-modals.html |
| `kitImportList` | `src/ui/kit-import.js` | template: workflow-modals.html |
| `importKitCancelBtn` | `src/ui/kit-import.js` | template: workflow-modals.html |
| `importKitConfirmBtn` | `src/ui/kit-import.js` | template: workflow-modals.html |
