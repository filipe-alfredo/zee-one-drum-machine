import { byId, qs } from '../utils/dom.js';
import { getGroovePresetId, getStepCountForSig, GROOVE_PRESETS } from '../sequencer/pattern.js';
import { ALL_INSTRUMENT_IDS, INSTRUMENT_BY_ID } from '../kits/instruments.js';
import { AudioEngine } from '../audio/audio-engine.js';
import { ExportController } from './export-controller.js';
import { ViewController } from './view-controller.js';
import { PlaybackController } from './playback-controller.js';
import { loadCountInEnabled, saveCountInEnabled } from './count-in-settings.js';
import { AiPatternService } from './ai-pattern-service.js';
import { createAiAssistantController } from './ai-assistant-controller.js';
import { AiAssistantPanel } from '../ui/ai-assistant-panel.js';
import { PerformanceController } from './performance-controller.js';
import { KitActionsController } from './kit-actions-controller.js';
import { KitManager } from '../kits/kit-manager.js';
import { dataUrlToBytes } from '../kits/sample-data.js';
import { Sequencer } from '../sequencer/sequencer.js';
import { AppState } from '../state/app-state.js';
import { WorkspaceFileController } from '../state/workspace-file.js';
import { Controls } from '../ui/controls.js';
import { DonationDialog } from '../ui/donation-dialog.js';
import { ExportFormatDialog } from '../ui/export-format-dialog.js';
import { SequencerGrid } from '../ui/grid.js';
import { KitImportDialog } from '../ui/kit-import.js';
import { KitPanel } from '../ui/kit-panel.js';
import { LoopPanel } from '../ui/loop-panel.js';
import { NewWorkspaceDialog } from '../ui/new-workspace-dialog.js';
import { ConfirmDialog, ItemEditorDialog, GeneratePatternDialog } from '../ui/modals.js';
import { generatePatternGrid, getGeneratorStyleLabel, getKnownInstrumentTrackKeys, selectPrimaryTracks } from '../sequencer/pattern-generator.js';
import { applyGeneratedPatternCreate, undoGeneratedPatternCreate } from './undoable-actions.js';
import { PatternsPanel } from '../ui/patterns-panel.js';
import { installResizeHandles, installTrackNameResize, installLoopLabelResize } from '../ui/resize-handles.js';
import { StartupDialog } from '../ui/startup-dialog.js';
import { Toast } from '../ui/toast.js';
import { TracksPanel } from '../ui/tracks-panel.js';
import { TrackLayersModal } from '../ui/track-layers-modal.js';


