import { downloadBlob } from '../../utils/file-output.js';
import { isCapacitorNative, pickAndReadTextFile, saveTextFileNative } from '../../utils/capacitor-bridge.js';
import {
  baseName,
  createDesktopHandle,
  getDesktopApi,
  hasPickerApi,
  requestWritePermission,
} from './desktop-bridge.js';
import { readLastHandle, writeLastHandle } from './handle-store.js';

class DesktopBackend {
  get kind() { return 'desktop'; }

  canHandle() { return Boolean(getDesktopApi()); }

  async getLastInfo() {
    const desktop = getDesktopApi();
    const info = desktop ? await desktop.getLastWorkspace() : null;
    return info ? { name: info.name || baseName(info.filePath) } : null;
  }

  async persistHandle(handle) {
    const desktop = getDesktopApi();
    if (desktop && handle && handle.filePath) {
      await desktop.setLastWorkspace({ filePath: handle.filePath }).catch(() => {});
    }
  }

  async clearPersisted() {}

  async write(handle, text) {
    const desktop = getDesktopApi();
    await desktop.writeFile({
      filePath: handle.filePath,
      data: new TextEncoder().encode(text).buffer,
    });
  }

  async save(ctx, { saveAs = false } = {}) {
    const desktop = getDesktopApi();
    try {
      let handle = ctx.handle;
      if (!handle || saveAs) {
        const suggestedName = ctx.handle ? ctx.handle.name : 'zeeone_drum_workspace.json';
        const choice = await desktop.chooseSavePath({
          title: 'Save workspace',
          suggestedName,
          filters: [{ name: 'ZeeOne Workspace', extensions: ['json'] }],
        });
        if (!choice || choice.canceled) return false;
        handle = createDesktopHandle(desktop, choice);
      }
      if (!handle) return false;

      await ctx.writeTo(handle);
      ctx.setHandle(handle);
      ctx.toast.show(`Workspace saved: ${handle.name}`);
      return true;
    } catch (error) {
      if (error && error.name === 'AbortError') return false;
      ctx.toast.show(`Could not save workspace: ${error.message}`);
      return false;
    }
  }

  async open(ctx) {
    const desktop = getDesktopApi();
    try {
      const choice = await desktop.chooseOpenPath({
        title: 'Open workspace',
        filters: [{ name: 'ZeeOne Workspace', extensions: ['json'] }],
      });
      if (!choice || choice.canceled) return false;
      const handle = createDesktopHandle(desktop, choice);
      if (!handle) return false;

      ctx.clearHandle();
      if (!await ctx.loadFrom(handle)) return false;
      ctx.setHandle(handle);
      ctx.toast.show(`Workspace loaded: ${handle.name}`);
      return true;
    } catch (error) {
      ctx.toast.show(`Could not open workspace: ${error.message}`);
      return false;
    }
  }

  async openLast(ctx) {
    const desktop = getDesktopApi();
    try {
      const info = await desktop.getLastWorkspace();
      if (!info || !info.filePath) {
        ctx.toast.show('No recent workspace to open');
        return false;
      }
      const handle = createDesktopHandle(desktop, info);

      ctx.clearHandle();
      if (!await ctx.loadFrom(handle)) return false;
      ctx.setHandle(handle);
      ctx.toast.show(`Workspace loaded: ${handle.name}`);
      return true;
    } catch (error) {
      ctx.toast.show(`Could not open last workspace: ${error.message}`);
      return false;
    }
  }
}

class CapacitorBackend {
  get kind() { return 'capacitor'; }

  canHandle() { return !getDesktopApi() && isCapacitorNative(); }

  async getLastInfo() { return null; }

  async persistHandle() {}

  async clearPersisted() {}

  async write() {
    throw new Error('Capacitor workspace backend does not support direct handle writes.');
  }

  async save(ctx) {
    const name = (ctx.handle && ctx.handle.name) || 'zeeone_drum_workspace.json';
    try {
      await saveTextFileNative({ fileName: name, text: ctx.serialize(), mimeType: 'application/json' });
      ctx.toast.show(`Workspace exported: ${name} (auto-save no mesmo arquivo indisponível no mobile)`);
      return true;
    } catch (error) {
      const blob = new Blob([ctx.serialize()], { type: 'application/json' });
      if (downloadBlob(blob, name)) {
        ctx.toast.show(`Workspace downloaded: ${name}`);
        return true;
      }
      ctx.toast.show(`Could not save workspace: ${error.message}`);
      return false;
    }
  }

