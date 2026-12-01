import { byId } from '../utils/dom.js';
/** Choice dialog behind the toolbar's first button (New). */
export class NewWorkspaceDialog {
  constructor({ onBlank, onDefaultKit }) {
    this.modal = byId('newWorkspaceModal');

    byId('btnNew').addEventListener('click', () => this.open());
    byId('optNewWorkspace').addEventListener('click', () => this.open());
    byId('closeNewWorkspaceBtn').addEventListener('click', () => this.close());
    byId('cancelNewWorkspaceBtn').addEventListener('click', () => this.close());
    byId('newBlankWorkspaceBtn').addEventListener('click', () => {
      this.close();
      onBlank();
    });
    byId('newDefaultKitBtn').addEventListener('click', () => {
      this.close();
      onDefaultKit();
    });
  }

  open() {
    this.modal.classList.add('open');
  }

  close() {
    this.modal.classList.remove('open');
  }
}
