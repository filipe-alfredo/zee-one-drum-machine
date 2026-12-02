/**
 * Capacitor native bridge for WebView builds (Android/iOS).
 * Uses runtime globals (window.Capacitor / Plugins) to avoid bundler requirements.
 */

function getCapacitor() {
  return typeof window !== 'undefined' ? window.Capacitor : null;
}

export function isCapacitorNative() {
  const cap = getCapacitor();
  return Boolean(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
}

function getPlugin(name) {
  const cap = getCapacitor();
  return cap && cap.Plugins ? cap.Plugins[name] : null;
}

function getFilesystem() {
  return getPlugin('Filesystem');
}

function getShare() {
  return getPlugin('Share');
}

function getFilePicker() {
  return getPlugin('FilePicker');
}

async function blobToBase64(blob) {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export async function shareBlobFile({ blob, fileName, title, dialogTitle }) {
  const Filesystem = getFilesystem();
  const Share = getShare();
  if (!Filesystem || !Share) {
    throw new Error('Capacitor Filesystem/Share plugins are unavailable.');
  }

  const base64 = await blobToBase64(blob);
  const path = `exports/${Date.now()}-${fileName}`;
  await Filesystem.writeFile({
    path,
    data: base64,
    directory: 'CACHE',
    recursive: true,
  });
  const uriResult = await Filesystem.getUri({ path, directory: 'CACHE' });
  await Share.share({
    title: title || fileName,
    text: fileName,
    url: uriResult.uri,
    dialogTitle: dialogTitle || title || 'Share file',
  });
  return true;
}

export async function pickAndReadTextFile({ accept = ['application/json', '.json'] } = {}) {
  const FilePicker = getFilePicker();
  if (FilePicker && typeof FilePicker.pickFiles === 'function') {
    const result = await FilePicker.pickFiles({
      types: accept,
      limit: 1,
      readData: true,
    });
    const file = result && result.files && result.files[0];
    if (!file) return null;
    const name = file.name || 'workspace.json';
    if (file.data) {
      const text = decodeURIComponent(escape(atob(file.data)));
      return { name, text };
    }
    if (file.blob) {
      return { name, text: await file.blob.text() };
    }
    if (file.path) {
      const Filesystem = getFilesystem();
      if (Filesystem) {
        const read = await Filesystem.readFile({ path: file.path });
        const text = typeof read.data === 'string' ? decodeURIComponent(escape(atob(read.data))) : '';
        return { name, text };
      }
    }
    return null;
  }

  // Fallback to web file input
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept.join(',');
    input.onchange = async () => {
      const file = input.files && input.files[0];
      if (!file) { resolve(null); return; }
      resolve({ name: file.name, text: await file.text() });
    };
    input.click();
  });
}

export async function saveTextFileNative({ fileName, text, mimeType = 'application/json' }) {
  const blob = new Blob([text], { type: mimeType });
  return shareBlobFile({ blob, fileName, title: fileName, dialogTitle: 'Save workspace' });
}
