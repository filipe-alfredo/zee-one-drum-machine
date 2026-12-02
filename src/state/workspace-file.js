/**
 * File-based workspace persistence built on the browser File System Access API.
 *
 * There is no localStorage auto-save. A workspace is only persisted after the
 * user saves it to a file (or opens an existing one). While a file handle is
 * active, mutations are written back to that same file, so repeated saves do
 * not create "workspace (2).json", "(3).json" etc.
 *
 * The last handle is kept in IndexedDB so the startup dialog can offer to
 * reopen it. Handles cannot be stored in localStorage. Browsers without the
 * picker API still get a plain JSON download; it can be imported again, but
 * there is no handle to write back to.
 *
 * Platform-specific IO is delegated to workspace storage backends.
 */

import { resolveWorkspaceBackend } from './workspace/storage-backends.js';

const WRITE_DELAY_MS = 120;

export class WorkspaceFileController {
  constructor({ state, toast, onStatus, onWorkspaceLoaded }) {
    this.state = state;
    this.toast = toast;
    this.onStatus = onStatus || (() => {});
    this.onWorkspaceLoaded = onWorkspaceLoaded || (() => {});
    this.handle = null;
    this.writeTimer = null;
    this.writing = false;
    this.writeQueued = false;
    this.autoSaveFailed = false;
  }

  get fileName() {
    return this.handle ? this.handle.name : null;
  }

  get backend() {
    return resolveWorkspaceBackend();
  }

  /** Info used by the startup dialog to enable the "Open Last" button. */
  async getLastInfo() {
    return this.backend.getLastInfo(this._context());
  }

  setHandle(handle) {
    this.handle = handle;
    this.autoSaveFailed = false;
    this.onStatus(handle ? `Saved: ${handle.name}` : 'No workspace file');
    this.backend.persistHandle(handle).catch(() => {});
  }

  clearHandle() {
    if (this.writeTimer) clearTimeout(this.writeTimer);
    this.writeTimer = null;
    this.handle = null;
    this.writeQueued = false;
    this.autoSaveFailed = false;
    this.onStatus('No workspace file');
  }

  /** Called by AppState.persist() after every mutation. */
  notifyChanged() {
    if (!this.handle || this.writeTimer) return;
    this.writeTimer = setTimeout(() => {
      this.writeTimer = null;
      this.flush();
    }, WRITE_DELAY_MS);
  }

  serialize() {
    return `${JSON.stringify(this.state.getExportData(), null, 2)}\n`;
  }

  async writeTo(handle) {
    if (!handle || typeof handle.createWritable !== 'function') {
      throw new Error('This browser cannot write to files.');
    }
    const backend = resolveWorkspaceBackend();
    const text = this.serialize();
    if (backend.kind === 'desktop' && handle.filePath) {
      await backend.write(handle, text);
      return;
    }
    const writable = await handle.createWritable();
    try {
      await writable.write(text);
    } catch (error) {
      if (typeof writable.abort === 'function') await writable.abort();
      throw error;
    }
    await writable.close();
  }

  /** Debounced writeback while a workspace file is open. */
  async flush() {
    if (!this.handle) return;
    if (this.writing) {
      this.writeQueued = true;
      return;
    }

    this.writing = true;
    try {
      await this.writeTo(this.handle);
      this.autoSaveFailed = false;
      this.onStatus(`Auto-Saved: ${this.handle.name}`);
    } catch (error) {
      // A revoked permission or blocked file can fail on every mutation. Tell
      // the user once and keep retrying silently until a write succeeds.
      if (!this.autoSaveFailed) {
        this.toast.show(`Could not auto-save: ${error.message}. Use Save As to retry.`);
        this.autoSaveFailed = true;
      }
    } finally {
      this.writing = false;
      if (this.writeQueued) {
        this.writeQueued = false;
        this.flush();
      }
    }
  }

  /** Save to the open file, or pick a file on the first save. */
  async save(options = {}) {
    return this.backend.save(this._context(), options);
  }

  async loadFrom(handle) {
    const file = await handle.getFile();
    const data = JSON.parse(await file.text());
    if (!this.state.importWorkspace(data)) {
      this.toast.show('Invalid ZeeOne Workspace file');
      return false;
    }
    await this.onWorkspaceLoaded();
    return true;
  }

  /** Open a workspace and keep its handle/path for future writes. */
  async open() {
    return this.backend.open(this._context());
  }

  /**
   * Reopen the last workspace. Electron reads the native path remembered by
   * the main process; browsers reuse the IndexedDB handle after asking for
   * permission from this click gesture.
   */
  async openLast() {
    return this.backend.openLast(this._context());
  }

  /** Fallback for browsers without the picker API: import without a handle. */
  async openFile(file) {
    try {
      const data = JSON.parse(await file.text());
      this.clearHandle();
      if (!this.state.importWorkspace(data)) {
        this.toast.show('Invalid ZeeOne Workspace file');
        return false;
      }
      await this.onWorkspaceLoaded();
      this.toast.show('Workspace loaded (use Save As to enable auto-save)');
      return true;
    } catch (_) {
      this.toast.show('Invalid JSON workspace file');
      return false;
    }
  }

  _context() {
    const controller = this;
    return {
      state: this.state,
      toast: this.toast,
      onStatus: this.onStatus,
      onWorkspaceLoaded: this.onWorkspaceLoaded,
      get handle() { return controller.handle; },
      serialize: () => controller.serialize(),
      writeTo: handle => controller.writeTo(handle),
      loadFrom: handle => controller.loadFrom(handle),
      setHandle: handle => controller.setHandle(handle),
      clearHandle: () => controller.clearHandle(),
    };
  }
}
