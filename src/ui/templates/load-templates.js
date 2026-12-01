import { byId } from '../../utils/dom.js';
const TEMPLATE_FILES = [
  './core-modals.html',
  './workflow-modals.html',
  './peripheral-modals.html',
];

/**
 * Loads static HTML template fragments before UI modules query the DOM.
 * This keeps index.html smaller while preserving existing IDs/ARIA contracts.
 */
export async function loadUiTemplates() {
  const mount = byId('uiTemplatesMount') || byId('peripheralModalsMount');
  if (!mount) {
    throw new Error('Missing #uiTemplatesMount for UI modal templates.');
  }

  const fragments = await Promise.all(TEMPLATE_FILES.map(async file => {
    const url = new URL(file, import.meta.url);
    const response = await fetch(url, { cache: 'no-cache' });
    if (!response.ok) {
      throw new Error(`Failed to load UI template ${file} (${response.status} ${response.statusText})`);
    }
    return response.text();
  }));

  mount.innerHTML = fragments.join('\n');
}

// Backward-compatible alias for earlier P0 slice.
export const loadPeripheralTemplates = loadUiTemplates;
