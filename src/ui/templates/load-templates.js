/**
 * Loads static HTML template fragments before UI modules query the DOM.
 * This keeps index.html smaller while preserving existing IDs/ARIA contracts.
 */
export async function loadPeripheralTemplates() {
  const mount = document.getElementById('peripheralModalsMount');
  if (!mount) {
    throw new Error('Missing #peripheralModalsMount for peripheral modal templates.');
  }

  const url = new URL('./peripheral-modals.html', import.meta.url);
  const response = await fetch(url, { cache: 'no-cache' });
  if (!response.ok) {
    throw new Error(`Failed to load peripheral modal template (${response.status} ${response.statusText})`);
  }

  mount.innerHTML = await response.text();
}
