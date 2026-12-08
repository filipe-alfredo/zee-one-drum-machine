import { byId } from '../utils/dom.js';
import {
  GENERATOR_DENSITIES,
  GENERATOR_STYLES,
  createRandomSeed,
  normalizeGeneratorSeed,
} from '../sequencer/pattern-generator.js';
export class ConfirmDialog {
  constructor() {
    this.modal = byId('confirmModal');
    this.titleElement = byId('confirmModalTitle');
    this.messageElement = byId('confirmModalMessage');
    this.acceptButton = byId('acceptConfirmBtn');
    this.cancelButton = byId('cancelConfirmBtn');
    this.callback = null;
    this.cancelCallback = null;

    byId('closeConfirmBtn').addEventListener('click', () => this.close());
    this.cancelButton.addEventListener('click', () => this.cancel());
    this.acceptButton.addEventListener('click', () => {
      const callback = this.callback;
      this.close();
      if (typeof callback === 'function') callback();
    });
  }

  open({ title, message, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false, onConfirm, onCancel }) {
    this.titleElement.textContent = title;
    this.messageElement.textContent = message;
    this.acceptButton.textContent = confirmLabel || 'Confirm';
    this.cancelButton.textContent = cancelLabel || 'Cancel';
    this.acceptButton.className = danger ? 'btn-danger' : 'btn-accent';
    this.callback = onConfirm;
    this.cancelCallback = onCancel;
    this.modal.classList.add('open');
  }

  cancel() {
    const callback = this.cancelCallback;
    this.close();
    if (typeof callback === 'function') callback();
  }

  close() {
    this.modal.classList.remove('open');
    this.callback = null;
    this.cancelCallback = null;
  }
}

export class ItemEditorDialog {
  constructor({ getGroups, toast }) {
    this.getGroups = getGroups;
    this.toast = toast;
    this.modal = byId('itemEditorModal');
    this.titleElement = byId('itemEditorTitle');
    this.nameInput = byId('itemEditorNameInput');
    this.groupWrap = byId('itemEditorGroupWrap');
    this.groupSelect = byId('itemEditorGroupSelect');
    this.saveHandler = null;

    byId('closeItemEditorBtn').addEventListener('click', () => this.close());
    byId('cancelItemEditorBtn').addEventListener('click', () => this.close());
    byId('saveItemEditorBtn').addEventListener('click', () => this.save());
    this.nameInput.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.save();
      }
    });
  }

  open({ title, defaultName, showGroupSelect, defaultGroupId, onSave }) {
    this.titleElement.textContent = title;
    this.nameInput.value = defaultName || '';

    if (showGroupSelect) {
      this.groupWrap.hidden = false;
      this.groupSelect.replaceChildren();
      for (const group of this.getGroups()) {
        const option = document.createElement('option');
        option.value = group.id;
        option.textContent = group.name;
        if (group.id === defaultGroupId) option.selected = true;
        this.groupSelect.appendChild(option);
      }
    } else {
      this.groupWrap.hidden = true;
    }

    this.saveHandler = () => {
      const cleanName = this.nameInput.value.trim();
      if (!cleanName) {
        this.toast.show('Please enter a name');
        return;
      }
      onSave(cleanName, this.groupSelect.value);
      this.close();
    };

    this.modal.classList.add('open');
    setTimeout(() => {
      this.nameInput.focus();
      this.nameInput.select();
    }, 30);
  }

  save() {
    if (typeof this.saveHandler === 'function') this.saveHandler();
  }

  close() {
    this.modal.classList.remove('open');
    this.saveHandler = null;
  }
}

