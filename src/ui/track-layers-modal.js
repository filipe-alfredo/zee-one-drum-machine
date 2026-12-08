import { createElement, byId } from '../utils/dom.js';

export class TrackLayersModal {
  constructor({ state, kitManager, toast, onChanged, onRequestAddLayer, onRequestReplaceBase }) {
    this.state = state;
    this.kitManager = kitManager;
    this.toast = toast;
    this.onChanged = onChanged || (() => {});
    this.onRequestAddLayer = onRequestAddLayer || (() => {});
    this.onRequestReplaceBase = onRequestReplaceBase || (() => {});

    this.modal = byId('trackLayersModal');
    this.title = byId('trackLayersTitle');
    this.summary = byId('trackLayersSummary');
    this.list = byId('trackLayersList');
    this.status = byId('trackLayersStatus');
    this.addButton = byId('addTrackLayerBtn');
    this.trackId = null;

    byId('closeTrackLayersBtn').addEventListener('click', () => this.close());
    byId('doneTrackLayersBtn').addEventListener('click', () => this.close());
    this.addButton.addEventListener('click', () => {
      const track = this.getTrack();
      if (!track) return;
      const layerCount = this.state.getTrackLayers(track.id).length;
      if (layerCount >= 3) {
        this.toast.show('This track already has 4 sound sources (max).');
        this.render();
        return;
      }
      this.onRequestAddLayer(track);
    });
  }

  getTrack() {
    return this.trackId ? this.state.getTrack(this.trackId) : null;
  }

  open(trackOrId) {
    const track = typeof trackOrId === 'string' ? this.state.getTrack(trackOrId) : trackOrId;
    if (!track) return;
    this.trackId = track.id;
    this.render();
    this.modal.classList.add('open');
  }

  isOpen() {
    return this.modal.classList.contains('open');
  }

  refreshIfOpen(trackId = null) {
    if (!this.isOpen()) return;
    if (trackId && this.trackId !== trackId) return;
    if (!this.getTrack()) {
      this.close();
      return;
    }
    this.render();
  }

  close() {
    this.modal.classList.remove('open');
    this.trackId = null;
    this.setStatus('');
  }

  setStatus(message) {
    this.status.textContent = message || '';
  }

  render() {
    const track = this.getTrack();
    if (!track) return;

    const layers = this.state.getTrackLayers(track.id);
    const sourceCount = 1 + layers.length;
    this.title.textContent = `Layers — ${track.name}`;
    this.summary.textContent = `Sources: ${sourceCount}/4`;
    this.addButton.disabled = layers.length >= 3;
    this.addButton.title = layers.length >= 3
      ? 'Maximum 4 sources reached for this track'
      : 'Add a sample layer';

    this.list.replaceChildren();
    this.list.appendChild(this.buildBaseRow(track));

    layers.forEach((layer, index) => {
      this.list.appendChild(this.buildLayerRow(track, layer, index));
    });
  }

  buildBaseRow(track) {
    const row = createElement('div', { className: 'track-layer-row track-layer-row--base' });
    const main = createElement('div', { className: 'track-layer-main' });
    const title = createElement('div', { className: 'track-layer-title', text: 'Base' });
    const name = createElement('div', {
      className: 'track-layer-name',
      text: track.kind === 'sample'
        ? (this.kitManager.getFileName(track.id) || track.name)
        : `${track.name} (Built-in synth)`,
    });
    main.append(title, name);

    const controls = createElement('div', { className: 'track-layer-controls' });
    if (track.kind === 'sample') {
      const replaceBtn = createElement('button', {
        className: 'btn-secondary btn-small',
        text: 'Replace',
        attributes: { type: 'button' },
      });
      replaceBtn.addEventListener('click', () => this.onRequestReplaceBase(track));
      controls.appendChild(replaceBtn);

      if (track.legacyInstrumentId) {
        const useSynthBtn = createElement('button', {
          className: 'btn-danger btn-small',
          text: 'Use Synth',
          attributes: { type: 'button' },
        });
        useSynthBtn.addEventListener('click', () => {
          this.onChanged({ type: 'remove-base', trackId: track.id });
        });
        controls.appendChild(useSynthBtn);
      }
    } else {
      const note = createElement('span', {
        className: 'track-layer-note',
        text: 'Controlled by track volume/mute/solo.',
      });
      const assignBtn = createElement('button', {
        className: 'btn-secondary btn-small',
        text: 'Assign File',
        attributes: { type: 'button' },
      });
      assignBtn.addEventListener('click', () => this.onRequestReplaceBase(track));
      controls.append(note, assignBtn);
    }

    row.append(main, controls);
    return row;
  }

  buildLayerRow(track, layer, index) {
    const row = createElement('div', { className: 'track-layer-row' + (layer.muted ? ' is-muted' : '') });
    const main = createElement('div', { className: 'track-layer-main' });
    const title = createElement('div', { className: 'track-layer-title', text: `Layer ${index + 1}` });
    const sample = this.kitManager.getSample(layer.sampleId);
    const name = createElement('div', {
      className: 'track-layer-name',
      text: sample ? (sample.label || sample.fileName || 'Sample') : 'Missing sample',
    });
    main.append(title, name);

    const controls = createElement('div', { className: 'track-layer-controls' });

    const volumeWrap = createElement('label', { className: 'track-layer-volume' });
    const volumeLabel = createElement('span', { className: 'track-layer-volume-label', text: 'Vol' });
    const slider = createElement('input', {
      className: 'track-layer-volume-slider',
      attributes: {
        type: 'range',
        min: '0',
        max: '100',
        step: '1',
        value: String(Math.max(0, Math.min(100, Number(layer.gain) || 0))),
        'aria-label': `Layer ${index + 1} volume`,
      },
    });
    const value = createElement('span', {
      className: 'track-layer-volume-value',
      text: `${Math.max(0, Math.min(100, Number(layer.gain) || 0))}%`,
    });
    slider.addEventListener('input', event => {
      const next = this.state.setTrackLayerGain(track.id, layer.id, Number(event.target.value));
      if (next == null) return;
      value.textContent = `${next}%`;
      this.onChanged({ type: 'layer-gain', trackId: track.id, layerId: layer.id, gain: next });
    });
    volumeWrap.append(volumeLabel, slider, value);

    const muteBtn = createElement('button', {
      className: 'track-mini-btn' + (layer.muted ? ' muted-active' : ''),
      text: 'M',
      attributes: {
        type: 'button',
        title: layer.muted ? `Unmute layer ${index + 1}` : `Mute layer ${index + 1}`,
        'aria-label': layer.muted ? `Unmute layer ${index + 1}` : `Mute layer ${index + 1}`,
      },
    });
    muteBtn.addEventListener('click', () => {
      this.state.toggleTrackLayerMute(track.id, layer.id);
      this.render();
      this.onChanged({ type: 'layer-mute', trackId: track.id, layerId: layer.id });
    });

    const removeBtn = createElement('button', {
      className: 'btn-danger btn-small',
      text: 'Remove',
      attributes: { type: 'button', title: `Remove layer ${index + 1}` },
    });
    removeBtn.addEventListener('click', () => {
      this.onChanged({ type: 'remove-layer', trackId: track.id, layerId: layer.id, sampleId: layer.sampleId });
    });

    controls.append(volumeWrap, muteBtn, removeBtn);
    row.append(main, controls);
    return row;
  }
}
