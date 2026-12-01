import { METAL_KIT_IDS, STANDARD_KIT_IDS } from '../kits/instruments.js';
import { getBeatGroupSize } from '../sequencer/pattern.js';
import { getChannelVolume, isChannelAudible } from '../sequencer/mixer.js';
import { createElement } from '../utils/dom.js';

const TRACK_DRAG_TYPE = 'application/x-zeeone-track';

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
  }) {
    this.state = state;
    this.kitManager = kitManager;
    this.audioEngine = audioEngine;
    this.toast = toast;
    this.onOpenTracks = onOpenTracks;
    this.onOpenKit = onOpenKit;
    this.onApplyVisibilityPreset = onApplyVisibilityPreset;
    this.onRequestSample = onRequestSample;

    this.matrix = document.getElementById('sequencerMatrix');
    this.padsByStep = [];
    this.ledElements = [];
    this.currentPlayheadStep = null;

    document.getElementById('openTracksModalBtn').addEventListener('click', () => {
      this.onOpenTracks();
    });
    document.getElementById('openKitModalBtn').addEventListener('click', () => {
      this.onOpenKit();
    });

    document.addEventListener('click', event => {
      if (!event.target.closest('.track-more-btn') && !event.target.closest('.track-actions-menu')) {
        this.closeTrackMenus();
      }
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') this.closeTrackMenus();
    });
    this.matrix.closest('.matrix-viewport')?.addEventListener('scroll', () => this.closeTrackMenus(), { passive: true });
    window.addEventListener('resize', () => this.closeTrackMenus(), { passive: true });
  }

  closeTrackMenus(exceptMenu = null) {
    for (const menu of this.matrix.querySelectorAll('.track-actions-menu.open')) {
      if (menu === exceptMenu) continue;
      menu.classList.remove('open');
      const btn = menu.parentElement?.querySelector('.track-more-btn');
      if (btn) btn.setAttribute('aria-expanded', 'false');
    }
  }

  toggleTrackMenu(button, menu) {
    const willOpen = !menu.classList.contains('open');
    this.closeTrackMenus(willOpen ? menu : null);
    menu.classList.toggle('open', willOpen);
    button.setAttribute('aria-expanded', String(willOpen));
    if (willOpen) {
      const rect = button.getBoundingClientRect();
      const menuW = 196;
      const left = Math.max(8, Math.min(rect.right - menuW, window.innerWidth - menuW - 8));
      const top = Math.min(rect.bottom + 4, window.innerHeight - 56);
      menu.style.left = `${left}px`;
      menu.style.top = `${top}px`;
    }
  }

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
      this.bindRowReorder(row, track);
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
    dragGrip.addEventListener('dragstart', event => {
      if (!event.dataTransfer) {
        event.preventDefault();
        return;
      }
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData(TRACK_DRAG_TYPE, track.id);
      event.dataTransfer.setData('text/plain', track.id);
      header.classList.add('dragging');
    });
    dragGrip.addEventListener('dragend', () => {
      header.classList.remove('dragging');
      this.clearDropIndicators();
    });
    this.bindTouchReorder(dragGrip, track, header);

    const nameWrap = createElement('div', {
      className: 'track-name-wrap',
      title: `Click to audition ${track.name}; drag the grip to reorder`,
    });
    nameWrap.append(
      dragGrip,
      createElement('span', { className: 'custom-dot', title: 'Custom sample loaded' }),
      createElement('span', { text: track.name }),
    );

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
    const loadButton = createElement('button', {
      className: 'track-mini-btn',
      text: '+',
      title: `Load WAV/MP3 for ${track.name}`,
      dataset: { act: 'load' },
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
    actionsMenu.append(muteButton, soloButton, loadButton, hideButton);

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

  clearDropIndicators() {
    for (const row of this.matrix.querySelectorAll('.seq-row')) {
      row.classList.remove('drop-before', 'drop-after');
    }
  }

  /**
   * Touch/pen fallback for row reordering. Mouse input keeps the existing
   * HTML5 drag/drop path; touch pointers cannot reliably start a native drag,
   * so the same grip drives a small pointer session and reuses moveTrack().
   */
  bindTouchReorder(grip, track, header) {
    grip.addEventListener('pointerdown', event => {
      if (event.pointerType === 'mouse' || (event.button !== 0 && event.pointerType !== 'touch')) return;

      event.preventDefault();
      event.stopPropagation();

      const sourceRow = grip.closest('.seq-row');
      const sourceId = sourceRow?.dataset.trackId || track.id;
      const pointerId = event.pointerId;
      let targetId = null;
      let insertAfter = false;
      let active = true;

      try {
        if (grip.setPointerCapture) grip.setPointerCapture(pointerId);
      } catch (_) {
        // Capture is an enhancement; elementFromPoint still tracks the finger.
      }

      header.classList.add('dragging');
      document.body.classList.add('reordering-track');

      const updateTarget = pointerEvent => {
        this.clearDropIndicators();
        const hit = document.elementFromPoint(pointerEvent.clientX, pointerEvent.clientY);
        const row = hit && hit.closest ? hit.closest('.seq-row') : null;
        targetId = row && row.dataset.trackId !== sourceId ? row.dataset.trackId : null;
        insertAfter = false;
        if (!row || !targetId) return;

        const rect = row.getBoundingClientRect();
        insertAfter = pointerEvent.clientY > rect.top + rect.height / 2;
        row.classList.add(insertAfter ? 'drop-after' : 'drop-before');
      };

      let finish;
      const cleanup = () => {
        grip.removeEventListener('pointermove', onMove);
        grip.removeEventListener('pointerup', onUp);
        grip.removeEventListener('pointercancel', onCancel);
        grip.removeEventListener('lostpointercapture', onLost);
        header.classList.remove('dragging');
        document.body.classList.remove('reordering-track');
        this.clearDropIndicators();
        try {
          if (grip.hasPointerCapture && grip.hasPointerCapture(pointerId)) {
            grip.releasePointerCapture(pointerId);
          }
        } catch (_) {}
      };
      const onMove = pointerEvent => {
        if (!active || pointerEvent.pointerId !== pointerId) return;
        pointerEvent.preventDefault();
        updateTarget(pointerEvent);
      };
      const onUp = pointerEvent => finish(pointerEvent, true);
      const onCancel = pointerEvent => finish(pointerEvent, false);
      const onLost = pointerEvent => finish(pointerEvent, false);

      finish = (pointerEvent, commit) => {
        if (!active || pointerEvent.pointerId !== pointerId) return;
        active = false;
        const destination = targetId;
        const after = insertAfter;
        cleanup();
        if (!commit || !destination) return;
        if (this.state.moveTrack(sourceId, destination, after)) {
          this.render();
          const moved = this.state.getTrack(sourceId);
          this.toast.show(`Reordered: ${moved ? moved.name : 'Track'}`);
        }
      };

      grip.addEventListener('pointermove', onMove);
      grip.addEventListener('pointerup', onUp);
      grip.addEventListener('pointercancel', onCancel);
      grip.addEventListener('lostpointercapture', onLost);
      updateTarget(event);
    });
  }

  bindRowReorder(row, track) {
    const isTrackDrag = event => Boolean(
      event.dataTransfer
      && Array.from(event.dataTransfer.types || []).includes(TRACK_DRAG_TYPE),
    );
    const isAfter = event => {
      const rect = row.getBoundingClientRect();
      return event.clientY > rect.top + rect.height / 2;
    };

    row.addEventListener('dragover', event => {
      if (!isTrackDrag(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      const after = isAfter(event);
      row.classList.toggle('drop-before', !after);
      row.classList.toggle('drop-after', after);
    });
    row.addEventListener('dragleave', () => {
      row.classList.remove('drop-before', 'drop-after');
    });
    row.addEventListener('drop', event => {
      if (!isTrackDrag(event)) return;
      event.preventDefault();
      row.classList.remove('drop-before', 'drop-after');
      const sourceId = event.dataTransfer.getData(TRACK_DRAG_TYPE)
        || event.dataTransfer.getData('text/plain');
      if (!sourceId || sourceId === track.id) return;
      if (this.state.moveTrack(sourceId, track.id, isAfter(event))) {
        this.render();
        const name = this.state.getTrack(sourceId) ? this.state.getTrack(sourceId).name : 'Track';
        this.toast.show(`Reordered: ${name}`);
      }
    });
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

      const pad = createElement('div', {
        className: 'step-pad'
          + (isAlt ? ' beat-alt' : '')
          + (isDivider ? ' beat-divider' : '')
          + (isActive ? ' active' : ''),
        dataset: { step },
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
    if (action === 'load') {
      this.onRequestSample(track);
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
      const handle = await this.audioEngine.audition(
        track.id,
        this.kitManager.getBuffer(track.id),
        track.legacyInstrumentId,
        getChannelVolume(this.state.workspace, track.id),
      );
      if (flashElement) {
        flashElement.classList.add('flash-audition');
        setTimeout(() => flashElement.classList.remove('flash-audition'), 110);
      }
      return handle;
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

    const meta = document.getElementById('patternMetaDisplay');
    const strong = createElement('strong', { text: pattern ? pattern.name : 'None' });
    meta.replaceChildren(
      document.createTextNode('Pattern: '),
      strong,
      document.createTextNode(` • ${totalSteps} steps`),
    );

    document.getElementById('openTracksModalBtn').textContent =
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

  ensureVolumeDrawer() {
    if (this.volumeDrawer) return this.volumeDrawer;
    const drawer = document.createElement('div');
    drawer.className = 'track-volume-drawer';
    drawer.innerHTML = `
      <div class="track-volume-drawer-inner">
        <div class="track-volume-drawer-head">
          <button type="button" class="track-volume-drawer-close" aria-label="Close volume">✕</button>
          <span class="track-volume-drawer-title">Volume</span>
        </div>
        <div class="track-volume-drawer-body">
          <input type="range" class="track-volume-drawer-slider" min="0" max="100" value="85" orient="vertical" aria-label="Track volume" />
          <div class="track-volume-drawer-readout"><span class="track-volume-drawer-num">85</span>%</div>
        </div>
      </div>`;
    document.body.appendChild(drawer);
    drawer.addEventListener('click', e => { if (e.target === drawer) this.closeVolumeDrawer(); });
    drawer.querySelector('.track-volume-drawer-close').addEventListener('click', () => this.closeVolumeDrawer());
    const slider = drawer.querySelector('.track-volume-drawer-slider');
    slider.addEventListener('input', e => {
      if (!this.activeVolumeTrack) return;
      const pct = Math.max(0, Math.min(100, Number(e.target.value)));
      const vol = this.state.setTrackVolume(this.activeVolumeTrack.id, pct / 100);
      const p = Math.round(vol * 100);
      this.activeVolumeTrack.slider.value = String(p);
      this.activeVolumeTrack.valueEl.textContent = `${p}%`;
      const btnVal = this.activeVolumeTrack.btn.querySelector('.track-volume-btn-val');
      if (btnVal) btnVal.textContent = `${p}%`;
      drawer.querySelector('.track-volume-drawer-num').textContent = String(p);
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') this.closeVolumeDrawer(); });
    this.volumeDrawer = drawer;
    return drawer;
  }

  openVolumeDrawer(track, slider, valueEl, btn) {
    const drawer = this.ensureVolumeDrawer();
    this.activeVolumeTrack = { id: track.id, slider, valueEl, btn };
    const pct = Math.round(getChannelVolume(this.state.workspace, track.id) * 100);
    const ds = drawer.querySelector('.track-volume-drawer-slider');
    ds.value = String(pct);
    drawer.querySelector('.track-volume-drawer-num').textContent = String(pct);
    drawer.querySelector('.track-volume-drawer-title').textContent = track.name || 'Volume';
    drawer.classList.add('open');
  }

  closeVolumeDrawer() {
    if (this.volumeDrawer) this.volumeDrawer.classList.remove('open');
    this.activeVolumeTrack = null;
  }
}