export class DrumMachineApp {
  constructor() {
    this.view = new ViewController();

    this.audioEngine = new AudioEngine();
    this.toast = new Toast();
    this.state = new AppState({
      onPersist: () => this.workspaceFiles && this.workspaceFiles.notifyChanged(),
    });
    this.audioEngine.setMasterVolume(this.state.workspace.globalVolume);
    this.workspaceFiles = new WorkspaceFileController({
      state: this.state,
      toast: this.toast,
      onStatus: text => this.controls && this.controls.setStatus(text),
      onWorkspaceLoaded: () => this.afterWorkspaceLoaded(),
    });
    this.kitManager = new KitManager(this.audioEngine);
    this.confirmDialog = new ConfirmDialog();
    this.kitActions = new KitActionsController({
      state: this.state,
      kitManager: this.kitManager,
      toast: this.toast,
      confirmDialog: this.confirmDialog,
    });
    this.donationDialog = new DonationDialog();
    this.exportFormatDialog = new ExportFormatDialog();
    this.exportController = new ExportController({
      state: this.state,
      kitManager: this.kitManager,
      toast: this.toast,
      exportFormatDialog: this.exportFormatDialog,
    });
    this.itemEditor = new ItemEditorDialog({
      getGroups: () => this.state.workspace.groups,
      toast: this.toast,
    });
    this.generatePatternDialog = new GeneratePatternDialog({
      toast: this.toast,
    });

    this.sequencer = new Sequencer({
      audioEngine: this.audioEngine,
      state: this.state,
      kitManager: this.kitManager,
      onStep: (stepIndex, resetOnly, event) => {
        if (event && event.source === 'loop') {
          if (this.loopPanel) this.loopPanel.updatePlayhead(event.time, false, event);
          return;
        }
        this.grid.updatePlayhead(stepIndex, resetOnly);
        if (this.loopPanel) this.loopPanel.updatePlayhead(stepIndex, resetOnly);
      },
    });

    // Count-in toggle is app-global localStorage state (default OFF),
    // deliberately outside the workspace model (docs/COUNT-IN.md §2.3).
    this.countInEnabled = loadCountInEnabled();

    this.playback = new PlaybackController({
      sequencer: this.sequencer,
      state: this.state,
      toast: this.toast,
      isCountInEnabled: () => this.countInEnabled,
    });

    this.performance = new PerformanceController({
      state: this.state,
      sequencer: this.sequencer,
      toast: this.toast,
    });
    this.sequencer.onCueChange = () => this.refreshPerformanceUI();
    this.sequencer.onPatternCueApplied = (patternId) => this.afterPatternCueApplied(patternId);
    this.sequencer.onLoopRestartCueApplied = () => {
      this.toast.show('Loop restarted from the beginning');
      this.refreshPerformanceUI();
    };

    this.grid = new SequencerGrid({
      state: this.state,
      kitManager: this.kitManager,
      audioEngine: this.audioEngine,
      toast: this.toast,
      onOpenTracks: () => this.tracksPanel.open(),
      onOpenKit: () => this.kitPanel.open(),
      onApplyVisibilityPreset: preset => this.applyGridVisibilityPreset(preset),
      onRequestSample: track => this.kitPanel.assignFile(track),
      onAddLayer: track => this.requestTrackLayer(track),
      onOpenLayers: track => this.trackLayersModal.open(track),
    });

    this.aiPatternService = new AiPatternService({
      state: this.state,
      playback: this.playback,
      grid: this.grid,
      toast: this.toast,
      onStateChanged: () => this.refreshWorkspaceUI(),
    });

    this.aiAssistantController = createAiAssistantController();
    this.aiAssistantPanel = new AiAssistantPanel({
      controller: this.aiAssistantController,
      getContext: () => this.getAiAssistantContext(),
      createCandidate: (validated, options) => this.createAiPatternCandidate(validated, options),
      startPreview: (candidate) => this.previewAiPatternCandidate(candidate),
      stopPreview: () => this.stopAiPatternPreview(),
      discardCandidate: () => this.discardAiPatternCandidate(),
      applyCandidate: (candidate) => this.applyAiPatternCandidate(candidate),
      undoLastApply: () => this.undoAiPatternApply(),
      canUndo: () => this.aiPatternService.canUndo(),
      isPreviewActive: () => this.aiPatternService.isPreviewActive(),
      getPatternGroups: () => this.getAiPatternGroups(),
    });

    this.patternsPanel = new PatternsPanel({
      state: this.state,
      toast: this.toast,
      confirmDialog: this.confirmDialog,
      itemEditor: this.itemEditor,
      onPatternSelected: (pattern, hiddenTracks) => this.handlePatternSelectionRequest(pattern.id, hiddenTracks),
      onGeneratePattern: () => this.openGeneratePatternDialog(),
      onChange: () => this.refreshWorkspaceUI(),
      performance: this.performance,
    });

    this.loopPanel = new LoopPanel({
      state: this.state,
      toast: this.toast,
      onLoopModeChanged: () => this.afterLoopModeChanged(),
      onExportWav: () => this.promptExport('loop'),
      onRowEdited: (rowId) => this.performance.setLastEditedLoopRowId(rowId),
      onCueLoopRestart: () => this.handleLoopRestartCue(),
      onToggleCollapse: () => this.toggleLoopPanel(),
      onToggleMaximize: () => this.toggleLoopMaximize(),
      onPreviewPattern: (pattern, shouldPlay) => this.setPatternPreview(pattern, shouldPlay),
      onTimelineRendered: () => this.loopLabelResize?.refit(),
    });

    this.tracksPanel = new TracksPanel({
      state: this.state,
      toast: this.toast,
      onVisibilityChanged: () => this.grid.render(),
      onPreview: track => this.grid.auditionInstrument(track),
    });

    this.kitImport = new KitImportDialog({
      audioEngine: this.audioEngine,
      toast: this.toast,
      state: this.state,
      kitManager: this.kitManager,
      onKitImported: () => this.afterKitImported(),
    });

    this.kitPanel = new KitPanel({
      kitManager: this.kitManager,
      state: this.state,
      toast: this.toast,
      onSamplesChanged: () => this.refreshAfterKitChange(),
      onPreview: track => this.grid.auditionInstrument(track),
      onImportKit: () => this.kitImport.open(),
      onRemoveSample: track => this.removeSample(track),
      onUnloadSamples: () => this.unloadSamples(),
      onAddLayer: track => this.requestTrackLayer(track),
      onOpenLayers: track => this.trackLayersModal.open(track),
    });
    this.trackLayersModal = new TrackLayersModal({
      state: this.state,
      kitManager: this.kitManager,
      toast: this.toast,
      onChanged: action => this.handleTrackLayerAction(action),
      onRequestAddLayer: track => this.requestTrackLayer(track),
      onRequestReplaceBase: track => this.kitPanel.assignFile(track),
    });
    this.kitActions.bind({ grid: this.grid, kitPanel: this.kitPanel, tracksPanel: this.tracksPanel, trackLayersModal: this.trackLayersModal });

    this.controls = new Controls({
      onPlayToggle: () => this.togglePlayback(),
      onStop: () => this.stopPlayback(),
      onTogglePerformance: (enabled) => this.handlePerformanceToggle(enabled),
      onTapTempo: () => this.handleTapTempo(),
      onCancelCue: () => this.handleCancelCue(),
      onCountInToggle: enabled => this.setCountInEnabled(enabled),
      onTempoChange: value => this.changeTempo(value),
      onTimeSignatureChange: value => this.changeTimeSignature(value),
      onSwingChange: value => this.changeSwing(value),
      onHumanizeChange: value => this.changeHumanize(value),
      onGroovePresetChange: value => this.applyGroovePreset(value),
      onGlobalVolumeChange: value => this.changeGlobalVolume(value),
      onClearKit: () => this.clearKit(),
      onClearAll: () => this.clearAll(),
      onOpenWorkspaceFile: file => this.openWorkspaceFile(file),
      onOpenWorkspacePicker: () => this.workspaceFiles.open(),
      onSaveWorkspace: () => this.saveWorkspace(),
      onSaveWorkspaceAs: () => this.workspaceFiles.save({ saveAs: true }),
      onExportWav: () => this.promptExport('pattern'),
      onExportLoop: () => this.promptExport('loop'),
      onToggleSidebar: () => this.toggleSidebar(),
      onToggleTopbar: () => this.toggleTopbar(),
      onOpenDonation: () => this.donationDialog.open(),
      onOpenKit: () => this.kitPanel.open(),
      onUnloadSamples: () => this.unloadSamples(),
      onResetWorkspace: () => this.resetWorkspace(),
    });
    this.view.bind({ controls: this.controls, loopPanel: this.loopPanel });
    this.playback.bind({ controls: this.controls, grid: this.grid });
    this.controls.setCountInEnabled(this.countInEnabled);
    this.performance.bind({
      onStateChanged: () => this.refreshPerformanceUI(),
      onPatternSelected: (patternId) => this.selectPatternImmediate(patternId),
    });

    this.startup = new StartupDialog({
      onNewProject: () => this.startNewProject(),
      onOpenFile: () => this.controls.openWorkspace(),
      onOpenLast: () => this.workspaceFiles.openLast(),
      getLastInfo: () => this.workspaceFiles.getLastInfo(),
    });

    this.newWorkspaceDialog = new NewWorkspaceDialog({
      onBlank: () => this.startBlankWorkspace(),
      onDefaultKit: () => this.startDefaultWorkspace(),
    });
  }