export class GeneratePatternDialog {
  constructor({ toast }) {
    this.toast = toast;
    this.modal = byId('generatePatternModal');
    this.titleElement = byId('generatePatternTitle');
    this.styleSelect = byId('generatePatternStyle');
    this.densitySelect = byId('generatePatternDensity');
    this.seedInput = byId('generatePatternSeed');
    this.randomizeButton = byId('generatePatternSeedRandom');
    this.contextElement = byId('generatePatternContext');
    this.warningElement = byId('generatePatternWarning');
    this.confirmButton = byId('confirmGeneratePatternBtn');
    this.cancelButton = byId('cancelGeneratePatternBtn');
    this.closeButton = byId('closeGeneratePatternBtn');
    this.onGenerate = null;
    this._boundKeydown = event => this.handleKeydown(event);

    this.closeButton.addEventListener('click', () => this.close());
    this.cancelButton.addEventListener('click', () => this.close());
    this.confirmButton.addEventListener('click', () => this.submit());
    this.randomizeButton.addEventListener('click', () => {
      this.seedInput.value = createRandomSeed();
      this.seedInput.focus();
    });
    this.seedInput.addEventListener('input', () => {
      const normalized = normalizeGeneratorSeed(this.seedInput.value);
      if (this.seedInput.value !== normalized) this.seedInput.value = normalized;
    });
    this.seedInput.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.submit();
      }
    });
    this.modal.addEventListener('click', event => {
      if (event.target === this.modal) this.close();
    });
  }

  open({ defaults = {}, context = {}, onGenerate }) {
    this.onGenerate = onGenerate;
    this.titleElement.textContent = 'Generate Pattern';
    this.populateSelect(this.styleSelect, GENERATOR_STYLES, defaults.style || 'rock_pop');
    this.populateSelect(this.densitySelect, GENERATOR_DENSITIES, defaults.density || 'medium');
    this.seedInput.value = normalizeGeneratorSeed(defaults.seed || '') || createRandomSeed();

    const bpm = Number(context.bpm) || 120;
    const timeSignature = String(context.timeSignature || '4/4');
    const swing = Number(context.swing) || 0;
    const humanize = Number(context.humanize) || 0;
    const knownInstrumentCount = Number(context.knownInstrumentCount) || 0;
    const unknownSampleCount = Number(context.unknownSampleCount) || 0;

    this.contextElement.textContent = `Context: ${bpm} BPM, ${timeSignature}, swing ${swing}%, humanize ${humanize}% (inherited from active pattern).`;

    const warnings = [];
    if (unknownSampleCount > 0) {
      warnings.push(`${unknownSampleCount} unknown sample track${unknownSampleCount === 1 ? '' : 's'} will be left empty.`);
    }
    if (knownInstrumentCount === 0) {
      warnings.push('No known instrument tracks are available. Add or show synth instrument tracks to generate a pattern.');
    }
    this.warningElement.hidden = warnings.length === 0;
    this.warningElement.textContent = warnings.join(' ');
    this.confirmButton.disabled = knownInstrumentCount === 0;

    this.modal.classList.add('open');
    document.addEventListener('keydown', this._boundKeydown);
    setTimeout(() => {
      this.styleSelect.focus();
    }, 30);
  }

  populateSelect(select, options, selectedValue) {
    select.replaceChildren();
    for (const optionDef of options) {
      const option = document.createElement('option');
      option.value = optionDef.id;
      option.textContent = optionDef.label;
      if (optionDef.id === selectedValue) option.selected = true;
      select.appendChild(option);
    }
  }

  handleKeydown(event) {
    if (!this.modal.classList.contains('open')) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      this.close();
      return;
    }
    if (event.key === 'Tab') {
      this.trapFocus(event);
    }
  }

  trapFocus(event) {
    const focusable = this.getFocusableElements();
    if (focusable.length === 0) {
      event.preventDefault();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (event.shiftKey) {
      if (active === first || !this.modal.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  getFocusableElements() {
    return Array.from(
      this.modal.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'),
    ).filter(element => !element.disabled && !element.hidden && element.offsetParent !== null);
  }

  submit() {
    if (this.confirmButton.disabled) return;
    const style = this.styleSelect.value;
    const density = this.densitySelect.value;
    const seed = normalizeGeneratorSeed(this.seedInput.value) || createRandomSeed();
    this.seedInput.value = seed;
    const callback = this.onGenerate;
    this.close();
    if (typeof callback === 'function') callback({ style, density, seed });
  }

  close() {
    this.modal.classList.remove('open');
    document.removeEventListener('keydown', this._boundKeydown);
    this.onGenerate = null;
  }
}
