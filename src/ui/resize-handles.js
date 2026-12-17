import { byId } from '../utils/dom.js';
/**
 * Pointer-driven panel resizing. Sizes are visual only: they change CSS
 * custom properties on <body> and are intentionally not written to the
 * workspace, just like the collapse buttons.
 */

const DEFAULTS = { sidebar: 315, loop: 176 };

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

export function installResizeHandles() {
  const sidebarSplitter = byId('sidebarSplitter');
  const loopSplitter = byId('loopSplitter');
  if (!sidebarSplitter || !loopSplitter) return () => {};

  const cleanups = [];

  function bind({ handle, name, axis, bodyClass, collapsedClass, min, max, invert = false, apply: setSize }) {
    let current = DEFAULTS[name];
    let active = null;
    const update = value => {
      current = clamp(value, min(), max());
      setSize(current);
    };

    const onPointerDown = event => {
      if (event.button !== 0 || document.body.classList.contains(collapsedClass)) return;
      event.preventDefault();
      active = {
        pointerId: event.pointerId,
        start: axis === 'x' ? event.clientX : event.clientY,
        size: current,
      };
      try { handle.setPointerCapture(event.pointerId); } catch {}
      document.body.classList.add(bodyClass);
    };

    const onPointerMove = event => {
      if (!active || event.pointerId !== active.pointerId) return;
      const position = axis === 'x' ? event.clientX : event.clientY;
      const delta = position - active.start;
      update(active.size + (invert ? -delta : delta));
    };

    const onPointerEnd = event => {
      if (!active || event.pointerId !== active.pointerId) return;
      active = null;
      document.body.classList.remove(bodyClass);
      try { if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId); } catch {}
    };

    const onDoubleClick = () => update(DEFAULTS[name]);

    const onKeyDown = event => {
      const decrease = axis === 'x' ? 'ArrowLeft' : (invert ? 'ArrowDown' : 'ArrowUp');
      const increase = axis === 'x' ? 'ArrowRight' : (invert ? 'ArrowUp' : 'ArrowDown');
      if (event.key !== decrease && event.key !== increase && event.key !== 'Home') return;
      event.preventDefault();
      if (event.key === 'Home') {
        update(DEFAULTS[name]);
        return;
      }
      const step = event.shiftKey ? 40 : 10;
      update(current + (event.key === increase ? step : -step));
    };

    handle.addEventListener('pointerdown', onPointerDown);
    handle.addEventListener('pointermove', onPointerMove);
    handle.addEventListener('pointerup', onPointerEnd);
    handle.addEventListener('pointercancel', onPointerEnd);
    handle.addEventListener('dblclick', onDoubleClick);
    handle.addEventListener('keydown', onKeyDown);
    cleanups.push(() => {
      handle.removeEventListener('pointerdown', onPointerDown);
      handle.removeEventListener('pointermove', onPointerMove);
      handle.removeEventListener('pointerup', onPointerEnd);
      handle.removeEventListener('pointercancel', onPointerEnd);
      handle.removeEventListener('dblclick', onDoubleClick);
      handle.removeEventListener('keydown', onKeyDown);
      document.body.classList.remove(bodyClass);
    });
  }

  bind({
    handle: sidebarSplitter,
    name: 'sidebar',
    axis: 'x',
    bodyClass: 'resizing-sidebar',
    collapsedClass: 'sidebar-collapsed',
    min: () => 245,
    max: () => Math.max(245, Math.min(600, window.innerWidth - 420)),
    apply: value => {
      document.body.style.setProperty('--sidebar-width', `${Math.round(value)}px`);
      sidebarSplitter.setAttribute('aria-valuenow', String(Math.round(value)));
    },
  });

  bind({
    handle: loopSplitter,
    name: 'loop',
    axis: 'y',
    bodyClass: 'resizing-loop',
    collapsedClass: 'loop-collapsed',
    invert: true,
    min: () => 120,
    max: () => Math.max(150, Math.min(440, window.innerHeight - 280)),
    apply: value => {
      document.body.style.setProperty('--loop-height', `${Math.round(value)}px`);
      loopSplitter.setAttribute('aria-valuenow', String(Math.round(value)));
    },
  });

  return () => {
    for (const cleanup of cleanups) cleanup();
  };
}

/**
 * Resizes the shared track-name column in the Drum Grid. The handles live in
 * dynamically rebuilt rows, so events are delegated from the matrix instead of
 * bound once. Like the panel splitters, the size is visual only.
 */
