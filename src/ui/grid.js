import { getBeatGroupSize } from '../sequencer/pattern.js';
import { getChannelVolume, isChannelAudible } from '../sequencer/mixer.js';
import { createElement, byId } from '../utils/dom.js';
import { TrackMenuController } from './grid/track-menu.js';
import { TrackReorderController } from './grid/track-reorder.js';
import { TrackVolumeDrawer } from './grid/track-volume-drawer.js';

/**
 * Normalize a preview overlay `{ patternId, added, removed }` (rowKey -> step
 * indices) into deduped, sorted plain maps. Returns null for empty/invalid
 * input so a null overlay renders exactly like the normal grid.
 */
export function normalizePreviewOverlay(overlay) {
  if (!overlay || typeof overlay !== 'object' || !overlay.patternId) return null;
  const normalizeMap = (map) => {
    const out = {};
    if (!map || typeof map !== 'object') return out;
    for (const [rowKey, steps] of Object.entries(map)) {
      if (!Array.isArray(steps)) continue;
      const unique = [...new Set(steps.filter(step => Number.isInteger(step) && step >= 0))].sort((a, b) => a - b);
      if (unique.length) out[rowKey] = unique;
    }
    return out;
  };
  const added = normalizeMap(overlay.added);
  const removed = normalizeMap(overlay.removed);
  if (!Object.keys(added).length && !Object.keys(removed).length) return null;
  return { patternId: overlay.patternId, added, removed };
}

/** 'added' | 'removed' | null for one pad under a (normalized) overlay. */
export function getPreviewOverlayState(overlay, rowKey, stepIndex) {
  if (!overlay) return null;
  if (Array.isArray(overlay.added?.[rowKey]) && overlay.added[rowKey].includes(stepIndex)) return 'added';
  if (Array.isArray(overlay.removed?.[rowKey]) && overlay.removed[rowKey].includes(stepIndex)) return 'removed';
  return null;
}

export class SequencerGrid {
  constructor({
    state,
    kitManager,
    audioEngine,
    toast,
    onOpenTracks,
    onOpenKit,
    onApplyVisibilityPreset,
    onRequestSample,
    onAddLayer,
    onOpenLayers,
  }) {
    this.state = state;
    this.kitManager = kitManager;
    this.audioEngine = audioEngine;
    this.toast = toast;
    this.onOpenTracks = onOpenTracks;
    this.onOpenKit = onOpenKit;
    this.onApplyVisibilityPreset = onApplyVisibilityPreset;
    this.onRequestSample = onRequestSample;
    this.onAddLayer = onAddLayer || (() => {});
    this.onOpenLayers = onOpenLayers || (() => {});

    this.matrix = byId('sequencerMatrix');
    this.countInArmed = false;
    this.countInOverlayState = null;
    this.buildCountInOverlay();
    this.previewOverlay = null;
    this.padsByStep = [];
    this.ledElements = [];
    this.currentPlayheadStep = null;

    byId('openTracksModalBtn').addEventListener('click', () => {
      this.onOpenTracks();
    });
    byId('openKitModalBtn').addEventListener('click', () => {
      this.onOpenKit();
    });

    this.trackMenu = new TrackMenuController({ matrix: this.matrix });
    this.trackVolumeDrawer = new TrackVolumeDrawer({ state: this.state });
    this.trackReorder = new TrackReorderController({
      matrix: this.matrix,
      state: this.state,
      toast: this.toast,
      onReordered: sourceId => {
        this.render();
        const moved = this.state.getTrack(sourceId);
        this.toast.show(`Reordered: ${moved ? moved.name : 'Track'}`);
      },
    });
  }

