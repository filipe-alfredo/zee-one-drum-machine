import { createElement, byId } from '../utils/dom.js';

/**
 * The kit dialog mirrors the grid: one row per imported file/track. Each row
 * can be previewed, replaced with another file, or removed (restoring the
 * built-in synth when one exists). Bulk unload is delegated to app.js so it
 * shares the same confirmation and Undo path as the File menu.
 */
export class KitPanel {
  constructor({
    kitManager,
    state,
    toast,
    onSamplesChanged,
    onPreview,
    onImportKit,
    onRemoveSample,
    onUnloadSamples,
    onAddLayer,
    onOpenLayers,
  }) {
    this.kitManager = kitManager;
    this.state = state;
    this.toast = toast;
    this.onSamplesChanged = onSamplesChanged;
    this.onPreview = onPreview;
    this.onImportKit = onImportKit;
    this.onRemoveSample = onRemoveSample || (() => {});
    this.onUnloadSamples = onUnloadSamples || (() => {});
    this.onAddLayer = onAddLayer || (() => {});
    this.onOpenLayers = onOpenLayers || (() => {});
    this.activePreview = null;

    this.modal = byId('kitModal');
    this.slotList = byId('kitSlotList');

    byId('closeKitModalBtn').addEventListener('click', () => this.close());
    byId('doneKitModalBtn').addEventListener('click', () => this.close());
    byId('importKitBtn').addEventListener('click', () => this.onImportKit());
    byId('clearCustomSamplesBtn').addEventListener('click', () => {
      this.onUnloadSamples();
    });
  }

  open() {
    this.renderSlots();
    this.modal.classList.add('open');
  }

  isOpen() {
    return this.modal.classList.contains('open');
  }

  refreshIfOpen() {
    if (this.isOpen()) this.renderSlots();
  }

  close() {
    this.stopActivePreview();
    this.modal.classList.remove('open');
  }

  setPreviewState(button, playing, name) {
    if (!button) return;
    const label = playing ? `Pause ${name}` : `Play ${name}`;
    button.textContent = playing ? '⏸' : '▶';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.classList.toggle('is-playing', playing);
  }

  stopActivePreview() {
    const preview = this.activePreview;
    if (!preview) return;
    this.activePreview = null;
    if (preview.handle && typeof preview.handle.stop === 'function') preview.handle.stop();
    this.setPreviewState(preview.button, false, preview.name);
  }

  async togglePreview(track, button) {
    if (this.activePreview && this.activePreview.key === track.id) {
      this.stopActivePreview();
      return;
    }

    this.stopActivePreview();
    const preview = { key: track.id, name: track.name, button, handle: null };
    this.activePreview = preview;
    this.setPreviewState(button, true, track.name);

    try {
      const handle = await this.onPreview(track);
      if (this.activePreview !== preview) {
        if (handle && typeof handle.stop === 'function') handle.stop();
        return;
      }
      if (!handle || typeof handle !== 'object') {
        this.stopActivePreview();
        return;
      }
      preview.handle = handle;
      handle.onEnded = () => {
        if (this.activePreview !== preview) return;
        this.activePreview = null;
        this.setPreviewState(preview.button, false, preview.name);
      };
    } catch (_) {
      if (this.activePreview === preview) this.stopActivePreview();
    }
  }

  renderSlots() {
    this.stopActivePreview();
    this.slotList.replaceChildren();

    for (const track of this.state.tracks) {
      const sample = this.kitManager.getSample(track.id);
      const layerCount = this.state.getTrackLayers(track.id).length;
      const sourceCount = 1 + layerCount;
      const row = createElement('div', { className: 'sample-slot-row' });

      const info = createElement('div', { className: 'kit-slot-info' });
      const baseLabel = sample
        ? `● ${sample.label || sample.fileName}`
        : '○ Built-in Web Audio Synth';
      info.append(
        createElement('strong', { className: 'kit-slot-name', text: track.name }),
        createElement('span', {
          className: 'kit-slot-status' + (sample ? ' is-custom' : ''),
          text: `${baseLabel} • ${sourceCount}/4 sources`,
        }),
      );

      const actions = createElement('div', { className: 'kit-slot-actions' });

      const previewButton = createElement('button', {
        className: 'preview-btn kit-preview-btn',
        text: '▶',
        title: `Play ${track.name}`,
        attributes: {
          type: 'button',
          'aria-label': `Play ${track.name}`,
        },
      });
      previewButton.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        this.togglePreview(track, previewButton);
      });

      const assignButton = createElement('button', {
        className: 'btn-accent btn-small btn-small--assign',
        text: 'Assign File',
      });
      assignButton.addEventListener('click', () => this.assignFile(track));

      const addLayerButton = createElement('button', {
        className: 'btn-secondary btn-small',
        text: 'Add layer',
        attributes: { type: 'button' },
        title: layerCount >= 3 ? 'Maximum 4 sources reached for this track' : `Add a sample layer to ${track.name}`,
      });
      addLayerButton.disabled = layerCount >= 3;
      addLayerButton.addEventListener('click', () => this.onAddLayer(track));

      const layersButton = createElement('button', {
        className: 'btn-secondary btn-small',
        text: `Layers… (${sourceCount}/4)`,
        attributes: { type: 'button' },
        title: `Manage layers for ${track.name}`,
      });
      layersButton.addEventListener('click', () => this.onOpenLayers(track));

      actions.append(previewButton, assignButton, addLayerButton, layersButton);

      if (sample && track.legacyInstrumentId) {
        const useSynthButton = createElement('button', {
          className: 'btn-danger btn-small btn-small--remove',
          text: 'Use Synth',
          title: `Remove ${track.name} base sample and restore its built-in synth track`,
        });
        useSynthButton.addEventListener('click', () => this.onRemoveSample(track));
        actions.appendChild(useSynthButton);
      } else if (sample && !track.legacyInstrumentId) {
        // No synth counterpart: base removal is blocked (Replace base only).
        const replaceHint = createElement('span', {
          className: 'kit-slot-note',
          text: 'Replace base only',
          attributes: { title: 'This track has no built-in synth counterpart; replace the base sample instead of removing it.' },
        });
        actions.appendChild(replaceHint);
      }

      row.append(info, actions);
      this.slotList.appendChild(row);
    }
  }

  assignFile(track) {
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
        const metadata = await this.kitManager.loadFile(track, file);
        this.state.setTrackSample(track.id, metadata);
        this.renderSlots();
        this.onSamplesChanged();
        this.toast.show(`Loaded "${file.name}" into ${track.name}`);
      } catch (_) {
        this.toast.show('Could not decode audio file');
      } finally {
        input.remove();
      }
    });

    input.click();
  }

  useSynth(track) {
    this.onRemoveSample(track);
  }

  clearSamples() {
    this.onUnloadSamples();
  }
}
