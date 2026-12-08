import { METAL_KIT_IDS, STANDARD_KIT_IDS } from '../kits/instruments.js';
import {
  applyClearPattern,
  applyVisibilityReset,
  captureClearPattern,
  captureKitSnapshot,
  captureVisibilityReset,
  undoClearPattern,
  undoKitSnapshot,
  undoVisibilityReset,
} from './undoable-actions.js';

export class KitActionsController {
  constructor({ state, kitManager, toast, confirmDialog }) {
    this.state = state;
    this.kitManager = kitManager;
    this.toast = toast;
    this.confirmDialog = confirmDialog;
    this.grid = null;
    this.kitPanel = null;
    this.tracksPanel = null;
  }

  bind({ grid, kitPanel, tracksPanel, trackLayersModal = null }) {
    this.grid = grid;
    this.kitPanel = kitPanel;
    this.tracksPanel = tracksPanel;
    this.trackLayersModal = trackLayersModal;
  }

  _refreshKitUi() {
    if (this.grid) this.grid.render();
    if (this.kitPanel) this.kitPanel.refreshIfOpen();
    if (this.tracksPanel) this.tracksPanel.refreshIfOpen();
    if (this.trackLayersModal) this.trackLayersModal.refreshIfOpen();
  }

  applyGridVisibilityPreset(preset) {
    const presetIds = preset === 'standard'
      ? new Set(STANDARD_KIT_IDS)
      : (preset === 'metal' ? new Set(METAL_KIT_IDS) : null);
    const requestedIds = preset === 'all'
      ? this.state.trackIds
      : (presetIds ? this.state.tracks
        .filter(track => presetIds.has(track.patternKey))
        .map(track => track.id) : []);

    if (requestedIds.length === 0) return;
    this.state.applyVisibilityPreset(requestedIds);
    if (this.grid) this.grid.render();
    if (this.tracksPanel) this.tracksPanel.refreshIfOpen();
    this.toast.show(`Showing ${this.state.visibleTracks.length} of ${this.state.tracks.length} tracks`);
  }

  clearKit() {
    this.confirmDialog.open({
      title: 'Hide All Drum Tracks',
      message: 'Hide all drum tracks on the right grid to start with a clean screen? Imported samples and recorded notes are preserved and can be restored anytime via Tracks or Undo.',
      confirmLabel: 'Hide Tracks',
      danger: false,
      onConfirm: () => {
        const snapshot = captureVisibilityReset(this.state);
        applyVisibilityReset(this.state);
        if (this.grid) this.grid.render();
        if (this.tracksPanel) this.tracksPanel.refreshIfOpen();
        this.toast.show('All drum tracks hidden from grid', () => {
          undoVisibilityReset(this.state, snapshot);
          if (this.grid) this.grid.render();
          if (this.tracksPanel) this.tracksPanel.refreshIfOpen();
        });
      },
    });
  }

  clearAll() {
    const pattern = this.state.activePattern;
    if (!pattern) return;

    this.confirmDialog.open({
      title: 'Clear All Steps',
      message: `Erase all active steps in "${pattern.name}"?`,
      confirmLabel: 'Clear All',
      danger: true,
      onConfirm: () => {
        const snapshot = captureClearPattern(pattern);
        applyClearPattern(this.state, snapshot);
        if (this.grid) this.grid.render();
        this.toast.show(`Cleared all steps in "${pattern.name}"`, () => {
          undoClearPattern(this.state, snapshot);
          if (this.grid) this.grid.render();
        });
      },
    });
  }

  removeSample(track) {
    if (!track || !this.kitManager.getSample(track.id)) return null;

    const snapshot = captureKitSnapshot(this.state, this.kitManager);
    const hadSynth = Boolean(track.legacyInstrumentId);
    const oldTrackId = track.id;
    const modalWasOnTrack = Boolean(
      this.trackLayersModal && this.trackLayersModal.isOpen() && this.trackLayersModal.trackId === oldTrackId
    );
    this.kitManager.removeSample(track.id);

    if (!this.state.removeTrackSample(track.id)) {
      this.kitManager.replaceSamples(snapshot.runtimeSamples);
      return null;
    }

    // When a sample base is removed and a synth counterpart exists, the track
    // identity changes (sample id -> legacyInstrumentId). Reopen the layers
    // modal on the new id so it doesn't lose context.
    const nextTrackId = hadSynth ? track.legacyInstrumentId : track.id;
    this._refreshKitUi();
    if (modalWasOnTrack && this.trackLayersModal) {
      this.trackLayersModal.open(nextTrackId);
    }
    const message = hadSynth
      ? `${track.name} restored to the built-in synth`
      : `${track.name} removed (no built-in synth counterpart)`;
    this.toast.show(`${message} — Undo available`, () => {
      this.restoreCustomSamples(snapshot.kitsState, snapshot.runtimeSamples, `${track.name} sample restored`);
    });
    return nextTrackId;
  }

  restoreCustomSamples(snapshot, runtimeSamples, message) {
    undoKitSnapshot(this.state, this.kitManager, {
      kitsState: snapshot,
      runtimeSamples: Array.isArray(runtimeSamples) ? runtimeSamples : [],
    });
    this._refreshKitUi();
    this.toast.show(message);
  }

  unloadSamples() {
    const count = this.state.workspace.kits.samples.length;
    if (count === 0) {
      this.toast.show('No custom samples are loaded');
      return;
    }

    this.confirmDialog.open({
      title: 'Unload All Custom Samples',
      message: `Remove all ${count} imported/assigned sample${count === 1 ? '' : 's'} and restore the 23-track built-in synth kit? Recorded steps are kept, and Undo is available after unloading.`,
      confirmLabel: 'Unload Samples',
      cancelLabel: 'Keep Samples',
      danger: true,
      onConfirm: () => {
        const snapshot = captureKitSnapshot(this.state, this.kitManager);
        this.kitManager.clear();
        this.state.clearKitSamples();
        this._refreshKitUi();
        this.toast.show(`${count} custom sample${count === 1 ? '' : 's'} unloaded — Undo available`, () => {
          this.restoreCustomSamples(snapshot.kitsState, snapshot.runtimeSamples, 'Custom samples restored');
        });
      },
    });
  }
}