  /**
   * Non-modal count-in overlay over the full viewport (docs/COUNT-IN.md §3.3):
   * big beat number, English word, and one dot per beat. Driven by the
   * AudioContext clock via rAF; `pointer-events: none` in CSS. Step 0 gets
   * an "armed" outline for the whole count-in without the playhead moving.
   */
  buildCountInOverlay() {
    this.countInStatusEl = byId('countInStatus');
    const host = document.body;
    if (!host) return;
    this.countInOverlayEl = createElement('div', {
      className: 'countin-overlay',
      dataset: { countInOverlay: '' },
      attributes: { hidden: '', 'aria-hidden': 'true' },
    });
    this.countInOverlayLabel = createElement('div', { className: 'countin-overlay-label', text: 'Count-in' });
    this.countInOverlayNumber = createElement('div', { className: 'countin-overlay-number', text: '1' });
    this.countInOverlayWord = createElement('div', { className: 'countin-overlay-word', text: 'one' });
    this.countInOverlayDots = createElement('div', { className: 'countin-overlay-dots' });
    this.countInOverlayEl.append(
      this.countInOverlayLabel,
      this.countInOverlayNumber,
      this.countInOverlayWord,
      this.countInOverlayDots,
    );
    host.appendChild(this.countInOverlayEl);
  }

  showCountIn(plan, { firstClickAt, endsAt } = {}, onEnd = null) {
    if (!this.countInOverlayEl || !plan) return;
    this.hideCountIn();
    this.countInArmed = true;
    this.matrix.classList.add('countin-armed');
    this.countInOverlayDots.replaceChildren(
      ...Array.from({ length: plan.beats }, () => createElement('span', { className: 'countin-dot' })),
    );
    this.countInOverlayEl.hidden = false;
    this.countInOverlayState = {
      plan, firstClickAt, endsAt, onEnd, rafId: null, lastBeat: -1,
    };
    // Single screen-reader announcement for the whole count-in.
    if (this.countInStatusEl) {
      this.countInStatusEl.textContent = `Count-in, ${plan.beats} beats`;
    }
    const tick = () => this.updateCountInOverlay(tick);
    this.updateCountInOverlay(tick);
  }

  updateCountInOverlay(nextTick) {
    const state = this.countInOverlayState;
    if (!state) return;
    const now = Number(this.audioEngine && this.audioEngine.currentTime) || 0;
    if (now >= state.endsAt) {
      const onEnd = state.onEnd;
      this.hideCountIn();
      if (typeof onEnd === 'function') onEnd();
      return;
    }
    const beat = Math.max(0, Math.min(
      state.plan.beats - 1,
      Math.floor((now - state.firstClickAt) / state.plan.beatSec),
    ));
    if (beat !== state.lastBeat) {
      state.lastBeat = beat;
      this.countInOverlayNumber.textContent = String(beat + 1);
      this.countInOverlayWord.textContent = state.plan.words[beat] || String(beat + 1);
      Array.from(this.countInOverlayDots.children).forEach((dot, index) => {
        dot.classList.toggle('is-current', index === beat);
        dot.classList.toggle('is-past', index < beat);
      });
    }
    state.rafId = requestAnimationFrame(nextTick);
  }

  hideCountIn() {
    if (this.countInOverlayState && this.countInOverlayState.rafId !== null) {
      cancelAnimationFrame(this.countInOverlayState.rafId);
    }
    this.countInOverlayState = null;
    this.countInArmed = false;
    if (this.matrix) this.matrix.classList.remove('countin-armed');
    if (this.countInOverlayEl) this.countInOverlayEl.hidden = true;
    if (this.countInStatusEl) this.countInStatusEl.textContent = '';
  }

  /**
   * Show (or clear, with null) a candidate preview overlay. Only touches
   * rendering: pads the candidate adds get `preview-added`, pads it removes
   * get `preview-removed`; an overlay for another pattern is ignored.
   */
  setPreviewOverlay(overlay) {
    const next = normalizePreviewOverlay(overlay);
    const hadOverlay = Boolean(this.previewOverlay);
    this.previewOverlay = next;
    if (hadOverlay || next) this.render();
  }

  clearPreviewOverlay() { this.setPreviewOverlay(null); }

  closeTrackMenus(exceptMenu = null) { this.trackMenu.close(exceptMenu); }

  toggleTrackMenu(button, menu) { this.trackMenu.toggle(button, menu); }

