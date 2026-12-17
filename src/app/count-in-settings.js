/**
 * Global count-in toggle persistence (docs/COUNT-IN.md §2.3).
 * Lives in its own localStorage key, deliberately outside the workspace
 * model: it is not saved into, loaded from, or exported with workspaces.
 * Default OFF — a missing/unreadable key means disabled.
 */
export const COUNT_IN_STORAGE_KEY = 'zeeone.countIn.enabled';

function defaultStorage() {
  try {
    return globalThis.localStorage || null;
  } catch (_) {
    return null;
  }
}

export function loadCountInEnabled(storage = defaultStorage()) {
  if (!storage) return false;
  try {
    return storage.getItem(COUNT_IN_STORAGE_KEY) === 'true';
  } catch (_) {
    return false;
  }
}

export function saveCountInEnabled(enabled, storage = defaultStorage()) {
  if (!storage) return Boolean(enabled);
  try {
    storage.setItem(COUNT_IN_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch (_) {
    // Storage unavailable (private mode etc.): the toggle still applies
    // for this session via the caller's in-memory state.
  }
  return Boolean(enabled);
}
