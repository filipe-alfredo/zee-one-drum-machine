/**
 * Copies text using the modern Clipboard API, with a legacy fallback for
 * browsers that block it (for example pages opened from file:// or iframes).
 * Both paths are wrapped in try/catch so callers never see a thrown error.
 */
export async function copyText(text, dependencies = {}) {
  const value = String(text ?? '');
  const navigatorRef = dependencies.navigator
    ?? (typeof navigator !== 'undefined' ? navigator : null);
  const documentRef = dependencies.document
    ?? (typeof document !== 'undefined' ? document : null);

  if (navigatorRef && navigatorRef.clipboard
    && typeof navigatorRef.clipboard.writeText === 'function') {
    try {
      await navigatorRef.clipboard.writeText(value);
      return true;
    } catch (_) {
      // Fall through to the legacy path.
    }
  }

  if (!documentRef || typeof documentRef.createElement !== 'function') return false;

  let input = null;
  try {
    input = documentRef.createElement('textarea');
    input.value = value;
    input.setAttribute('readonly', '');
    input.style.position = 'fixed';
    input.style.top = '-9999px';
    input.style.left = '-9999px';

    const parent = documentRef.body || documentRef.documentElement;
    if (!parent || typeof parent.appendChild !== 'function') return false;
    parent.appendChild(input);
    input.select();

    return typeof documentRef.execCommand === 'function'
      ? Boolean(documentRef.execCommand('copy'))
      : false;
  } catch (_) {
    return false;
  } finally {
    if (input && typeof input.remove === 'function') input.remove();
    else if (input && input.parentNode && typeof input.parentNode.removeChild === 'function') {
      input.parentNode.removeChild(input);
    }
  }
}