  render() {
    this.matrix.replaceChildren();
    this.padsByStep = [];
    this.ledElements = [];
    this.currentPlayheadStep = null;

    const pattern = this.state.activePattern;
    this.updateHeaderMeta();
    if (!pattern) return;

    const visibleTracks = this.state.visibleTracks;
    if (visibleTracks.length === 0) {
      this.matrix.appendChild(this.buildEmptyState());
      return;
    }

    const totalSteps = this.state.totalSteps;
    const groupSize = getBeatGroupSize();
    this.padsByStep = Array.from({ length: totalSteps }, () => []);

    for (const track of visibleTracks) {
      const row = createElement('div', {
        className: 'seq-row',
        dataset: { trackId: track.id },
      });
      this.trackReorder.bindRow(row, track);
      row.append(this.buildTrackHeader(track), this.buildPadsRow(track, pattern, totalSteps, groupSize));
      this.matrix.appendChild(row);
    }

    const ledsBar = createElement('div', { className: 'leds-bar' });
    for (let step = 0; step < totalSteps; step += 1) {
      const cell = createElement('div', { className: 'led-cell' });
      const pip = createElement('div', {
        className: 'led-pip' + (step === 0 ? ' on' : ''),
        dataset: { led: step },
      });
      this.ledElements.push(pip);
      cell.appendChild(pip);
      ledsBar.appendChild(cell);
    }
    this.matrix.appendChild(ledsBar);
  }

  buildEmptyState() {
    const total = this.state.tracks.length;
    const card = createElement('div', { className: 'empty-kit-card' });
    card.append(
      createElement('h3', { text: `DRUM GRID CLEARED (0/${total} TRACKS)` }),
      createElement('p', {
        text: 'All drum kit rows are currently hidden so you can build a clean custom layout from scratch or load a kit preset below.',
      }),
    );

    const actions = createElement('div', { className: 'empty-kit-actions' });
    const addPiecesButton = createElement('button', {
      className: 'btn-accent',
      text: '+ Select Pieces',
    });
    addPiecesButton.addEventListener('click', () => this.onOpenTracks());

    const standardButton = createElement('button', {
      className: 'btn-secondary',
      text: 'Standard Kit (8)',
    });
    standardButton.addEventListener('click', () => {
      this.onApplyVisibilityPreset('standard');
    });

    const metalButton = createElement('button', {
      className: 'btn-secondary',
      text: 'Metal / Rock Kit (11)',
    });
    metalButton.addEventListener('click', () => {
      this.onApplyVisibilityPreset('metal');
    });

    const restoreButton = createElement('button', {
      className: 'btn-secondary',
      text: `Restore All (${total})`,
    });
    restoreButton.addEventListener('click', () => {
      this.onApplyVisibilityPreset('all');
    });

    actions.append(addPiecesButton, standardButton, metalButton, restoreButton);
    card.appendChild(actions);
    return card;
  }

