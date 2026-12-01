import { byId } from '../utils/dom.js';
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
