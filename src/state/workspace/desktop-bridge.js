const DESKTOP_METHODS = [
  'chooseSavePath', 'chooseOpenPath', 'readFile', 'writeFile',
  'getLastWorkspace', 'setLastWorkspace',
];

export function hasPickerApi() {
  return typeof window !== 'undefined' && typeof window.showSaveFilePicker === 'function';
}

/** Electron keeps workspace paths in the main process, not in origin-bound IDB. */
export function getDesktopApi() {
  if (typeof window === 'undefined' || !window.zeeoneDesktop) return null;
  const api = window.zeeoneDesktop;
  return DESKTOP_METHODS.every(name => typeof api[name] === 'function') ? api : null;
}

function baseName(filePath) {
  return String(filePath).split(/[\\/]/).pop() || 'workspace.json';
}

/** A FileSystemFileHandle-shaped adapter over the native save/open bridge. */
export function createDesktopHandle(api, info) {
  const filePath = info && info.filePath;
  if (!filePath) return null;

  return {
    name: (info && info.name) || baseName(filePath),
    filePath,
    async getFile() {
      const text = await api.readFile({ filePath });
      return { text: async () => text };
    },
    async createWritable() {
      let aborted = false;
      return {
        async write(data) {
          if (aborted) return;
          const text = typeof data === 'string' ? data : await data.text();
          await api.writeFile({
            filePath,
            data: new TextEncoder().encode(text).buffer,
          });
        },
        async close() {},
        async abort() { aborted = true; },
      };
    },
  };
}

export async function requestWritePermission(handle) {
  if (typeof handle.requestPermission !== 'function') return true;
  const result = await handle.requestPermission({ mode: 'readwrite' });
  return result === 'granted';
}

export { baseName };