export function installTrackNameResize() {
  const matrix = byId('sequencerMatrix');
  if (!matrix) return () => {};

  const defaultWidth = () => window.innerWidth <= 860 ? 280 : 320;
  const minWidth = () => window.innerWidth <= 640 ? 140 : 180;
  const maxWidth = () => {
    const vw = window.innerWidth;
    if (vw <= 640) return Math.max(minWidth(), vw - 96);
    return Math.max(defaultWidth(), Math.min(520, vw - 420));
  };
  let current = null;
  let active = null;

  const update = value => {
    current = clamp(value, minWidth(), maxWidth());
    document.body.style.setProperty('--track-header-width', `${Math.round(current)}px`);
    for (const handle of matrix.querySelectorAll('.track-name-resizer')) {
      handle.setAttribute('aria-valuenow', String(Math.round(current)));
    }
  };

  /** Widens the column just enough to show every currently rendered name. */
  const fitTrackNames = () => {
    const headers = [...matrix.querySelectorAll('.track-header')];
    if (headers.length === 0) return;
    let needed = current ?? defaultWidth();
    for (const header of headers) {
      const wrap = header.querySelector('.track-name-wrap');
      const name = wrap?.lastElementChild;
      if (!wrap || !name) continue;
      const overflow = name.getBoundingClientRect().right - wrap.getBoundingClientRect().right;
      if (overflow > 0) {
        needed = Math.max(needed, Math.round(header.getBoundingClientRect().width + overflow + 8));
      }
    }
    update(needed);
  };

  const handleFrom = event => event.target.closest?.('.track-name-resizer');

  const clearTouchHold = state => {
    if (state?.holdTimer) {
      clearTimeout(state.holdTimer);
      state.holdTimer = null;
    }
  };

  const beginResize = state => {
    clearTouchHold(state);
    state.resizing = true;
    state.size = current ?? defaultWidth();
    document.body.classList.add('resizing-track-name');
  };

  const onPointerDown = event => {
    const handle = handleFrom(event);
    if (!handle || event.button !== 0) return;
    if (event.pointerType === 'touch') {
      // Touch: quick tap = fit, hold then drag = resize, quick drag = manual scroll.
      // touch-action:none on handle prevents browser from hijacking the gesture.
      handle.style.touchAction = 'none';
      try { handle.setPointerCapture(event.pointerId); } catch {}
      active = {
        pointerId: event.pointerId,
        start: event.clientX,
        lastX: event.clientX,
        size: current ?? defaultWidth(),
        handle,
        moved: false,
        scrollIntent: false,
        touch: true,
        resizing: false,
        holdTimer: null,
        viewport: byId('matrixViewport'),
      };
      active.holdTimer = setTimeout(() => {
        if (!active || active.pointerId !== event.pointerId || active.scrollIntent) return;
        beginResize(active);
      }, 280);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    active = {
      pointerId: event.pointerId,
      start: event.clientX,
      size: current ?? defaultWidth(),
      handle,
      moved: false,
    };
    try { handle.setPointerCapture(event.pointerId); } catch {}
    document.body.classList.add('resizing-track-name');
  };

  const onPointerMove = event => {
    if (!active || event.pointerId !== active.pointerId) return;
    const delta = event.clientX - active.start;
    if (Math.abs(delta) > 8) active.moved = true;
    if (Math.abs(delta) > 18) active.scrollIntent = true;
    if (active.touch && !active.resizing) {
      if (active.scrollIntent) {
        clearTouchHold(active);
        // Manual horizontal scroll so the gesture isn't lost.
        const dx = event.clientX - active.lastX;
        if (active.viewport) active.viewport.scrollLeft -= dx;
        active.lastX = event.clientX;
      }
      return;
    }
    if (active.touch) event.preventDefault();
    update(active.size + delta);
  };

  const onPointerEnd = event => {
    if (!active || event.pointerId !== active.pointerId) return;
    const { handle, moved, touch, resizing } = active;
    clearTouchHold(active);
    active = null;
    if (touch) handle.style.touchAction = '';
    if (resizing || !touch) {
      document.body.classList.remove('resizing-track-name');
    }
    try { if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId); } catch {}
    if (event.type === 'pointerup' && !moved) fitTrackNames();
  };

  const onDoubleClick = event => {
    if (handleFrom(event)) update(defaultWidth());
  };

  const onKeyDown = event => {
    if (!handleFrom(event) || !['ArrowLeft', 'ArrowRight', 'Home', 'Enter'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Home') {
      update(defaultWidth());
      return;
    }
    if (event.key === 'Enter') {
      fitTrackNames();
      return;
    }
    const step = event.shiftKey ? 40 : 10;
    update((current ?? defaultWidth()) + (event.key === 'ArrowRight' ? step : -step));
  };

  const onDragStart = event => {
    if (!handleFrom(event)) return;
    event.preventDefault();
    event.stopPropagation();
  };

  const onClick = event => {
    if (handleFrom(event)) event.stopPropagation();
  };

  matrix.addEventListener('pointerdown', onPointerDown);
  matrix.addEventListener('pointermove', onPointerMove);
  matrix.addEventListener('pointerup', onPointerEnd);
  matrix.addEventListener('pointercancel', onPointerEnd);
  matrix.addEventListener('dblclick', onDoubleClick);
  matrix.addEventListener('keydown', onKeyDown);
  matrix.addEventListener('dragstart', onDragStart);
  matrix.addEventListener('click', onClick, true);

  return () => {
    matrix.removeEventListener('pointerdown', onPointerDown);
    matrix.removeEventListener('pointermove', onPointerMove);
    matrix.removeEventListener('pointerup', onPointerEnd);
    matrix.removeEventListener('pointercancel', onPointerEnd);
    matrix.removeEventListener('dblclick', onDoubleClick);
    matrix.removeEventListener('keydown', onKeyDown);
    matrix.removeEventListener('dragstart', onDragStart);
    matrix.removeEventListener('click', onClick, true);
    document.body.classList.remove('resizing-track-name');
  };
}

/**
 * Resizes the pattern-name column in the Loop Arrangement. Handles live inside
 * rows that are rebuilt on every render, so events are delegated from the loop
 * grid viewport. Default mode is auto-fit (widest visible row name, clamped);
 * a manual drag switches to manual mode until fit/reset. Visual only (CSS var).
 */
export function installLoopLabelResize({ gridEl = byId('loopGrid') } = {}) {
  if (!gridEl) return { refit: () => {}, cleanup: () => {} };

  const isMobile = () => window.innerWidth <= 640;
  const minWidth = () => (isMobile() ? 120 : 180);
  const defaultWidth = () => (isMobile() ? 120 : 236);
  const maxWidth = () => {
    const vw = window.innerWidth;
    // Mobile details column scrolls (index is a separate 28px sticky column), so
    // reserve index + a small visible-steps floor when clamping the details width.
    if (isMobile()) return Math.min(220, Math.floor(vw - 32 - 28 - 96));
    return Math.max(minWidth(), Math.min(420, vw - 420));
  };

  let mode = 'auto'; // 'auto' | 'manual'
  let current = null;
  let active = null;

  const syncAria = () => {
    const value = String(Math.round(current ?? defaultWidth()));
    for (const handle of gridEl.querySelectorAll('.loop-label-resizer')) {
      handle.setAttribute('aria-valuenow', value);
      handle.setAttribute('aria-valuemin', String(minWidth()));
      handle.setAttribute('aria-valuemax', String(maxWidth()));
    }
  };

  const applyWidth = (value, { manual = false } = {}) => {
    if (manual) mode = 'manual';
    current = clamp(value, minWidth(), maxWidth());
    document.body.style.setProperty('--loop-label-width', `${Math.round(current)}px`);
    syncAria();
  };

  const measureNeeded = () => {
    const names = [...gridEl.querySelectorAll('.loop-row-name')];
    if (names.length === 0) return defaultWidth();
    let needed = minWidth();
    for (const name of names) {
      const label = name.closest('.loop-row-label');
      if (!label) continue;
      // Overhead = fixed chrome (index, gaps, padding, signature/bpm/remove, handle).
      // scrollWidth gives the full name width even when ellipsized.
      const overhead = label.getBoundingClientRect().width - name.getBoundingClientRect().width;
      needed = Math.max(needed, Math.ceil(overhead + name.scrollWidth + 8));
    }
    return clamp(needed, minWidth(), maxWidth());
  };

  const refit = () => {
    if (mode === 'auto') {
      current = measureNeeded();
    } else {
      current = clamp(current ?? defaultWidth(), minWidth(), maxWidth());
    }
    document.body.style.setProperty('--loop-label-width', `${Math.round(current)}px`);
    syncAria();
  };

  const fitAuto = () => {
    mode = 'auto';
    refit();
  };

  const handleFrom = event => event.target.closest?.('.loop-label-resizer');

  const clearTouchHold = state => {
    if (state?.holdTimer) {
      clearTimeout(state.holdTimer);
      state.holdTimer = null;
    }
  };

  const beginResize = state => {
    clearTouchHold(state);
    state.resizing = true;
    state.size = current ?? defaultWidth();
    document.body.classList.add('resizing-loop-label');
  };

  const onPointerDown = event => {
    const handle = handleFrom(event);
    if (!handle || event.button !== 0) return;
    if (event.pointerType === 'touch') {
      // Touch: quick tap = fit/auto, hold then drag = resize, quick drag = scroll.
      // touch-action:none only during the gesture so normal scroll still works.
      handle.style.touchAction = 'none';
      try { handle.setPointerCapture(event.pointerId); } catch {}
      active = {
        pointerId: event.pointerId,
        start: event.clientX,
        lastX: event.clientX,
        size: current ?? defaultWidth(),
        handle,
        moved: false,
        scrollIntent: false,
        touch: true,
        resizing: false,
        holdTimer: null,
        viewport: gridEl,
      };
      active.holdTimer = setTimeout(() => {
        if (!active || active.pointerId !== event.pointerId || active.scrollIntent) return;
        beginResize(active);
      }, 280);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    active = {
      pointerId: event.pointerId,
      start: event.clientX,
      size: current ?? defaultWidth(),
      handle,
      moved: false,
      touch: false,
      resizing: true,
    };
    try { handle.setPointerCapture(event.pointerId); } catch {}
    document.body.classList.add('resizing-loop-label');
  };

  const onPointerMove = event => {
    if (!active || event.pointerId !== active.pointerId) return;
    const delta = event.clientX - active.start;
    if (Math.abs(delta) > 8) active.moved = true;
    if (Math.abs(delta) > 18) active.scrollIntent = true;
    if (active.touch && !active.resizing) {
      if (active.scrollIntent) {
        clearTouchHold(active);
        // Manual horizontal scroll so the gesture isn't lost to the hold.
        const dx = event.clientX - active.lastX;
        active.viewport.scrollLeft -= dx;
        active.lastX = event.clientX;
      }
      return;
    }
    if (active.touch) event.preventDefault();
    applyWidth(active.size + delta, { manual: true });
  };

  const onPointerEnd = event => {
    if (!active || event.pointerId !== active.pointerId) return;
    const { handle, moved, touch, resizing } = active;
    clearTouchHold(active);
    active = null;
    if (touch) handle.style.touchAction = '';
    if (resizing || !touch) {
      document.body.classList.remove('resizing-loop-label');
    }
    try { if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId); } catch {}
    if (event.type === 'pointerup' && !moved) fitAuto();
  };

  const onDoubleClick = event => {
    if (!handleFrom(event)) return;
    event.preventDefault();
    fitAuto();
  };

  const onKeyDown = event => {
    if (!handleFrom(event) || !['ArrowLeft', 'ArrowRight', 'Home', 'Enter'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Home' || event.key === 'Enter') {
      fitAuto();
      return;
    }
    const step = event.shiftKey ? 40 : 10;
    applyWidth((current ?? defaultWidth()) + (event.key === 'ArrowRight' ? step : -step), { manual: true });
  };

  const onDragStart = event => {
    if (!handleFrom(event)) return;
    event.preventDefault();
    event.stopPropagation();
  };

  const onClick = event => {
    if (handleFrom(event)) event.stopPropagation();
  };

  const onWindowResize = () => {
    // Re-clamp/re-measure on viewport changes (mobile/desktop/orientation).
    // Auto mode re-measures; manual mode is only re-clamped.
    refit();
  };

  gridEl.addEventListener('pointerdown', onPointerDown);
  gridEl.addEventListener('pointermove', onPointerMove);
  gridEl.addEventListener('pointerup', onPointerEnd);
  gridEl.addEventListener('pointercancel', onPointerEnd);
  gridEl.addEventListener('dblclick', onDoubleClick);
  gridEl.addEventListener('keydown', onKeyDown);
  gridEl.addEventListener('dragstart', onDragStart);
  gridEl.addEventListener('click', onClick, true);
  window.addEventListener('resize', onWindowResize);

  // Initial fit (defaults to auto).
  refit();

  return {
    refit,
    cleanup() {
      gridEl.removeEventListener('pointerdown', onPointerDown);
      gridEl.removeEventListener('pointermove', onPointerMove);
      gridEl.removeEventListener('pointerup', onPointerEnd);
      gridEl.removeEventListener('pointercancel', onPointerEnd);
      gridEl.removeEventListener('dblclick', onDoubleClick);
      gridEl.removeEventListener('keydown', onKeyDown);
      gridEl.removeEventListener('dragstart', onDragStart);
      gridEl.removeEventListener('click', onClick, true);
      window.removeEventListener('resize', onWindowResize);
      document.body.classList.remove('resizing-loop-label');
    },
  };
}