  buildTrackHeader(track) {
    const hasSample = this.kitManager.hasSample(track.id);
    const isMuted = Boolean(this.state.workspace.muted[track.id]);
    const isSolo = Boolean(this.state.workspace.solo[track.id]);
    const volumePercent = Math.round(getChannelVolume(this.state.workspace, track.id) * 100);
    const layerCount = this.state.getTrackLayers(track.id).length;
    const sourceCount = 1 + layerCount; // base + layers
    const atLayerLimit = layerCount >= 3;

    const dragGrip = createElement('span', {
      className: 'track-drag-grip',
      title: `Drag to reorder ${track.name}`,
      attributes: {
        draggable: 'true',
        'aria-hidden': 'true',
      },
    });
    dragGrip.addEventListener('click', event => event.stopPropagation());

    const header = createElement('div', {
      className: 'track-header' + (hasSample ? ' has-sample' : ''),
    });
    this.trackReorder.bindGrip(dragGrip, track, header);

    const nameWrap = createElement('div', {
      className: 'track-name-wrap',
      title: `Click to audition ${track.name}; drag the grip to reorder`,
    });
    nameWrap.append(
      dragGrip,
      createElement('span', { className: 'custom-dot', title: 'Custom sample loaded' }),
      createElement('span', { className: 'track-name-text', text: track.name }),
    );
    if (layerCount > 0) {
      nameWrap.append(
        createElement('span', {
          className: 'track-layer-badge',
          text: `+${layerCount}`,
          title: `${sourceCount}/4 sound sources`,
          attributes: { 'aria-label': `${sourceCount} of 4 sound sources` },
        }),
      );
    }

    const initialHeaderWidth = parseInt(
      document.body.style.getPropertyValue('--track-header-width')
        || (window.innerWidth <= 860 ? '280' : '320'),
      10,
    );
    const nameResizer = createElement('div', {
      className: 'track-name-resizer',
      attributes: {
        role: 'separator',
        'aria-orientation': 'vertical',
        'aria-label': `Resize the name column for ${track.name}; click to fit the longest name`,
        title: 'Drag to resize the name column; click to fit the longest name; double-click to reset',
        'aria-valuemin': '180',
        'aria-valuemax': '520',
        'aria-valuenow': String(initialHeaderWidth),
        tabindex: '0',
        draggable: 'false',
      },
    });
    nameResizer.addEventListener('click', event => event.stopPropagation());

    const controls = createElement('div', { className: 'track-controls' });
    const volumeWrap = createElement('div', {
      className: 'track-volume-wrap',
      title: `Volume for ${track.name}`,
    });
    const volumeSlider = createElement('input', {
      className: 'track-volume-slider',
      attributes: {
        type: 'range',
        min: '0',
        max: '100',
        step: '1',
        value: String(volumePercent),
        'aria-label': `Volume for ${track.name}`,
      },
    });
    const volumeValue = createElement('span', {
      className: 'track-volume-value',
      text: `${volumePercent}%`,
    });
    const volumeBtn = createElement('button', {
      className: 'track-volume-btn',
      attributes: {
        type: 'button',
        'aria-label': `Volume for ${track.name}`,
        title: `Volume for ${track.name}`,
      },
    });
    volumeBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.5 8.5a5 5 0 0 1 0 7"></path></svg><span class="track-volume-btn-val">${volumePercent}%</span>`;
    volumeWrap.append(volumeSlider, volumeValue, volumeBtn);

    const muteButton = createElement('button', {
      className: 'track-mini-btn' + (isMuted ? ' muted-active' : ''),
      text: 'M',
      title: `Mute ${track.name}`,
      dataset: { act: 'mute' },
    });
    const soloButton = createElement('button', {
      className: 'track-mini-btn' + (isSolo ? ' solo-active' : ''),
      text: 'S',
      title: `Solo ${track.name}`,
      dataset: { act: 'solo' },
    });
    const addLayerButton = createElement('button', {
      className: 'track-mini-btn track-mini-btn--text' + (atLayerLimit ? ' is-disabled' : ''),
      text: '+L',
      title: atLayerLimit ? `Maximum 4 sources reached for ${track.name}` : `Add sample layer to ${track.name}`,
      dataset: { act: 'add-layer' },
      attributes: atLayerLimit ? { 'aria-disabled': 'true' } : {},
    });
    const layersButton = createElement('button', {
      className: 'track-mini-btn track-mini-btn--text track-mini-btn--layers',
      text: `L${layerCount}`,
      title: `Manage layers for ${track.name} (${sourceCount}/4 sources)`,
      dataset: { act: 'layers' },
    });
    const hideButton = createElement('button', {
      className: 'track-mini-btn hide-btn',
      text: '×',
      title: `Hide ${track.name} from grid`,
      dataset: { act: 'hide' },
    });

    const actionsMenu = createElement('div', {
      className: 'track-actions-menu',
      attributes: { role: 'menu', 'aria-label': `Actions for ${track.name}` },
    });
    actionsMenu.append(muteButton, soloButton, addLayerButton, layersButton, hideButton);

    const moreButton = createElement('button', {
      className: 'track-more-btn',
      text: '⋮',
      title: `More actions for ${track.name}`,
      attributes: {
        'aria-haspopup': 'menu',
        'aria-expanded': 'false',
        'aria-label': `More actions for ${track.name}`,
      },
    });
    moreButton.addEventListener('click', event => {
      event.stopPropagation();
      this.toggleTrackMenu(moreButton, actionsMenu);
    });

    controls.append(volumeWrap, moreButton, actionsMenu);
    header.append(nameWrap, nameResizer, controls);

    volumeWrap.addEventListener('click', event => event.stopPropagation());
    volumeSlider.addEventListener('click', event => event.stopPropagation());
    volumeSlider.addEventListener('input', event => {
      const volume = this.state.setTrackVolume(track.id, Number(event.target.value) / 100);
      const pct = Math.round(volume * 100);
      volumeValue.textContent = `${pct}%`;
      const valEl = volumeBtn.querySelector('.track-volume-btn-val');
      if (valEl) valEl.textContent = `${pct}%`;
    });
    volumeBtn.addEventListener('click', event => {
      event.stopPropagation();
      this.openVolumeDrawer(track, volumeSlider, volumeValue, volumeBtn);
    });

    header.addEventListener('click', event => {
      const actionButton = event.target.closest('[data-act]');
      if (actionButton) {
        event.stopPropagation();
        this.handleTrackAction(track, actionButton.dataset.act);
        return;
      }
      this.auditionInstrument(track, header);
    });

    return header;
  }