  async open(ctx) {
    try {
      const picked = await pickAndReadTextFile({ accept: ['application/json', '.json'] });
      if (!picked) return false;
      const data = JSON.parse(picked.text);
      ctx.clearHandle();
      if (!ctx.state.importWorkspace(data)) {
        ctx.toast.show('Invalid ZeeOne Workspace file');
        return false;
      }
      await ctx.onWorkspaceLoaded();
      ctx.toast.show(`Workspace loaded: ${picked.name} (use Save to export)`);
      return true;
    } catch (error) {
      ctx.toast.show(`Could not open workspace: ${error.message}`);
      return false;
    }
  }

  async openLast(ctx) {
    ctx.toast.show('Auto-reopen is not available on mobile yet. Use Open Workspace.');
    return false;
  }
}

class BrowserBackend {
  get kind() { return 'browser'; }

  canHandle() { return !getDesktopApi() && !isCapacitorNative(); }

  async getLastInfo() {
    const handle = await readLastHandle();
    return handle ? { name: handle.name || 'workspace.json' } : null;
  }

  async persistHandle(handle) {
    if (handle) await writeLastHandle(handle).catch(() => {});
  }

  async clearPersisted() {}

  async write(handle, text) {
    const writable = await handle.createWritable();
    try {
      await writable.write(text);
    } catch (error) {
      if (typeof writable.abort === 'function') await writable.abort();
      throw error;
    }
    await writable.close();
  }

  async save(ctx, { saveAs = false } = {}) {
    if (!hasPickerApi()) {
      const name = (ctx.handle && ctx.handle.name) || 'zeeone_drum_workspace.json';
      const blob = new Blob([ctx.serialize()], { type: 'application/json' });
      if (!downloadBlob(blob, name)) {
        ctx.toast.show('This browser cannot download the workspace file.');
        return false;
      }
      ctx.toast.show(`Workspace downloaded: ${name} (open it to enable auto-save)`);
      return true;
    }

    try {
      let handle = ctx.handle;
      if (!handle || saveAs) {
        const suggestedName = ctx.handle ? ctx.handle.name : 'zeeone_drum_workspace.json';
        handle = await window.showSaveFilePicker({
          suggestedName,
          types: [{ description: 'ZeeOne Workspace', accept: { 'application/json': ['.json'] } }],
        });
      }
      if (!handle) return false;

      await ctx.writeTo(handle);
      ctx.setHandle(handle);
      ctx.toast.show(`Workspace saved: ${handle.name}`);
      return true;
    } catch (error) {
      if (error && error.name === 'AbortError') return false;
      ctx.toast.show(`Could not save workspace: ${error.message}`);
      return false;
    }
  }

  async open(ctx) {
    if (typeof window === 'undefined' || typeof window.showOpenFilePicker !== 'function') return false;

    try {
      const handles = await window.showOpenFilePicker({
        types: [{ description: 'ZeeOne Workspace', accept: { 'application/json': ['.json'] } }],
      });
      const handle = handles && handles[0];
      if (!handle) return false;

      ctx.clearHandle();
      if (!await ctx.loadFrom(handle)) return false;
      ctx.setHandle(handle);
      ctx.toast.show(`Workspace loaded: ${handle.name}`);
      return true;
    } catch (error) {
      if (error && error.name === 'AbortError') return false;
      ctx.toast.show(`Could not open workspace: ${error.message}`);
      return false;
    }
  }

  async openLast(ctx) {
    const handle = await readLastHandle();
    if (!handle || typeof handle.getFile !== 'function') {
      ctx.toast.show('No usable recent workspace to open');
      return false;
    }

    try {
      if (!await requestWritePermission(handle)) {
        ctx.toast.show('Permission denied for the last workspace');
        return false;
      }
      ctx.clearHandle();
      if (!await ctx.loadFrom(handle)) return false;
      ctx.setHandle(handle);
      ctx.toast.show(`Workspace loaded: ${handle.name}`);
      return true;
    } catch (error) {
      ctx.toast.show(`Could not open last workspace: ${error.message}`);
      return false;
    }
  }
}

const BACKENDS = [new DesktopBackend(), new CapacitorBackend(), new BrowserBackend()];

export function resolveWorkspaceBackend() {
  return BACKENDS.find(backend => backend.canHandle()) || BACKENDS[BACKENDS.length - 1];
}