  init() {
    this.audioEngine.installFirstGestureUnlock();
    installResizeHandles();
    installTrackNameResize();
    this.loopLabelResize = installLoopLabelResize();
    window.addEventListener('resize', () => this.onViewportResize());
    byId('sidebarBackdrop')?.addEventListener('click', () => {
      if (this.view.sidebarCompact) this.setSidebarCollapsed(true);
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && this.view.sidebarCompact && !this.view.sidebarCollapsed) {
        const modalOpen = qs('.modal-backdrop.open');
        if (modalOpen) return;
        this.setSidebarCollapsed(true);
      }
    });
    this.setSidebarCollapsed(this.view.sidebarCollapsed);
    this.refreshAllUI();
    this.startup.open();
  }

  async afterWorkspaceLoaded() {
    this.stopPlayback();
    await this.restoreKitSamples();
    this.refreshAllUI();
  }

  startNewProject() {
    this.createWorkspace('default');
  }

  startBlankWorkspace() {
    this.createWorkspace('blank');
  }

  startDefaultWorkspace() {
    this.createWorkspace('default');
  }

  createWorkspace(mode) {
    this.stopPlayback();
    this.workspaceFiles.clearHandle();
    this.state.resetWorkspace();
    this.kitManager.clear();

    if (mode === 'blank') {
      const hidden = {};
      for (const trackId of this.state.trackIds) hidden[trackId] = false;
      this.state.replaceVisibility(hidden);
    }

    this.refreshAllUI();
    this.toast.show(mode === 'blank'
      ? 'Started a blank workspace (no visible tracks)'
      : 'Started a new workspace with the default synth kit');
  }

  afterKitImported() {
    this.stopPlayback();
    this.tracksPanel.refreshIfOpen();
    this.kitPanel.refreshIfOpen();
    this.trackLayersModal.refreshIfOpen();
    this.grid.render();
  }

  /**
   * Rebuild decoded AudioBuffers from the raw bytes stored in the workspace.
   * Samples that cannot be decoded are skipped with a single summary toast.
   */
  async restoreKitSamples() {
    this.kitManager.clear();
    const { samples } = this.state.workspace.kits;
    if (!samples || samples.length === 0) return;

    let failed = 0;
    try {
      await this.audioEngine.ensureStarted();
    } catch (_) {
      // Decoding can still work on a suspended context; continue regardless.
    }

    const decoded = [];
    for (const sample of samples) {
      try {
        const bytes = dataUrlToBytes(sample.data);
        const buffer = await this.audioEngine.context.decodeAudioData(bytes.buffer.slice(0));
        decoded.push({ ...sample, buffer });
      } catch (_) {
        failed += 1;
      }
    }
    // One sample per track: a sample's id is also its track id.
    this.kitManager.replaceSamples(decoded);

    if (failed > 0) this.toast.show(`${failed} saved sample(s) could not be decoded`);
  }

  afterPatternSelected(pattern, hiddenTracks = []) {
    this.refreshWorkspaceUI();
    // On mobile the patterns sidebar is a drawer; close it after selection so
    // the user lands on the grid without an extra tap.
    if (this.view.sidebarCompact && !this.view.sidebarCollapsed) {
      this.setSidebarCollapsed(true);
    }
    if (!pattern || !Array.isArray(hiddenTracks) || hiddenTracks.length === 0) return;

    const names = hiddenTracks.map(track => track.name).join(', ');
    const count = hiddenTracks.length;
    this.confirmDialog.open({
      title: 'Hidden Tracks in Pattern',
      message: `"${pattern.name}" has notes on ${count} hidden track${count === 1 ? '' : 's'}: ${names}. Hidden tracks are silent during playback and WAV export. Restore them to hear the full pattern, or keep the current visibility.`,
      confirmLabel: 'Restore Tracks',
      cancelLabel: 'Keep As Is',
      danger: false,
      onConfirm: () => {
        this.state.setTracksVisible(hiddenTracks.map(track => track.id), true);
        this.grid.render();
        this.tracksPanel.refreshIfOpen();
        this.toast.show(`Restored ${count} hidden track${count === 1 ? '' : 's'}`);
      },
      onCancel: () => {
        this.toast.show(`Kept ${count} track${count === 1 ? '' : 's'} hidden; only visible tracks will sound`);
      },
    });
  }

  openGeneratePatternDialog() {
    const activePattern = this.state.activePattern;
    const trackPatternKeys = this.state.trackPatternKeys;
    const knownKeys = getKnownInstrumentTrackKeys(trackPatternKeys);
    const unknownSampleCount = Math.max(0, trackPatternKeys.length - knownKeys.length);
    const context = {
      bpm: activePattern ? activePattern.bpm : 120,
      timeSignature: activePattern ? activePattern.timeSignature : '4/4',
      swing: activePattern ? activePattern.swing : 0,
      humanize: activePattern ? activePattern.humanize : 0,
      knownInstrumentCount: knownKeys.length,
      unknownSampleCount,
    };

    this.generatePatternDialog.open({
      defaults: {
        style: 'rock_pop',
        density: 'medium',
        seed: '',
      },
      context,
      onGenerate: ({ style, density, seed }) => {
        this.createGeneratedPattern({ style, density, seed, context });
      },
    });
  }

  createGeneratedPattern({ style, density, seed, context }) {
    const activePattern = this.state.activePattern;
    const groupId = activePattern
      ? activePattern.groupId
      : (this.state.workspace.groups[0] ? this.state.workspace.groups[0].id : null);
    const bpm = activePattern ? activePattern.bpm : context.bpm;
    const timeSignature = activePattern ? activePattern.timeSignature : context.timeSignature;
    const swing = activePattern ? activePattern.swing : context.swing;
    const humanize = activePattern ? activePattern.humanize : context.humanize;
    const trackPatternKeys = this.state.trackPatternKeys;

    const generated = generatePatternGrid({
      style,
      density,
      seed,
      timeSignature,
      trackPatternKeys,
    });

    const name = this.state.makeUniquePatternName(
      `Gen ${getGeneratorStyleLabel(generated.style)} ${generated.seed}`,
    );

    const snapshot = applyGeneratedPatternCreate(this.state, {
      name,
      groupId,
      bpm,
      timeSignature,
      grid: generated.grid,
      swing,
      humanize,
    });

    this.refreshWorkspaceUI();
    this.toast.show(`Created "${name}"`, () => {
      undoGeneratedPatternCreate(this.state, snapshot);
      this.refreshWorkspaceUI();
    });
  }

  refreshWorkspaceUI() {
    const pattern = this.state.activePattern;
    this.controls.setTempo(pattern ? pattern.bpm : 100);
    this.controls.setTimeSignature(pattern ? pattern.timeSignature : '4/4');
    this.controls.setSwing(pattern ? pattern.swing : 0);
    this.controls.setHumanize(pattern ? pattern.humanize : 0);
    this.controls.setGroovePreset(pattern ? getGroovePresetId(pattern.swing, pattern.humanize) : 'straight');
    this.controls.setGlobalVolume(this.state.workspace.globalVolume);
    this.controls.setPlaying(this.sequencer.isPlaying);
    this.refreshPerformanceUI();
    this.patternsPanel.render();
    if (this.aiAssistantPanel) this.aiAssistantPanel.refreshPatternGroups();
    this.grid.render();
    this.loopPanel.render();
  }

  refreshPerformanceUI() {
    if (this.controls && typeof this.controls.setPerformanceState === 'function') {
      this.controls.setPerformanceState({
        enabled: this.state.isPerformanceEnabled(),
        cue: this.sequencer.getArmedCue(),
      });
    }
    if (this.patternsPanel && typeof this.patternsPanel.renderPerformance === 'function') {
      this.patternsPanel.renderPerformance();
    }
    if (this.loopPanel && typeof this.loopPanel.setPerformanceState === 'function') {
      this.loopPanel.setPerformanceState({
        enabled: this.state.isPerformanceEnabled(),
        cue: this.sequencer.getArmedCue(),
      });
    }
  }

  handlePerformanceToggle(enabled) {
    const next = this.performance.setEnabled(enabled);
    this.toast.show(next ? 'Performance mode on' : 'Performance mode off');
    this.refreshWorkspaceUI();
  }

  handleTapTempo() {
    const bpm = this.performance.tap(Date.now());
    if (bpm === null) {
      if (this.state.isPerformanceEnabled()) this.toast.show('Tap again to set tempo');
      return;
    }
    // applyTapTempoBpm already persisted + notified; refresh UI.
    this.refreshWorkspaceUI();
    this.toast.show(`Tempo: ${bpm} BPM`);
  }

  setCountInEnabled(enabled) {
    this.countInEnabled = saveCountInEnabled(Boolean(enabled));
    if (this.controls) this.controls.setCountInEnabled(this.countInEnabled);
    this.toast.show(this.countInEnabled
      ? 'Count-in on: one bar of clicks before playback'
      : 'Count-in off');
    return this.countInEnabled;
  }

  handleCancelCue() {
    const canceled = this.performance.cancelCue();
    if (canceled) this.toast.show('Cue canceled');
    this.refreshPerformanceUI();
  }

  handleLoopRestartCue() {
    const result = this.performance.armLoopRestart();
    if (result.armed) this.toast.show('Loop restart cued for next cycle');
    else if (result.canceled) this.toast.show('Loop restart cue canceled');
    this.refreshPerformanceUI();
  }

  handlePatternSelectionRequest(patternId) {
    const pattern = this.state.getPattern(patternId);
    if (!pattern) return;
    const hiddenTracks = this.state.getHiddenTracksForPattern(pattern);
    const result = this.performance.requestPatternSelection(patternId);
    if (result.armed) {
      this.toast.show(`Cue: "${pattern.name}" at next bar`);
      this.refreshPerformanceUI();
      return;
    }
    if (result.canceled) {
      this.toast.show('Pattern cue canceled');
      this.refreshPerformanceUI();
      return;
    }
    // immediate apply handled via callback -> selectPatternImmediate; but callback may also be used.
    if (result.applied) {
      // onPatternSelected callback already invoked by controller; nothing else.
      // But ensure hiddenTracks prompt logic runs (selectPatternImmediate handles it).
    }
  }

  selectPatternImmediate(patternId) {
    const hiddenTracks = this.state.getHiddenTracksForPattern(this.state.getPattern(patternId));
    const selected = this.state.selectPattern(patternId);
    if (!selected) return;
    this.afterPatternSelected(selected, hiddenTracks);
  }

  afterPatternCueApplied(patternId) {
    // Cue applied at cycle boundary by sequencer; state already selected.
    const pattern = this.state.getPattern(patternId) || this.state.activePattern;
    if (!pattern) return;
    this.refreshWorkspaceUI();
    this.toast.show(`Now playing: "${pattern.name}"`);
  }

  refreshAllUI() {
    this.refreshWorkspaceUI();
    this.tracksPanel.refreshIfOpen();
    this.kitPanel.refreshIfOpen();
  }

  async togglePlayback() {
    // Pressing the main transport ends any candidate preview (audio +
    // overlay) without resuming anything on the candidate's behalf.
    if (this.aiPatternService && this.aiPatternService.isPreviewActive()) {
      this.aiPatternService.stopPreview();
    }
    return this.playback.togglePlayback();
  }
  stopPlayback() {
    if (this.aiPatternService) this.aiPatternService.stopPreview();
    else this.playback.stopPlayback();
  }
  clearPatternPreview() { this.playback.clearPatternPreview(); }
  async setPatternPreview(pattern, shouldPlay = true) {
    if (this.aiPatternService) this.aiPatternService.stopPreview();
    return this.playback.setPatternPreview(pattern, shouldPlay);
  }

  // AI candidate (Slice 1): no floating UI yet — reusable by the future panel.
  createAiPatternCandidate(validated, options = {}) {
    return this.aiPatternService.createCandidate(validated, options);
  }
  async previewAiPatternCandidate(candidate) { return this.aiPatternService.startPreview(candidate); }
  stopAiPatternPreview() { this.aiPatternService.stopPreview(); }
  applyAiPatternCandidate(candidate) { return this.aiPatternService.applyCandidate(candidate); }
  discardAiPatternCandidate() { this.aiPatternService.discardCandidate(); }
  undoAiPatternApply() { return this.aiPatternService.undoLastApply(); }
  getAiPatternCandidate() { return this.aiPatternService.getCandidate(); }

  /** Groups for the AI panel's "Novo" target select (default: active pattern's group). */
  getAiPatternGroups() {
    const groups = Array.isArray(this.state.workspace.groups) ? this.state.workspace.groups : [];
    const active = this.state.activePattern;
    return {
      groups: groups.filter(group => group && group.id).map(group => ({ id: group.id, name: group.name || group.id })),
      activeGroupId: active && active.groupId ? active.groupId : (groups[0] ? groups[0].id : null),
    };
  }

  /**
   * Abstract context for the AI assistant. Only known instrument ids are
   * exposed (never sample names/paths); Variation summaries carry sparse
   * hit indices for those ids only. The exposed set is one primary
   * audible/visible instrument per role (see selectPrimaryTracks), so the
   * model never sees sibling variants of the same role to mix together.
   */
  getAiAssistantContext() {
    const pattern = this.state.activePattern;
    if (!pattern) return null;
    const knownIds = new Set(ALL_INSTRUMENT_IDS);
    const candidateTracks = this.state.trackPatternKeys.filter(id => knownIds.has(id));
    const steps = getStepCountForSig(pattern.timeSignature);
    // Abstract, safe per-track context: catalog label + kind + mixer state.
    // Never the imported sample's name/path.
    const workspace = this.state.workspace || {};
    const candidateInfo = {};
    const fullAllowed = candidateTracks.length ? candidateTracks : [...ALL_INSTRUMENT_IDS];
    for (const id of fullAllowed) {
      const track = this.state.tracks.find(item => item.patternKey === id)
        || this.state.getTrack?.(id)
        || null;
      const mixerId = track ? track.id : id;
      const volume = track && typeof this.state.getTrackVolume === 'function'
        ? this.state.getTrackVolume(mixerId)
        : 1;
      candidateInfo[id] = {
        label: INSTRUMENT_BY_ID.get(id)?.name || id,
        kind: track && track.kind === 'sample' ? 'sample' : 'synth',
        volume: Math.round(Math.min(1, Math.max(0, Number(volume) || 0)) * 100) / 100,
        muted: Boolean(workspace.muted?.[mixerId]),
        solo: Boolean(workspace.solo?.[mixerId]),
        visible: workspace.visibleTracks?.[mixerId] !== false,
      };
    }
    // One primary audible/visible instrument per role (perc ≤ 2), using the
    // same selection as the local generator: muted/hidden/volume-0 variants
    // are dropped in favour of the next audible variant of the role, an
    // active solo restricts the set to soloed tracks, and a role with no
    // audible variant is omitted. Only when nothing audible remains do we
    // fall back to the previous full known-track list.
    const primaryTracks = selectPrimaryTracks(fullAllowed, candidateInfo);
    const effectiveAllowed = primaryTracks.length ? primaryTracks : fullAllowed;
    const trackInfo = {};
    const currentTracks = {};
    for (const id of effectiveAllowed) {
      trackInfo[id] = candidateInfo[id];
      const row = Array.isArray(pattern.grid?.[id]) ? pattern.grid[id] : [];
      const indices = [];
      row.forEach((hit, index) => { if (hit) indices.push(index); });
      if (indices.length) currentTracks[id] = indices;
    }
    return {
      bpm: pattern.bpm,
      swing: pattern.swing,
      humanize: pattern.humanize,
      timeSignature: pattern.timeSignature,
      steps,
      allowedTracks: effectiveAllowed,
      currentTracks,
      trackInfo,
    };
  }
  afterLoopModeChanged() { this.playback.afterLoopModeChanged(); }

  setSidebarCollapsed(collapsed) { this.view.setSidebarCollapsed(collapsed); }
  onViewportResize() { this.view.onViewportResize(); }
  toggleSidebar() { this.view.toggleSidebar(); }
  toggleTopbar() { this.view.toggleTopbar(); }
  toggleLoopPanel() { this.view.toggleLoopPanel(); }
  toggleLoopMaximize() { this.view.toggleLoopMaximize(); }
  setLoopMaximized(maximized) { this.view.setLoopMaximized(maximized); }

  applyGridVisibilityPreset(preset) { this.kitActions.applyGridVisibilityPreset(preset); }

  changeTempo(value) {
    const bpm = this.state.setBpm(value);
    this.controls.setTempo(bpm);
    this.patternsPanel.updateActivePatternBpm(bpm);
  }

  changeTimeSignature(value) {
    const result = this.state.setTimeSignature(value);
    if (!result) return;

    this.sequencer.ensureValidStep();
    this.controls.setTimeSignature(result.timeSignature);
    this.grid.render();
    this.loopPanel.render();
    this.toast.show(`Time Signature: ${result.timeSignature} (${result.totalSteps} steps)`);
  }

  syncGrooveControls() {
    const pattern = this.state.activePattern;
    const swing = pattern ? pattern.swing : 0;
    const humanize = pattern ? pattern.humanize : 0;
    this.controls.setSwing(swing);
    this.controls.setHumanize(humanize);
    this.controls.setGroovePreset(getGroovePresetId(swing, humanize));
    if (this.grid && typeof this.grid.updateHeaderMeta === 'function') {
      this.grid.updateHeaderMeta();
    }
  }

  changeSwing(value) {
    this.state.setSwing(value);
    this.syncGrooveControls();
  }

  changeHumanize(value) {
    this.state.setHumanize(value);
    this.syncGrooveControls();
  }

  applyGroovePreset(presetId) {
    if (presetId === 'custom') {
      this.syncGrooveControls();
      return;
    }
    const preset = GROOVE_PRESETS.find(item => item.id === presetId);
    if (!preset) {
      this.syncGrooveControls();
      return;
    }
    this.state.setSwing(preset.swing);
    this.state.setHumanize(preset.humanize);
    this.syncGrooveControls();
  }

  changeGlobalVolume(value) {
    const volume = this.state.setGlobalVolume(value);
    this.audioEngine.setMasterVolume(volume);
    this.controls.setGlobalVolume(volume);
    return volume;
  }

  clearKit() { this.kitActions.clearKit(); }

  clearAll() { this.kitActions.clearAll(); }

  saveWorkspace() {
    this.workspaceFiles.save();
  }

  async openWorkspaceFile(file) {
    await this.workspaceFiles.openFile(file);
  }

  promptExport(kind) {
    return this.exportController.promptExport(kind);
  }

  async exportAudio(kind, formatId) {
    return this.exportController.exportAudio(kind, formatId);
  }

  refreshAfterKitChange() {
    this.grid.render();
    this.kitPanel.refreshIfOpen();
    this.tracksPanel.refreshIfOpen();
    if (this.trackLayersModal) this.trackLayersModal.refreshIfOpen();
  }

  requestTrackLayer(track) {
    if (!track) return;
    const layerCount = this.state.getTrackLayers(track.id).length;
    if (layerCount >= 3) {
      this.toast.show('This track already has 4 sound sources (max).');
      if (this.trackLayersModal) this.trackLayersModal.refreshIfOpen(track.id);
      return;
    }

    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'audio/*';
    input.hidden = true;
    document.body.appendChild(input);

    input.addEventListener('change', async () => {
      const file = input.files && input.files[0];
      if (!file) {
        input.remove();
        return;
      }
      try {
        if (this.trackLayersModal) this.trackLayersModal.setStatus(`Loading "${file.name}"…`);
        const metadata = await this.kitManager.loadLayerFile(file);
        const result = this.state.addTrackLayer(track.id, metadata);
        if (!result.ok) {
          this.kitManager.removeSample(metadata.id);
          const message = result.reason === 'limit'
            ? 'This track already has 4 sound sources (max).'
            : 'Could not add layer sample.';
          this.toast.show(message);
          if (this.trackLayersModal) this.trackLayersModal.setStatus(message);
          return;
        }
        this.toast.show(`Added layer "${file.name}" to ${track.name}`);
        this.refreshAfterKitChange();
      } catch (_) {
        this.toast.show('Could not decode audio file');
        if (this.trackLayersModal) this.trackLayersModal.setStatus('Could not decode audio file.');
      } finally {
        input.remove();
        if (this.trackLayersModal) this.trackLayersModal.refreshIfOpen(track.id);
      }
    });

    input.click();
  }

  handleTrackLayerAction(action) {
    if (!action || !action.trackId) return;
    const track = this.state.getTrack(action.trackId);
    if (!track) return;

    if (action.type === 'remove-layer') {
      const removed = this.state.removeTrackLayer(track.id, action.layerId);
      if (removed) {
        // Remove runtime buffer if no longer referenced by any layer.
        const stillReferenced = new Set();
        for (const layers of Object.values(this.state.workspace.kits.trackLayers || {})) {
          for (const layer of Array.isArray(layers) ? layers : []) stillReferenced.add(layer.sampleId);
        }
        if (action.sampleId && !stillReferenced.has(action.sampleId)) {
          this.kitManager.removeSample(action.sampleId);
        }
        this.toast.show('Layer removed');
        this.refreshAfterKitChange();
      }
      return;
    }

    if (action.type === 'remove-base') {
      const nextTrackId = this.removeSample(track);
      if (this.trackLayersModal) this.trackLayersModal.refreshIfOpen(nextTrackId || track.id);
      return;
    }

    // gain/mute already persisted by modal; refresh grid badge/counts.
    if (action.type === 'layer-gain' || action.type === 'layer-mute') {
      this.grid.render();
      this.kitPanel.refreshIfOpen();
      this.tracksPanel.refreshIfOpen();
    }
  }

  removeSample(track) { return this.kitActions.removeSample(track); }

  restoreCustomSamples(snapshot, runtimeSamples, message) { this.kitActions.restoreCustomSamples(snapshot, runtimeSamples, message); }

  unloadSamples() { this.kitActions.unloadSamples(); }

  resetWorkspace() {
    this.confirmDialog.open({
      title: 'Reset Factory Workspace',
      message: 'Reset all groups, custom patterns, and settings back to factory defaults?',
      confirmLabel: 'Reset Workspace',
      danger: true,
      onConfirm: () => {
        this.stopPlayback();
        this.workspaceFiles.clearHandle();
        this.state.resetWorkspace();
        this.kitManager.clear();
        this.refreshAllUI();
        this.toast.show('Workspace reset to factory defaults');
      },
    });
  }
}