  buildPadsRow(track, pattern, totalSteps, groupSize) {
    const padsRow = createElement('div', { className: 'pads-row' });
    const rowKey = track.patternKey;
    if (!Array.isArray(pattern.grid[rowKey])) {
      pattern.grid[rowKey] = new Array(totalSteps).fill(false);
    }

    for (let step = 0; step < totalSteps; step += 1) {
      const beatGroup = Math.floor(step / groupSize);
      const isAlt = beatGroup % 2 === 1;
      const isDivider = (step + 1) % groupSize === 0 && step !== totalSteps - 1;
      const isActive = Boolean(pattern.grid[rowKey][step]);
      const previewState = this.previewOverlay && this.previewOverlay.patternId === pattern.id
        ? getPreviewOverlayState(this.previewOverlay, rowKey, step)
        : null;

      const pad = createElement('div', {
        className: 'step-pad'
          + (isAlt ? ' beat-alt' : '')
          + (isDivider ? ' beat-divider' : '')
          + (isActive ? ' active' : '')
          + (previewState === 'added' ? ' preview-added' : '')
          + (previewState === 'removed' ? ' preview-removed' : ''),
        dataset: previewState ? { step, preview: previewState } : { step },
        attributes: previewState
          ? { 'aria-label': previewState === 'added' ? 'Preview: note added by candidate' : 'Preview: note removed by candidate' }
          : {},
      });

      pad.addEventListener('click', () => {
        const nextActive = !pattern.grid[rowKey][step];
        this.state.setStep(rowKey, step, nextActive);
        pad.classList.toggle('active', nextActive);
        if (nextActive && isChannelAudible(this.state.workspace, track.id)) {
          this.auditionInstrument(track);
        }
      });

      this.padsByStep[step].push(pad);
      padsRow.appendChild(pad);
    }

    return padsRow;
  }

  handleTrackAction(track, action) {
    this.closeTrackMenus();
    if (action === 'mute') {
      this.state.toggleMute(track.id);
      this.render();
      return;
    }
    if (action === 'solo') {
      this.state.toggleSolo(track.id);
      this.render();
      return;
    }
    if (action === 'add-layer') {
      const layerCount = this.state.getTrackLayers(track.id).length;
      if (layerCount >= 3) {
        this.toast.show('This track already has 4 sound sources (max).');
        return;
      }
      this.onAddLayer(track);
      return;
    }
    if (action === 'layers') {
      this.onOpenLayers(track);
      return;
    }
    if (action === 'hide') {
      this.state.setTrackVisible(track.id, false);
      this.render();
    }
  }

  async auditionInstrument(trackOrId, flashElement = null) {
    const track = typeof trackOrId === 'string'
      ? this.state.getTrack(trackOrId)
      : trackOrId;
    if (!track) return;

    try {
      await this.audioEngine.ensureStarted();
      const workspace = this.state.workspace;
      const trackGain = getChannelVolume(workspace, track.id);
      const layers = this.state.getTrackLayers(track.id);
      const handles = [];

      const baseBuffer = this.kitManager.getBuffer(track.id);
      const hasBase = Boolean(baseBuffer || track.legacyInstrumentId);
      if (hasBase) {
        const baseHandle = this.audioEngine.play(
          track.id,
          this.audioEngine.currentTime,
          baseBuffer,
          track.legacyInstrumentId,
          trackGain,
        );
        if (baseHandle) handles.push(baseHandle);
      }

      for (const layer of layers) {
        if (!layer || layer.muted) continue;
        const layerBuffer = this.kitManager.getBuffer(layer.sampleId);
        if (!layerBuffer) continue;
        const gain = trackGain * (Math.max(0, Math.min(100, Number(layer.gain) || 0)) / 100);
        const layerHandle = this.audioEngine.play(track.id, this.audioEngine.currentTime, layerBuffer, '', gain);
        if (layerHandle) handles.push(layerHandle);
      }

      if (flashElement) {
        flashElement.classList.add('flash-audition');
        setTimeout(() => flashElement.classList.remove('flash-audition'), 110);
      }

      if (handles.length === 0) return null;
      if (handles.length === 1) return handles[0];

      let endedCount = 0;
      const composite = {
        duration: Math.max(...handles.map(handle => handle.duration || 0)),
        stopped: false,
        onEnded: null,
        stop() {
          if (composite.stopped) return false;
          composite.stopped = true;
          for (const handle of handles) {
            if (handle && typeof handle.stop === 'function') handle.stop();
          }
          return true;
        },
      };
      for (const handle of handles) {
        const previous = handle.onEnded;
        handle.onEnded = () => {
          if (typeof previous === 'function') previous();
          endedCount += 1;
          if (endedCount >= handles.length && !composite.stopped && typeof composite.onEnded === 'function') {
            const callback = composite.onEnded;
            composite.onEnded = null;
            callback();
          }
        };
      }
      return composite;
    } catch (error) {
      this.toast.show(`Audio could not start: ${error.message}`);
      return null;
    }
  }

  updateHeaderMeta() {
    const pattern = this.state.activePattern;
    const totalSteps = this.state.totalSteps;
    const visibleCount = this.state.visibleTracks.length;
    const totalTracks = this.state.tracks.length;

    const meta = byId('patternMetaDisplay');
    const strong = createElement('strong', { text: pattern ? pattern.name : 'None' });
    const swing = pattern ? (Number(pattern.swing) || 0) : 0;
    const humanize = pattern ? (Number(pattern.humanize) || 0) : 0;
    const grooveLabel = (swing > 0 || humanize > 0)
      ? ` • Groove S${swing}%/H${humanize}%`
      : '';
    meta.replaceChildren(
      document.createTextNode('Pattern: '),
      strong,
      document.createTextNode(` • ${totalSteps} steps${grooveLabel}`),
    );

    byId('openTracksModalBtn').textContent =
      `Tracks (${visibleCount}/${totalTracks})`;
  }

  updatePlayhead(stepIndex, resetOnly = false) {
    if (resetOnly) {
      for (const pads of this.padsByStep) {
        for (const pad of pads) pad.classList.remove('playhead');
      }
      for (const led of this.ledElements) led.classList.remove('on');
      if (this.ledElements[0]) this.ledElements[0].classList.add('on');
      this.currentPlayheadStep = null;
      return;
    }

    if (this.currentPlayheadStep !== null) {
      const previousPads = this.padsByStep[this.currentPlayheadStep] || [];
      for (const pad of previousPads) pad.classList.remove('playhead');
      const previousLed = this.ledElements[this.currentPlayheadStep];
      if (previousLed) previousLed.classList.remove('on');
    } else {
      // After a reset or a re-render the step-0 LED is already lit; clear the
      // LEDs so exactly one indicator is active at a time.
      for (const led of this.ledElements) led.classList.remove('on');
    }

    const currentPads = this.padsByStep[stepIndex] || [];
    for (const pad of currentPads) pad.classList.add('playhead');
    const currentLed = this.ledElements[stepIndex];
    if (currentLed) currentLed.classList.add('on');
    this.currentPlayheadStep = stepIndex;
  }

  ensureVolumeDrawer() { return this.trackVolumeDrawer.ensure(); }

  openVolumeDrawer(track, slider, valueEl, btn) {
    this.trackVolumeDrawer.open(track, slider, valueEl, btn);
  }

  closeVolumeDrawer() { this.trackVolumeDrawer.close(); }
}
