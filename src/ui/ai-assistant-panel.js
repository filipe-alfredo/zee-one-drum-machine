/**
 * AI assistant side menu (Phase 1) — FAB + fixed right side panel:
 * in-flow column inside `.workspace` on desktop (>=1025px), right-edge
 * drawer with backdrop on tablet/mobile (<=1024px), plus the mobile
 * preview peek bar. Single surface at a time.
 *
 * Talks to the sequencer only through injected callbacks (Fatia 1
 * AiPatternService surface) and to Ollama only through
 * AiAssistantController (no DOM in the controller, mockable in tests).
 * All user/model text is written with textContent — never innerHTML.
 */
import { createAiAssistantController } from '../app/ai-assistant-controller.js';
import { buildAiCandidateName } from '../app/ai-pattern-service.js';
import { createElement } from '../utils/dom.js';

export const AI_STYLE_CHIPS = Object.freeze([
  { label: 'House', prompt: 'house with four-on-the-floor kick and open hi-hat on the offbeat' },
  { label: 'Trap', prompt: 'trap with heavy 808s, triple hats and snare on the offbeat' },
  { label: 'Boom Bap', prompt: 'boom bap with dry kick, snare on 2 and 4 and swung hats' },
  { label: 'Techno', prompt: 'techno with four-on-the-floor kick, ride and minimal percussion' },
]);

const SPARKLES_SVG = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z"/><path d="M5 16l.7 1.8L7.5 18.5l-1.8.7L5 21l-.7-1.8L2.5 18.5l1.8-.7z"/></svg>';

const GEAR_SVG = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>';

const CUSTOM_MODEL_VALUE = '__custom__';

export const LOW_DENSITY_WARNING_COPY = 'The model returned a sparse pattern for an intense prompt. The preview was kept — apply only if you like it, or use the local generator.';

export const STALLED_ERROR_COPY = 'The model stopped responding. Try Prepare model again, or use the local generator.';
export const TIMEOUT_ERROR_COPY = STALLED_ERROR_COPY;

export const TRUNCATED_ERROR_COPY = 'The model ran out of output space before finishing the pattern. Try generating again, or use the local generator.';

export const VERBOSE_OUTPUT_ERROR_COPY = 'The model produced too much output before finishing the pattern. Try generating again — with thinking off, the model should close the JSON — or use the local generator.';

/** Truncation copy, with the received size when the validator reported it. */
export function formatTruncatedErrorCopy(receivedChars) {
  if (Number.isFinite(receivedChars) && receivedChars > 0) {
    return `The model ran out of output space before finishing the pattern (received ${Math.floor(receivedChars)} chars). Try generating again, or use the local generator.`;
  }
  return TRUNCATED_ERROR_COPY;
}

export const AI_PHASE_STATUS_COPY = Object.freeze({
  researching: 'Researching style…',
  planning: 'Planning pattern…',
  composing: 'Composing…',
  repairing: 'Repairing…',
  auditing: 'Auditing pattern…',
  revising: 'Revising pattern…',
});

/** Phase-aware generating status (planned pipeline); falls back to generic copy. */
export function formatPhaseStatus(phase, seconds, chars) {
  const label = AI_PHASE_STATUS_COPY[phase] || 'Generating candidate…';
  const safeSeconds = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const safeChars = Number.isFinite(chars) && chars > 0 ? Math.floor(chars) : 0;
  return safeChars > 0
    ? `${label} (${safeSeconds}s · ${safeChars} characters received)`
    : `${label} (${safeSeconds}s)`;
}

function truncatePhaseText(value, maxLength) {
  const clean = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLength) return clean;
  return `${clean.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

function presentPhaseValue(value) {
  return value !== undefined && value !== null && value !== '';
}

/**
 * Read-only text lines for the Style research section (via textContent by caller).
 * `webSources` (optional `[{ title }]` or title strings from the optional
 * Wikipedia lookup) appends a `Sources: …` line listing consulted titles.
 */
export function formatResearchBriefText(research, webSources) {
  const sourceTitles = (Array.isArray(webSources) ? webSources : [])
    .map(source => (typeof source === 'string' ? source : source && source.title))
    .filter(title => typeof title === 'string' && title.trim())
    .map(title => title.trim());
  if (!research || typeof research !== 'object' || !Object.keys(research).length) {
    return sourceTitles.length ? `Sources: ${sourceTitles.join(', ')}` : 'No usable style research.';
  }
  const lines = [];
  if (presentPhaseValue(research.genreInterpretation)) {
    lines.push(`Interpretation: ${truncatePhaseText(research.genreInterpretation, 120)}`);
  }
  if (research.bpmRange && typeof research.bpmRange === 'object') {
    const { min, max } = research.bpmRange;
    if (presentPhaseValue(min) && presentPhaseValue(max)) lines.push(`Suggested BPM range: ${min}–${max}`);
  }
  if (presentPhaseValue(research.grooveFeel)) lines.push(`Groove feel: ${truncatePhaseText(research.grooveFeel, 40)}`);
  if (presentPhaseValue(research.density) || presentPhaseValue(research.energy)) {
    lines.push(`Density / energy: ${presentPhaseValue(research.density) ? research.density : '—'} / ${presentPhaseValue(research.energy) ? research.energy : '—'}`);
  }
  if (presentPhaseValue(research.kickCharacter)) lines.push(`Kick: ${truncatePhaseText(research.kickCharacter, 80)}`);
  if (presentPhaseValue(research.snareCharacter)) lines.push(`Snare: ${truncatePhaseText(research.snareCharacter, 80)}`);
  if (presentPhaseValue(research.hatsCharacter)) lines.push(`Hats: ${truncatePhaseText(research.hatsCharacter, 80)}`);
  if (sourceTitles.length) lines.push(`Sources: ${sourceTitles.join(', ')}`);
  return lines.length ? lines.join('\n') : 'No usable style research.';
}

/** Read-only text lines for the Execution plan section (via textContent by caller). */
export function formatExecutionPlanText(plan) {
  if (!plan || typeof plan !== 'object' || !Object.keys(plan).length) {
    return 'No usable execution plan.';
  }
  const lines = [];
  const settings = [];
  if (presentPhaseValue(plan.bpm)) settings.push(`BPM ${plan.bpm}`);
  if (presentPhaseValue(plan.swing)) settings.push(`swing ${plan.swing}`);
  if (presentPhaseValue(plan.humanize)) settings.push(`humanize ${plan.humanize}`);
  if (settings.length) lines.push(`Proposed: ${settings.join(' · ')}`);
  const character = [];
  if (presentPhaseValue(plan.density)) character.push(`density ${plan.density}`);
  if (presentPhaseValue(plan.energy)) character.push(`energy ${plan.energy}`);
  if (presentPhaseValue(plan.grooveFeel)) character.push(`groove ${plan.grooveFeel}`);
  if (character.length) lines.push(character.join(' · '));
  if (presentPhaseValue(plan.kickStyle)) lines.push(`Kick style: ${plan.kickStyle}`);
  if (presentPhaseValue(plan.snareStyle)) lines.push(`Snare style: ${plan.snareStyle}`);
  if (presentPhaseValue(plan.hatStyle)) lines.push(`Hat style: ${plan.hatStyle}`);
  if (presentPhaseValue(plan.openHatStyle)) lines.push(`Open-hat style: ${plan.openHatStyle}`);
  if (presentPhaseValue(plan.fill) || (Array.isArray(plan.accents) && plan.accents.length)) {
    const accents = Array.isArray(plan.accents) && plan.accents.length ? plan.accents.join(', ') : 'none';
    lines.push(`Accents: ${accents} · Fill: ${presentPhaseValue(plan.fill) ? plan.fill : 'none'}`);
  }
  if (plan.targets && typeof plan.targets === 'object' && Object.keys(plan.targets).length) {
    const targets = Object.entries(plan.targets)
      .map(([role, hits]) => `${role} ${hits}`)
      .join(', ');
    lines.push(`Targets: ${targets}`);
  }
  if (presentPhaseValue(plan.rationale)) lines.push(`Rationale: ${truncatePhaseText(plan.rationale, 160)}`);
  return lines.length ? lines.join('\n') : 'No usable execution plan.';
}

const AUDIT_DECISION_COPY = Object.freeze({
  confidence_high: 'kept current',
  revised_accepted: 'revised accepted',
  audit_cycles_exhausted: 'stopped at cycle cap',
  revised_invalid: 'kept current',
  revised_worse: 'kept current',
  audit_invalid: 'kept current',
});

/** Decision label for one audit-trail entry (kept current / revised accepted / stopped at cycle cap). */
export function formatAuditDecision(entry) {
  const reason = entry && typeof entry.reason === 'string' ? entry.reason : '';
  if (AUDIT_DECISION_COPY[reason]) return AUDIT_DECISION_COPY[reason];
  if (reason.startsWith('audit_unavailable')) return 'kept current';
  if (entry && entry.accepted) return 'revised accepted';
  return 'kept current';
}

/** Read-only text lines for the Self-audit section (via textContent by caller). */
export function formatAuditTrailText(auditTrail) {
  if (!Array.isArray(auditTrail) || !auditTrail.length) {
    return 'No self-audit recorded.';
  }
  const lines = [];
  for (const entry of auditTrail) {
    if (!entry || typeof entry !== 'object') continue;
    const cycle = Number.isInteger(entry.cycle) && entry.cycle > 0 ? entry.cycle : lines.length + 1;
    const confidence = Number.isFinite(entry.confidence) ? `${Math.round(entry.confidence)}` : '—';
    lines.push(`Cycle ${cycle}: confidence ${confidence} · ${formatAuditDecision(entry)}`);
    const issues = Array.isArray(entry.issues)
      ? entry.issues.filter(issue => typeof issue === 'string' && issue.trim()).slice(0, 5)
      : [];
    if (issues.length) {
      lines.push(`Issues: ${issues.map(issue => truncatePhaseText(issue, 120)).join('; ')}`);
    }
  }
  return lines.length ? lines.join('\n') : 'No self-audit recorded.';
}
export const formatSelfAuditText = formatAuditTrailText;

/** Generating status: elapsed seconds plus streamed characters received so far. */
export function formatGeneratingStatus(seconds, chars) {
  const safeSeconds = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const safeChars = Number.isFinite(chars) && chars > 0 ? Math.floor(chars) : 0;
  return safeChars > 0
    ? `Generating candidate… (${safeSeconds}s · ${safeChars} characters received)`
    : `Generating candidate… (${safeSeconds}s)`;
}

/**
 * Whether an Enter keydown inside the assistant panel should trigger
 * Generate instead of its native behavior. Only plain Enter (no Shift —
 * Shift+Enter keeps the prompt textarea's new-line behavior) on a form
 * field (`input`/`select`/`textarea`) qualifies. Buttons, links and
 * `[role="button"]` elements (including content nested inside them) are
 * excluded so Enter keeps activating them natively. Pure (DOM-free apart
 * from the passed target shape) so the decision is unit-testable.
 */
export function shouldGenerateOnPanelEnter(event, target) {
  if (!event || event.key !== 'Enter' || event.shiftKey) return false;
  if (!target || typeof target !== 'object') return false;
  const tagName = typeof target.tagName === 'string' ? target.tagName.toUpperCase() : '';
  if (tagName === 'BUTTON' || tagName === 'A') return false;
  try {
    if (typeof target.closest === 'function'
      && target.closest('button, a, [role="button"]')) return false;
  } catch (_) {
    return false;
  }
  if (tagName === 'INPUT') {
    const type = typeof target.type === 'string' ? target.type.toLowerCase() : '';
    if (type === 'button' || type === 'submit' || type === 'reset' || type === 'image') return false;
  }
  return tagName === 'INPUT' || tagName === 'SELECT' || tagName === 'TEXTAREA';
}

export const AI_FAB_POSITION_KEY = 'zeeone.ai.fabPosition.v2';
export const AI_FAB_LEGACY_POSITION_KEY = 'zeeone.ai.fabPosition';
// Legacy floating-panel position key: cleared on load, never read again.
const AI_PANEL_LEGACY_POSITION_KEY = 'zeeone.ai.panelPosition';
export const FAB_SIZE_PX = 48;
export const FAB_DRAG_THRESHOLD_PX = 6;
const FAB_DEFAULT_MARGIN_PX = 8;

/** Parse a persisted FAB position (`{"x":n,"y":n}`, top-left px); null when invalid. */
export function parseFabPosition(raw) {
  if (raw == null) return null;
  let value = raw;
  if (typeof raw === 'string') {
    try { value = JSON.parse(raw); } catch (_) { return null; }
  }
  if (!value || typeof value !== 'object') return null;
  const x = Number(value.x);
  const y = Number(value.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y };
}

/**
 * Clamp a FAB top-left position inside the viewport, respecting per-side
 * margins. Pure (DOM-free) so drag clamping is unit-testable.
 */
export function clampFabPosition(position, viewport, size = FAB_SIZE_PX, margins = {}) {
  const parsed = position && typeof position === 'object'
    ? parseFabPosition(position)
    : null;
  const width = Number(viewport && viewport.width);
  const height = Number(viewport && viewport.height);
  if (!parsed || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null;
  }
  const edge = (key) => {
    // An explicitly supplied margin (including 0, used by the panel
    // anchor) wins; absent/invalid margins fall back to the safe default.
    if (margins && typeof margins === 'object' && Object.prototype.hasOwnProperty.call(margins, key)) {
      const value = Number(margins[key]);
      if (Number.isFinite(value) && value >= 0) return value;
    }
    return FAB_DEFAULT_MARGIN_PX;
  };
  const left = edge('left');
  const right = edge('right');
  const top = edge('top');
  const bottom = edge('bottom');
  const maxX = Math.max(left, width - size - right);
  const maxY = Math.max(top, height - size - bottom);
  return {
    x: Math.min(Math.max(parsed.x, left), maxX),
    y: Math.min(Math.max(parsed.y, top), maxY),
  };
}

export const FAB_PANEL_INSET_PX = 8;

export const FAB_ANCHOR_MARGINS = Object.freeze({ left: 0, right: 0, top: 0, bottom: 0 });

/**
 * Default (never dragged) FAB position: 8px inside the bottom-right corner
 * of the drum grid panel rect by default (so the FAB's right and bottom
 * edges sit FAB_PANEL_INSET_PX inside the panel's), clamped only to stay
 * inside the viewport in extreme cases (zero margins unless explicitly
 * supplied).
 * Pure (DOM-free) so the anchor math is unit-testable. Null when invalid.
 */
export function computeFabPanelAnchorPosition(panelRect, viewport, size = FAB_SIZE_PX, inset = FAB_PANEL_INSET_PX, margins = FAB_ANCHOR_MARGINS) {
  if (!panelRect || typeof panelRect !== 'object') return null;
  const right = Number(panelRect.right);
  const bottom = Number(panelRect.bottom);
  if (!Number.isFinite(right) || !Number.isFinite(bottom)) return null;
  const insetValue = Number(inset);
  const safeInset = Number.isFinite(insetValue) && insetValue >= 0 ? insetValue : FAB_PANEL_INSET_PX;
  const effectiveMargins = { ...FAB_ANCHOR_MARGINS };
  if (margins && typeof margins === 'object') {
    for (const side of ['left', 'right', 'top', 'bottom']) {
      const value = Number(margins[side]);
      if (Number.isFinite(value) && value >= 0) effectiveMargins[side] = value;
    }
  }
  return clampFabPosition(
    { x: right - safeInset - size, y: bottom - safeInset - size },
    viewport,
    size,
    effectiveMargins,
  );
}

function isMobileViewport() {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(max-width: 640px)').matches;
}

export class AiAssistantPanel {
  constructor({
    controller,
    getContext,
    createCandidate,
    startPreview,
    stopPreview,
    discardCandidate,
    applyCandidate,
    undoLastApply,
    canUndo,
    isPreviewActive,
    getPatternGroups,
    storage,
  } = {}) {
    this.controller = controller || createAiAssistantController();
    this.getContext = getContext || (() => null);
    this.createCandidate = createCandidate || (() => null);
    this.startPreview = startPreview || (async () => false);
    this.stopPreview = stopPreview || (() => {});
    this.discardCandidate = discardCandidate || (() => {});
    this.applyCandidate = applyCandidate || (() => null);
    this.undoLastApply = undoLastApply || (() => false);
    this.canUndo = canUndo || (() => false);
    this.isPreviewActive = isPreviewActive || (() => false);
    this.getPatternGroups = getPatternGroups || (() => ({ groups: [], activeGroupId: null }));
    this.fabStorage = storage === undefined ? defaultFabStorage() : storage;
    this.fabPosition = null;
    // Session-only: set by a completed FAB drag so the scheduled initial
    // anchor (layout settling right after load) cannot override a drag
    // made in the meantime. Never persisted — a viewport change (or a
    // reload, which rebuilds this object) always resets it.
    this.fabDraggedThisSession = false;
    this.fabDrag = null;
    this.suppressNextFabClick = false;
    this.backgroundPreloadKey = null;
    this.backgroundPreloading = false;
    this.warmedConfigKey = null;
    this.elapsedTimer = null;
    this.elapsedStartedAt = null;
    this.elapsedUpdate = null;

    this.openState = false;
    this.minimized = false;
    this.mode = 'new';
    this.candidate = null;
    this.candidateSource = null;
    this.generating = false;
    this.testing = false;
    this.preparing = false;
    this.generateAbort = null;
    this.testAbort = null;
    this.preloadAbort = null;
    this.modelCustomActive = false;
    this.modelsLoadedForUrl = null;
    this.removeArmed = false;

    this.buildDom();
    this.bindEvents();
    this.syncFromConfig();
    this.refreshPatternGroups();
    this.clearPersistedFabPositions();
    this.applyDefaultFabPosition();
    this.scheduleDefaultFabAnchor();
    this.updatePatternNamePlaceholder();
    this.setMode(this.mode);
  }

  buildDom() {
    // FAB (freely draggable by pointer; hidden while panel/peek is shown).
    this.fab = createElement('button', {
      className: 'ai-fab',
      attributes: {
        type: 'button',
        id: 'btnAiAssistant',
        'aria-label': 'Open AI assistant',
        'aria-expanded': 'false',
        'aria-controls': 'aiAssistantPanel',
      },
    });
    this.fab.innerHTML = SPARKLES_SVG;

    // Panel / bottom sheet.
    this.panel = createElement('section', {
      className: 'ai-panel',
      attributes: {
        id: 'aiAssistantPanel',
        role: 'region',
        'aria-label': 'AI assistant',
        'aria-labelledby': 'aiAssistantTitle',
      },
    });
    this.panel.hidden = true;
    this.syncBackdropVisibility();

    const header = createElement('div', { className: 'ai-panel-header' });
    this.panelHeader = header;
    const titleWrap = createElement('div', { className: 'ai-panel-title-wrap' });
    this.title = createElement('h2', { className: 'ai-panel-title', text: 'AI assistant', attributes: { id: 'aiAssistantTitle' } });
    titleWrap.append(this.title);
    this.settingsBtn = createElement('button', {
      className: 'ai-icon-btn ai-settings-btn',
      attributes: {
        type: 'button',
        id: 'btnAiSettings',
        'aria-label': 'Model configuration',
        'aria-expanded': 'false',
        'aria-controls': 'aiConfigDetails',
      },
    });
    this.settingsBtn.innerHTML = GEAR_SVG;
    this.closeBtn = createElement('button', {
      className: 'ai-icon-btn',
      text: '✕',
      attributes: { type: 'button', id: 'aiCloseBtn', 'aria-label': 'Minimize or close assistant' },
    });
    const headerActions = createElement('div', { className: 'ai-panel-header-actions' });
    headerActions.append(this.settingsBtn, this.closeBtn);
    header.append(titleWrap, headerActions);

    // Undo of a previous apply (accessible when reopening with a snapshot).
    this.undoBtn = createElement('button', {
      className: 'ai-btn ai-btn--ghost',
      text: 'Undo apply',
      attributes: { type: 'button', id: 'aiUndoBtn' },
    });
    this.undoBtn.hidden = true;

    // ---- Model configuration (hidden by default; gear button toggles) ----
    // Closed on every first open: the user only sees title/prompt/chips/mode/Generate
    // until they tap the gear in the header.
    this.configDetails = createElement('div', {
      className: 'ai-config',
      attributes: { id: 'aiConfigDetails' },
    });
    this.configDetails.hidden = true;
    this.configSection = this.configDetails;
    const configBody = createElement('div', { className: 'ai-config-body' });

    const urlLabel = createElement('label', { className: 'ai-field-label', text: 'Ollama URL', attributes: { for: 'aiBaseUrlInput' } });
    this.urlInput = createElement('input', {
      className: 'ai-input',
      attributes: {
        type: 'url',
        id: 'aiBaseUrlInput',
        placeholder: 'http://127.0.0.1:11434',
        autocomplete: 'off',
        spellcheck: 'false',
      },
    });
    const modelLabel = createElement('label', { className: 'ai-field-label', text: 'Model', attributes: { for: 'aiModelSelect' } });
    this.modelSelect = createElement('select', {
      className: 'ai-input ai-select',
      attributes: {
        id: 'aiModelSelect',
        autocomplete: 'off',
      },
    });
    // Manual fallback, revealed by the "Custom model…" option.
    this.modelCustomWrap = createElement('div', { className: 'ai-manual-wrap' });
    this.modelCustomWrap.hidden = true;
    const customLabel = createElement('label', {
      className: 'ai-field-label',
      text: 'Model name',
      attributes: { for: 'aiModelCustomInput' },
    });
    this.modelCustomInput = createElement('input', {
      className: 'ai-input',
      attributes: {
        type: 'text',
        id: 'aiModelCustomInput',
        placeholder: 'gemma3:1b',
        autocomplete: 'off',
        spellcheck: 'false',
      },
    });
    // Back-compat alias for the old free-text model field.
    this.modelInput = this.modelCustomInput;
    this.modelCustomWrap.append(customLabel, this.modelCustomInput);

    // Optional Wikipedia web research (off by default; persisted by the
    // controller under `zeeone.ai.webResearch`).
    this.webResearchWrap = createElement('div', { className: 'ai-check-row' });
    this.webResearchInput = createElement('input', {
      className: 'ai-checkbox',
      attributes: { type: 'checkbox', id: 'aiWebResearchInput' },
    });
    this.webResearchInput.checked = false;
    const webResearchLabel = createElement('label', {
      className: 'ai-check-label',
      text: 'Web research (Wikipedia)',
      attributes: { for: 'aiWebResearchInput' },
    });
    this.webResearchWrap.append(this.webResearchInput, webResearchLabel);
    this.webResearchNote = createElement('p', {
      className: 'ai-privacy',
      text: 'Fetches public Wikipedia summaries in this browser; no account or ZeeOne server involved.',
    });

    this.testBtn = createElement('button', {
      className: 'ai-btn ai-btn--secondary',
      text: 'Test connection',
      attributes: { type: 'button', id: 'aiTestConnectionBtn' },
    });
    this.prepareBtn = createElement('button', {
      className: 'ai-btn ai-btn--secondary',
      text: 'Prepare model',
      attributes: { type: 'button', id: 'aiPrepareModelBtn' },
    });
    const configActions = createElement('div', { className: 'ai-config-actions' });
    configActions.append(this.testBtn, this.prepareBtn);
    this.removeBtn = createElement('button', {
      className: 'ai-btn ai-btn--danger-ghost',
      text: 'Remove configuration',
      attributes: { type: 'button', id: 'aiRemoveConfigBtn' },
    });
    this.configStatus = createElement('p', {
      className: 'ai-config-status',
      attributes: { id: 'aiConfigStatus', 'aria-live': 'polite' },
    });
    this.configStatus.hidden = true;

    this.removeConfirm = createElement('div', { className: 'ai-remove-confirm', attributes: { id: 'aiRemoveConfirm' } });
    this.removeConfirm.hidden = true;
    const removeText = createElement('p', { text: 'Remove the URL and model saved on this device?' });
    const removeConfirmBtn = createElement('button', {
      className: 'ai-btn ai-btn--danger',
      text: 'Yes, remove',
      attributes: { type: 'button', id: 'aiRemoveConfirmBtn' },
    });
    const removeCancelBtn = createElement('button', {
      className: 'ai-btn ai-btn--secondary',
      text: 'Cancel',
      attributes: { type: 'button', id: 'aiRemoveCancelBtn' },
    });
    this.removeConfirmBtn = removeConfirmBtn;
    this.removeConfirm.append(removeText, removeConfirmBtn, removeCancelBtn);

    const privacy = createElement('p', {
      className: 'ai-privacy',
      text: 'Prompts are sent only to the endpoint configured on this device. Nothing is sent to ZeeOne servers.',
    });
    const preloadNote = createElement('p', {
      className: 'ai-privacy',
      text: '“Prepare model” only loads/warms the model (keep-alive 30m). Each generation still sends the full system prompt and payload — Ollama is stateless per request.',
    });
    configBody.append(
      urlLabel, this.urlInput,
      modelLabel, this.modelSelect, this.modelCustomWrap,
      this.webResearchWrap, this.webResearchNote,
      configActions, this.configStatus,
      this.removeBtn, this.removeConfirm,
      privacy, preloadNote,
    );
    this.configDetails.append(configBody);

    // ---- Prompt / chips / mode ----
    const promptLabel = createElement('label', { className: 'ai-field-label', text: 'Prompt', attributes: { for: 'aiPromptInput' } });
    this.promptInput = createElement('textarea', {
      className: 'ai-prompt',
      attributes: {
        id: 'aiPromptInput',
        rows: '3',
        placeholder: 'E.g. house with a four-on-the-floor kick… (Enter generates, Shift+Enter new line)',
      },
    });

    const chipsWrap = createElement('div', { className: 'ai-chips', attributes: { role: 'group', 'aria-label': 'Quick styles' } });
    this.chipButtons = AI_STYLE_CHIPS.map(chip => {
      const btn = createElement('button', {
        className: 'ai-chip',
        text: chip.label,
        attributes: { type: 'button', 'data-style': chip.label },
      });
      btn.addEventListener('click', () => {
        this.promptInput.value = chip.prompt;
        this.updatePatternNamePlaceholder();
        this.promptInput.focus();
      });
      chipsWrap.appendChild(btn);
      return btn;
    });

    const modeGroup = createElement('div', { className: 'ai-mode-group', attributes: { role: 'group', 'aria-label': 'Generation mode' } });
    this.modeNewBtn = createElement('button', {
      className: 'ai-mode-btn is-active',
      text: 'New',
      attributes: { type: 'button', id: 'aiModeNewBtn', 'aria-pressed': 'true' },
    });
    this.modeVariationBtn = createElement('button', {
      className: 'ai-mode-btn',
      text: 'Variation',
      attributes: { type: 'button', id: 'aiModeVariationBtn', 'aria-pressed': 'false' },
    });
    modeGroup.append(this.modeNewBtn, this.modeVariationBtn);

    // "New" target: destination group + pattern name. Only visible in new
    // mode; empty name falls back to the default `AI · <prompt>` name.
    this.newTargetWrap = createElement('div', {
      className: 'ai-new-target',
      attributes: { id: 'aiNewPatternFields' },
    });
    const groupLabel = createElement('label', { className: 'ai-field-label', text: 'Group', attributes: { for: 'aiPatternGroupSelect' } });
    this.groupSelect = createElement('select', {
      className: 'ai-input ai-select',
      attributes: { id: 'aiPatternGroupSelect', autocomplete: 'off' },
    });
    const nameLabel = createElement('label', { className: 'ai-field-label', text: 'Pattern name', attributes: { for: 'aiPatternNameInput' } });
    this.patternNameInput = createElement('input', {
      className: 'ai-input',
      attributes: {
        type: 'text',
        id: 'aiPatternNameInput',
        autocomplete: 'off',
        spellcheck: 'false',
        maxlength: '60',
      },
    });
    this.newTargetWrap.append(groupLabel, this.groupSelect, nameLabel, this.patternNameInput);

    this.generateBtn = createElement('button', {
      className: 'ai-btn ai-btn--primary ai-generate-btn',
      text: 'Generate',
      attributes: { type: 'button', id: 'aiGenerateBtn', 'aria-controls': 'aiPromptInput' },
    });

    // ---- Inline status / errors (prompt always preserved) ----
    this.errorEl = createElement('div', {
      className: 'ai-error',
      attributes: { id: 'aiError', role: 'alert' },
    });
    this.errorEl.hidden = true;
    this.localFallbackBtn = createElement('button', {
      className: 'ai-btn ai-btn--secondary',
      text: 'Use local generator',
      attributes: { type: 'button', id: 'aiLocalFallbackBtn' },
    });
    this.localFallbackBtn.hidden = true;
    this.statusEl = createElement('p', {
      className: 'ai-status',
      attributes: { id: 'aiStatus', 'aria-live': 'polite' },
    });
    this.statusEl.hidden = true;

    // ---- Preview actions (Fatia 1 candidate) ----
    this.previewSection = createElement('div', { className: 'ai-preview', attributes: { id: 'aiPreviewSection' } });
    this.previewSection.hidden = true;
    const previewTitle = createElement('p', { className: 'ai-preview-title', text: 'Candidate preview' });
    this.candidateSourceEl = createElement('p', { className: 'ai-candidate-source', attributes: { id: 'aiCandidateSource' } });
    const legend = createElement('p', {
      className: 'ai-preview-legend',
      text: 'Dashed = candidate not applied yet. The saved pattern does not change until you Apply.',
    });
    this.warningsEl = createElement('p', { className: 'ai-warnings', attributes: { id: 'aiWarnings' } });
    this.warningsEl.hidden = true;
    this.previewToggleBtn = createElement('button', {
      className: 'ai-btn ai-btn--secondary',
      text: 'Listen to preview',
      attributes: { type: 'button', id: 'aiPreviewToggleBtn' },
    });
    this.applyBtn = createElement('button', {
      className: 'ai-btn ai-btn--primary',
      text: 'Apply',
      attributes: { type: 'button', id: 'aiApplyBtn' },
    });
    this.discardBtn = createElement('button', {
      className: 'ai-btn ai-btn--secondary',
      text: 'Discard',
      attributes: { type: 'button', id: 'aiDiscardBtn' },
    });
    this.minimizeBtn = createElement('button', {
      className: 'ai-btn ai-btn--ghost',
      text: 'Minimize',
      attributes: { type: 'button', id: 'aiMinimizeBtn' },
    });
    this.regenerateBtn = createElement('button', {
      className: 'ai-btn ai-btn--ghost',
      text: 'Generate again',
      attributes: { type: 'button', id: 'aiRegenerateBtn' },
    });
    const previewActions = createElement('div', { className: 'ai-preview-actions' });
    previewActions.append(this.previewToggleBtn, this.applyBtn, this.discardBtn, this.minimizeBtn, this.regenerateBtn);
    this.previewSection.append(previewTitle, this.candidateSourceEl, legend, this.warningsEl, previewActions);

    // ---- Planned pipeline transparency (Research → Plan, read-only) ----
    this.researchDetails = createElement('details', {
      className: 'ai-phase-details',
      attributes: { id: 'aiResearchDetails' },
    });
    this.researchDetails.hidden = true;
    const researchSummary = createElement('summary', { className: 'ai-phase-summary', text: 'Style research' });
    this.researchBody = createElement('p', {
      className: 'ai-phase-body',
      attributes: { id: 'aiResearchBody' },
    });
    this.researchDetails.append(researchSummary, this.researchBody);

    this.planDetails = createElement('details', {
      className: 'ai-phase-details',
      attributes: { id: 'aiPlanDetails' },
    });
    this.planDetails.hidden = true;
    const planSummary = createElement('summary', { className: 'ai-phase-summary', text: 'Execution plan' });
    this.planBody = createElement('p', {
      className: 'ai-phase-body',
      attributes: { id: 'aiPlanBody' },
    });
    this.planDetails.append(planSummary, this.planBody);

    this.auditDetails = createElement('details', {
      className: 'ai-phase-details',
      attributes: { id: 'aiAuditDetails' },
    });
    this.auditDetails.hidden = true;
    const auditSummary = createElement('summary', { className: 'ai-phase-summary', text: 'Self-audit' });
    this.auditBody = createElement('p', {
      className: 'ai-phase-body',
      attributes: { id: 'aiAuditBody' },
    });
    this.auditDetails.append(auditSummary, this.auditBody);
    this.researchBrief = null;
    this.webSources = [];
    this.executionPlan = null;
    this.auditTrail = null;

    // Visually hidden live region for success announcements.
    this.liveEl = createElement('div', {
      className: 'ai-visually-hidden',
      attributes: { id: 'aiLive', 'aria-live': 'polite', role: 'status' },
    });

    this.panel.append(
      header,
      this.undoBtn,
      this.configDetails,
      promptLabel,
      this.promptInput,
      chipsWrap,
      modeGroup,
      this.newTargetWrap,
      this.generateBtn,
      this.errorEl,
      this.localFallbackBtn,
      this.statusEl,
      this.researchDetails,
      this.planDetails,
      this.auditDetails,
      this.previewSection,
      this.liveEl,
    );

    // ---- Mobile peek bar (preview state) ----
    this.peek = createElement('section', {
      className: 'ai-peek',
      attributes: { id: 'aiAssistantPeek', 'aria-label': 'AI candidate preview' },
    });
    this.peek.hidden = true;
    this.peekApplyBtn = createElement('button', {
      className: 'ai-btn ai-btn--primary ai-peek-apply',
      text: 'Apply',
      attributes: { type: 'button', id: 'aiPeekApplyBtn' },
    });
    this.peekDiscardBtn = createElement('button', {
      className: 'ai-btn ai-btn--secondary',
      text: 'Discard',
      attributes: { type: 'button', id: 'aiPeekDiscardBtn' },
    });
    this.peekDetailsBtn = createElement('button', {
      className: 'ai-btn ai-btn--ghost',
      text: 'Details',
      attributes: { type: 'button', id: 'aiPeekDetailsBtn' },
    });
    this.peek.append(this.peekApplyBtn, this.peekDiscardBtn, this.peekDetailsBtn);

    // Backdrop for the <=1024px drawer (CSS keeps it hidden on desktop even
    // while the in-flow panel is open). Clicking it closes/minimizes.
    this.backdrop = createElement('div', {
      className: 'ai-backdrop',
      attributes: { id: 'aiAssistantBackdrop', 'aria-hidden': 'true' },
    });
    this.backdrop.hidden = true;

    // The panel is a right-hand column inside `.workspace`, right after the
    // drum grid: on desktop it sits in flow (the grid shrinks beside it);
    // at <=1024px CSS turns the same node into a fixed right drawer.
    const workspace = typeof document !== 'undefined' && typeof document.querySelector === 'function'
      ? document.querySelector('.workspace')
      : null;
    const drumPanel = workspace && typeof workspace.querySelector === 'function'
      ? workspace.querySelector('.drum-panel')
      : null;
    if (workspace && drumPanel && typeof drumPanel.after === 'function') {
      drumPanel.after(this.panel);
    } else if (workspace && typeof workspace.appendChild === 'function') {
      workspace.appendChild(this.panel);
    } else {
      document.body.appendChild(this.panel);
    }
    document.body.append(this.fab, this.backdrop, this.peek);
  }

  bindEvents() {
    this.fab.addEventListener('click', () => {
      // A real drag (> threshold) suppresses the click that follows
      // pointerup; clean clicks and keyboard Enter/Space open normally.
      if (this.suppressNextFabClick) {
        this.suppressNextFabClick = false;
        return;
      }
      this.toggle();
    });
    this.fab.addEventListener('pointerdown', event => this.handleFabPointerDown(event));
    this.fab.addEventListener('pointermove', event => this.handleFabPointerMove(event));
    this.fab.addEventListener('pointerup', event => this.handleFabPointerEnd(event));
    this.fab.addEventListener('pointercancel', event => this.handleFabPointerEnd(event));
    this.backdrop.addEventListener('click', () => this.closeOrMinimizeToPeek());
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('resize', () => this.handleViewportChange());
      window.addEventListener('orientationchange', () => this.handleViewportChange());
    }
    this.closeBtn.addEventListener('click', () => this.closeOrMinimizeToPeek());
    this.modeNewBtn.addEventListener('click', () => this.setMode('new'));
    this.modeVariationBtn.addEventListener('click', () => this.setMode('variation'));
    this.generateBtn.addEventListener('click', () => {
      if (this.generating) this.cancelGeneration();
      else this.handleGenerate();
    });
    this.regenerateBtn.addEventListener('click', () => this.handleGenerate());
    this.localFallbackBtn.addEventListener('click', () => this.handleLocalFallback());
    this.promptInput.addEventListener('input', () => this.updatePatternNamePlaceholder());
    // Enter anywhere on a panel form field (prompt, URL, model, pattern
    // name, ...) generates; buttons/links keep their native Enter.
    this.panel.addEventListener('keydown', event => this.handlePanelEnter(event));
    this.previewToggleBtn.addEventListener('click', () => this.togglePreviewAudio());
    this.applyBtn.addEventListener('click', () => this.handleApply());
    this.discardBtn.addEventListener('click', () => this.handleDiscard());
    this.minimizeBtn.addEventListener('click', () => this.minimize());
    this.peekApplyBtn.addEventListener('click', () => this.handleApply());
    this.peekDiscardBtn.addEventListener('click', () => this.handleDiscard());
    this.peekDetailsBtn.addEventListener('click', () => this.expand());
    this.undoBtn.addEventListener('click', () => {
      if (this.undoLastApply()) {
        this.undoBtn.hidden = true;
        this.announce('Apply undone.');
      }
    });
    this.settingsBtn.addEventListener('click', () => this.toggleSettings());
    this.prepareBtn.addEventListener('click', () => {
      if (this.preparing) this.cancelPreload();
      else this.handlePrepareModel();
    });
    this.testBtn.addEventListener('click', () => {
      if (this.testing) this.cancelTest();
      else this.handleTestConnection();
    });
    this.removeBtn.addEventListener('click', () => {
      this.removeArmed = true;
      this.removeConfirm.hidden = false;
      this.removeConfirmBtn.focus();
    });
    this.removeConfirmBtn.addEventListener('click', () => this.handleRemoveConfig());
    byIdLocal(this.panel, 'aiRemoveCancelBtn')?.addEventListener?.('click', () => this.disarmRemove());

    this.urlInput.addEventListener('change', () => {
      this.modelsLoadedForUrl = null;
      this.persistConfigFields(false);
    });
    this.modelSelect.addEventListener('change', () => this.handleModelSelectChange());
    this.modelCustomInput.addEventListener('change', () => this.persistConfigFields(false));
    if (this.webResearchInput) {
      this.webResearchInput.addEventListener('change', () => this.persistConfigFields(false));
    }

    document.addEventListener('keydown', event => this.handleEscape(event));
  }

  /**
   * Panel-level Enter handling (bubbling from any field in the panel):
   * plain Enter on an input/select/textarea runs the same path as the
   * Generate button, exactly once. While generating (button shows Cancel)
   * the keypress is swallowed instead of starting a duplicate run.
   * Shift+Enter never reaches generation, so the prompt textarea keeps
   * its new-line behavior; Enter on buttons/links is left untouched.
   */
  handlePanelEnter(event) {
    if (!shouldGenerateOnPanelEnter(event, event ? event.target : null)) return;
    event.preventDefault();
    if (this.generating) return;
    this.handleGenerate();
  }

  syncFromConfig() {
    let config;
    try {
      config = this.controller.loadConfig();
    } catch (_) {
      return;
    }
    this.urlInput.value = config.baseUrl || config.url || '';
    if (this.webResearchInput) {
      this.webResearchInput.checked = Boolean(config.webResearch ?? config.webResearchEnabled);
    }
    // Config stays closed even on first use / without a saved model;
    // the gear button (or a generate attempt without a model) opens it.
    this.closeSettings();
    this.populateModelSelect([], config.model || '');
  }

  getSelectedModel() {
    if (this.modelCustomActive) return this.modelCustomInput.value.trim();
    const value = this.modelSelect.value || '';
    if (value === CUSTOM_MODEL_VALUE) return this.modelCustomInput.value.trim();
    return value.trim();
  }

  readConfigFields() {
    const webResearch = Boolean(this.webResearchInput && this.webResearchInput.checked);
    return {
      baseUrl: this.urlInput.value.trim(),
      url: this.urlInput.value.trim(),
      model: this.getSelectedModel(),
      webResearch,
      webResearchEnabled: webResearch,
    };
  }

  isSettingsOpen() {
    return !this.configDetails.hidden;
  }

  openSettings(target) {
    this.configDetails.hidden = false;
    this.settingsBtn.setAttribute('aria-expanded', 'true');
    if (target === 'url') this.urlInput.focus();
    else if (target === 'model') this.modelSelect.focus();
  }

  closeSettings() {
    if (!this.configDetails) return;
    this.configDetails.hidden = true;
    if (this.settingsBtn) this.settingsBtn.setAttribute('aria-expanded', 'false');
  }

  toggleSettings() {
    if (this.isSettingsOpen()) {
      this.closeSettings();
      this.settingsBtn.focus();
    } else {
      this.openSettings();
      this.maybePopulateModelsOnOpen();
    }
  }

  async maybePopulateModelsOnOpen() {
    // Cheap opportunistic refresh when a URL is already saved: list models
    // once per URL so the select is ready without forcing a test click.
    const url = this.urlInput.value.trim();
    if (!url || this.modelsLoadedForUrl === url || this.testing || this.preparing) return;
    let config;
    try {
      config = this.controller.saveConfig(this.readConfigFields());
    } catch (_) {
      return; // invalid typed URL: keep the saved-model option, stay silent
    }
    this.modelsLoadedForUrl = url;
    try {
      const result = await this.controller.testConnection(config);
      this.modelsLoadedForUrl = config.baseUrl;
      this.populateModelSelect(result.models, this.getSelectedModel() || result.model || '');
    } catch (_) {
      // Silent: the saved model remains selectable (added by populate).
    }
  }

  handleModelSelectChange() {
    if (this.modelSelect.value === CUSTOM_MODEL_VALUE) {
      this.modelCustomActive = true;
      this.modelCustomWrap.hidden = false;
      // Keep any previously typed custom name; persist current fields.
      this.persistConfigFields(false);
      this.modelCustomInput.focus();
      return;
    }
    this.modelCustomActive = false;
    this.modelCustomWrap.hidden = true;
    this.persistConfigFields(false);
  }

  populateModelSelect(models, selectedModel) {
    const list = [...new Set((models || []).map(name => String(name).trim()).filter(Boolean))];
    const selected = String(selectedModel || '').trim();
    this.modelSelect.replaceChildren();
    const addOption = (value, label) => {
      const option = createElement('option', { attributes: { value }, text: label });
      this.modelSelect.appendChild(option);
      return option;
    };
    // Saved/typed model first when the API list does not (yet) include it,
    // so it stays selected even if listing fails temporarily.
    if (!selected) addOption('', 'Select a model…');
    if (selected && !list.includes(selected)) addOption(selected, selected);
    for (const name of list) addOption(name, name);
    addOption(CUSTOM_MODEL_VALUE, 'Custom model…');

    this.modelCustomActive = false;
    this.modelCustomWrap.hidden = true;
    if (selected) {
      this.modelSelect.value = selected;
    } else {
      this.modelSelect.value = '';
    }
  }

  persistConfigFields(reportError = true) {
    try {
      const saved = this.controller.saveConfig(this.readConfigFields());
      this.urlInput.value = saved.baseUrl;
      if (this.webResearchInput && saved.webResearch !== undefined) {
        this.webResearchInput.checked = Boolean(saved.webResearch);
      }
      return saved;
    } catch (error) {
      if (reportError) this.showError(error);
      return null;
    }
  }

  setMode(mode) {
    this.mode = mode === 'variation' ? 'variation' : 'new';
    const isVariation = this.mode === 'variation';
    this.modeNewBtn.classList.toggle('is-active', !isVariation);
    this.modeVariationBtn.classList.toggle('is-active', isVariation);
    this.modeNewBtn.setAttribute('aria-pressed', String(!isVariation));
    this.modeVariationBtn.setAttribute('aria-pressed', String(isVariation));
    if (this.newTargetWrap) this.newTargetWrap.hidden = isVariation;
    if (!isVariation) this.refreshPatternGroups();
  }

  /** (Re)populate the group select from the app; keeps a still-valid choice. */
  refreshPatternGroups() {
    if (!this.groupSelect) return;
    let result = null;
    try { result = this.getPatternGroups(); } catch (_) { result = null; }
    const groups = result && Array.isArray(result.groups) ? result.groups : [];
    const current = this.groupSelect.value || '';
    this.groupSelect.replaceChildren();
    for (const group of groups) {
      if (!group || !group.id) continue;
      const option = createElement('option', {
        attributes: { value: String(group.id) },
        text: String(group.name || group.id),
      });
      this.groupSelect.appendChild(option);
    }
    const ids = groups.map(group => String(group && group.id)).filter(Boolean);
    if (current && ids.includes(current)) {
      this.groupSelect.value = current;
    } else if (result && result.activeGroupId && ids.includes(String(result.activeGroupId))) {
      this.groupSelect.value = String(result.activeGroupId);
    } else if (ids.length) {
      this.groupSelect.value = ids[0];
    }
    this.groupSelect.disabled = !ids.length;
  }

  updatePatternNamePlaceholder() {
    if (!this.patternNameInput) return;
    const prompt = this.promptInput ? this.promptInput.value : '';
    this.patternNameInput.setAttribute('placeholder', buildAiCandidateName(prompt));
  }

  /** Target carried by a generated candidate (meaningful only in new mode). */
  getNewTargetOptions() {
    if (this.mode !== 'new') return { mode: 'variation' };
    return {
      mode: 'new',
      groupId: this.groupSelect && this.groupSelect.value ? this.groupSelect.value : undefined,
      name: this.patternNameInput ? this.patternNameInput.value : '',
    };
  }

  // ---- Draggable FAB -------------------------------------------------------

  fabViewport() {
    if (typeof window === 'undefined') return { width: 0, height: 0 };
    const doc = typeof document !== 'undefined' ? document.documentElement : null;
    return {
      width: Number(window.innerWidth || (doc && doc.clientWidth) || 0),
      height: Number(window.innerHeight || (doc && doc.clientHeight) || 0),
    };
  }

  fabSafeMargins() {
    const margins = { left: FAB_DEFAULT_MARGIN_PX, right: FAB_DEFAULT_MARGIN_PX, top: FAB_DEFAULT_MARGIN_PX, bottom: FAB_DEFAULT_MARGIN_PX };
    try {
      if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function' || typeof document === 'undefined') return margins;
      const styles = window.getComputedStyle(document.documentElement);
      for (const side of ['left', 'right', 'top', 'bottom']) {
        const value = Number.parseFloat(styles.getPropertyValue(`--safe-${side}`));
        if (Number.isFinite(value) && value > 0) margins[side] += value;
      }
    } catch (_) { /* env() insets may be unresolvable; keep the base margin */ }
    return margins;
  }

  clampFab(position) {
    return clampFabPosition(position, this.fabViewport(), FAB_SIZE_PX, this.fabSafeMargins());
  }

  applyFabPosition(position) {
    if (!this.fab || !position) return;
    this.fabPosition = position;
    this.fab.style.left = `${position.x}px`;
    this.fab.style.top = `${position.y}px`;
    this.fab.style.right = 'auto';
    this.fab.style.bottom = 'auto';
  }

  /** Rect of the drum grid panel (`.drum-panel`), or null when unavailable. */
  drumPanelRect() {
    if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return null;
    try {
      const el = document.querySelector('.drum-panel');
      return el && typeof el.getBoundingClientRect === 'function'
        ? el.getBoundingClientRect()
        : null;
    } catch (_) { return null; }
  }

  /**
   * Apply the default anchor: 8px inside the bottom-right corner of
   * `.drum-panel` (FAB_PANEL_INSET_PX inset, zero viewport margins;
   * clamped only to fit the viewport in extreme cases). When the panel
   * rect is unavailable (e.g. headless tests), clear any inline position
   * so the CSS viewport-corner default applies instead of a stale
   * dragged spot.
   * This is the FAB's initial position on every load / viewport change:
   * the FAB position is never persisted (see clearPersistedFabPositions).
   */
  applyDefaultFabPosition() {
    const anchored = computeFabPanelAnchorPosition(
      this.drumPanelRect(),
      this.fabViewport(),
      FAB_SIZE_PX,
      FAB_PANEL_INSET_PX,
      FAB_ANCHOR_MARGINS,
    );
    if (anchored) {
      this.applyFabPosition(anchored);
    } else if (this.fab) {
      this.fabPosition = null;
      this.fab.style.left = '';
      this.fab.style.top = '';
      this.fab.style.right = '';
      this.fab.style.bottom = '';
    }
    return anchored;
  }

  /**
   * Drop any persisted FAB position (current v2 key and the pre-v2 legacy
   * key): a reload must always start from the default drum-panel anchor,
   * never from a position saved by an earlier session's drag. Also drops
   * the legacy floating-panel position key (the side panel is fixed).
   */
  clearPersistedFabPositions() {
    try {
      if (this.fabStorage && typeof this.fabStorage.removeItem === 'function') {
        this.fabStorage.removeItem(AI_FAB_POSITION_KEY);
        this.fabStorage.removeItem(AI_FAB_LEGACY_POSITION_KEY);
        this.fabStorage.removeItem(AI_PANEL_LEGACY_POSITION_KEY);
      }
    } catch (_) { /* storage may be unavailable */ }
  }

  /**
   * Re-apply the panel anchor once layout settles (double rAF + window
   * load), unless a drag was already completed in this session
   * (`fabDraggedThisSession`) — that session drag still wins until the
   * next reload or viewport change resets it.
   */
  scheduleDefaultFabAnchor() {
    if (typeof window === 'undefined') return;
    const reapply = () => {
      if (!this.fabDraggedThisSession && !this.fabDrag) this.applyDefaultFabPosition();
    };
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => window.requestAnimationFrame(reapply));
    }
    if (typeof document !== 'undefined' && document.readyState !== 'complete'
      && typeof window.addEventListener === 'function') {
      window.addEventListener('load', reapply, { once: true });
    }
  }

  handleViewportChange() {
    // A resolution/orientation change always returns the FAB to its
    // initial drum-panel anchor — even after a drag in this session. The
    // side panel needs no repositioning: CSS switches it between the
    // in-flow desktop column and the <=1024px drawer (backdrop included).
    this.fabDraggedThisSession = false;
    this.fabDrag = null;
    this.fab?.classList?.remove('is-dragging');
    this.applyDefaultFabPosition();
  }

  handleFabPointerDown(event) {
    if (!event || (event.pointerType === 'mouse' && event.button !== 0)) return;
    const rect = typeof this.fab.getBoundingClientRect === 'function'
      ? this.fab.getBoundingClientRect()
      : null;
    const origin = this.fabPosition
      || (rect ? { x: rect.left, y: rect.top } : { x: 0, y: 0 });
    this.fabDrag = {
      pointerId: event.pointerId,
      startX: Number(event.clientX) || 0,
      startY: Number(event.clientY) || 0,
      originX: origin.x,
      originY: origin.y,
      moved: false,
    };
    try { this.fab.setPointerCapture(event.pointerId); } catch (_) { /* noop */ }
  }

  handleFabPointerMove(event) {
    if (!this.fabDrag || !event || event.pointerId !== this.fabDrag.pointerId) return;
    const dx = (Number(event.clientX) || 0) - this.fabDrag.startX;
    const dy = (Number(event.clientY) || 0) - this.fabDrag.startY;
    if (!this.fabDrag.moved && Math.hypot(dx, dy) <= FAB_DRAG_THRESHOLD_PX) return;
    this.fabDrag.moved = true;
    this.fab.classList.add('is-dragging');
    const clamped = this.clampFab({ x: this.fabDrag.originX + dx, y: this.fabDrag.originY + dy });
    if (clamped) this.applyFabPosition(clamped);
  }

  handleFabPointerEnd(event) {
    if (!this.fabDrag || !event || event.pointerId !== this.fabDrag.pointerId) return;
    const wasMoved = this.fabDrag.moved;
    this.fabDrag = null;
    this.fab.classList.remove('is-dragging');
    if (wasMoved) {
      // Session-only: the dragged spot holds until a reload or a
      // viewport change resets the FAB to its initial anchor.
      this.fabDraggedThisSession = true;
      // The click following pointerup must not open the panel.
      this.suppressNextFabClick = true;
      setTimeout(() => { this.suppressNextFabClick = false; }, 400);
    }
  }

  /** Backdrop follows panel visibility (CSS hides it entirely above 1024px). */
  syncBackdropVisibility() {
    if (!this.backdrop || !this.panel) return;
    this.backdrop.hidden = Boolean(this.panel.hidden);
  }

  /**
   * Close chrome shared by the ✕ button and the drawer backdrop: a
   * provisional "new" pattern is discarded by closing (close() deletes
   * it); a variation candidate still minimizes to the peek/FAB.
   */
  closeOrMinimizeToPeek() {
    if (this.candidate && !this.isProvisionalNewCandidate()) this.minimize();
    else this.close();
  }

  toggle() {
    if (this.openState && !this.minimized) this.close();
    else this.open();
  }

  open() {
    this.openState = true;
    this.minimized = false;
    this.refreshPatternGroups();
    this.panel.hidden = false;
    this.syncBackdropVisibility();
    this.peek.hidden = true;
    this.fab.hidden = true;
    this.fab.setAttribute('aria-expanded', 'true');
    this.undoBtn.hidden = !(this.canUndo() && !this.candidate);
    this.maybeStartBackgroundPreload();
    if (this.candidate) {
      this.previewSection.hidden = false;
      this.syncPreviewToggle();
      this.applyBtn.focus();
    } else {
      this.promptInput.focus();
    }
  }

  /** True for a generated "new" candidate whose pattern already exists provisionally. */
  isProvisionalNewCandidate(candidate = this.candidate) {
    return Boolean(candidate && candidate.mode === 'new' && candidate.provisional !== false);
  }

  /** Discard buttons say "Discard & delete" while a provisional "new" pattern is pending. */
  syncDiscardButtons() {
    const text = this.isProvisionalNewCandidate() ? 'Discard & delete' : 'Discard';
    if (this.discardBtn) this.discardBtn.textContent = text;
    if (this.peekDiscardBtn) this.peekDiscardBtn.textContent = text;
  }

  close() {
    // Closing the panel with a provisional "new" pattern pending is a
    // discard: the pattern created at generation is deleted and the
    // previous selection restored (same as handleDiscard, minus focus).
    if (this.isProvisionalNewCandidate()) {
      this.discardCandidate();
      this.candidate = null;
      this.candidateSource = null;
      this.previewSection.hidden = true;
      this.syncDiscardButtons();
    }
    this.cancelBackgroundPreload();
    this.openState = false;
    this.minimized = false;
    this.panel.hidden = true;
    this.syncBackdropVisibility();
    this.peek.hidden = true;
    this.fab.hidden = false;
    this.fab.setAttribute('aria-expanded', 'false');
    this.fab.focus();
  }

  minimize() {
    if (!this.candidate) {
      this.close();
      return;
    }
    this.minimized = true;
    this.panel.hidden = true;
    this.syncBackdropVisibility();
    this.fab.setAttribute('aria-expanded', 'false');
    if (isMobileViewport()) {
      this.fab.hidden = true;
      this.peek.hidden = false;
      this.peekApplyBtn.focus();
    } else {
      this.peek.hidden = true;
      this.fab.hidden = false;
      this.fab.focus();
    }
  }

  expand() {
    this.minimized = false;
    this.openState = true;
    this.panel.hidden = false;
    this.syncBackdropVisibility();
    this.peek.hidden = true;
    this.fab.hidden = true;
    this.fab.setAttribute('aria-expanded', 'true');
    if (this.candidate) this.applyBtn.focus();
    else this.promptInput.focus();
  }

  handleEscape(event) {
    if (event.key !== 'Escape') return;
    if (!this.openState && this.peek.hidden) return;
    // Layered Esc: open settings → cancel/minimize → peek expand → close.
    if (this.isSettingsOpen() && !this.panel.hidden) {
      this.closeSettings();
      this.settingsBtn.focus();
      event.preventDefault();
      return;
    }
    if (this.preparing) {
      this.cancelPreload();
      event.preventDefault();
      return;
    }
    if (this.generating) {
      this.cancelGeneration();
      event.preventDefault();
      return;
    }
    if (!this.peek.hidden) {
      this.expand();
      event.preventDefault();
      return;
    }
    if (this.candidate) {
      this.minimize();
      event.preventDefault();
      return;
    }
    this.close();
    event.preventDefault();
  }

  announce(message) {
    this.liveEl.textContent = '';
    // Re-set so repeated identical messages still announce once per event.
    this.liveEl.textContent = message;
  }

  showStatus(message) {
    this.statusEl.textContent = message;
    this.statusEl.hidden = !message;
  }

  /** Show the sanitized research brief (opened as soon as the phase concludes). */
  setResearchBrief(research, webSources) {
    this.researchBrief = research && typeof research === 'object' ? research : null;
    if (webSources !== undefined) {
      this.webSources = Array.isArray(webSources) ? webSources : [];
    }
    if (!this.researchDetails || !this.researchBody) return;
    this.researchBody.textContent = formatResearchBriefText(this.researchBrief, this.webSources);
    this.researchDetails.hidden = !this.researchBrief && !(this.webSources && this.webSources.length);
    this.researchDetails.open = Boolean(this.researchBrief);
  }

  /** Show the sanitized execution plan (opened as soon as the phase concludes). */
  setExecutionPlan(plan) {
    this.executionPlan = plan && typeof plan === 'object' ? plan : null;
    if (!this.planDetails || !this.planBody) return;
    this.planBody.textContent = formatExecutionPlanText(this.executionPlan);
    this.planDetails.hidden = !this.executionPlan;
    this.planDetails.open = Boolean(this.executionPlan);
  }

  /** Show the self-audit trail (opened as soon as the 1st cycle concludes). */
  setAuditTrail(auditTrail) {
    this.auditTrail = Array.isArray(auditTrail) && auditTrail.length ? auditTrail : null;
    if (!this.auditDetails || !this.auditBody) return;
    this.auditBody.textContent = formatAuditTrailText(this.auditTrail || []);
    this.auditDetails.hidden = !this.auditTrail;
    this.auditDetails.open = Boolean(this.auditTrail);
  }

  clearResearchPlan() {
    this.researchBrief = null;
    this.webSources = [];
    this.executionPlan = null;
    this.auditTrail = null;
    if (this.auditDetails) {
      this.auditDetails.hidden = true;
      this.auditDetails.open = false;
      if (this.auditBody) this.auditBody.textContent = '';
    }
    if (this.researchDetails) {
      this.researchDetails.hidden = true;
      this.researchDetails.open = false;
      if (this.researchBody) this.researchBody.textContent = '';
    }
    if (this.planDetails) {
      this.planDetails.hidden = true;
      this.planDetails.open = false;
      if (this.planBody) this.planBody.textContent = '';
    }
  }

  errorCopy(error) {
    const origin = typeof window !== 'undefined' && window.location
      ? window.location.origin
      : 'the exact app origin';
    const code = error && error.code;
    const codes = [code, error && error.validationCode, ...(Array.isArray(error && error.errorCodes) ? error.errorCodes : [])];
    if (codes.includes('low_density_for_prompt')) return LOW_DENSITY_WARNING_COPY;
    if (codes.includes('verbose_output')
      || (error && (error.reason === 'verbose_output' || error.detail === 'verbose_output' || error.verboseOutput === true))) {
      return VERBOSE_OUTPUT_ERROR_COPY;
    }
    switch (code) {
      case 'missing_model':
        return 'Configure a model in Model configuration: pick one from the detected list or use “Custom model…” (e.g. gemma3:1b).';
      case 'connection_failed':
      case 'network_error':
        return `Could not connect to Ollama. Check that Ollama is running and the URL is correct. If it's CORS, set OLLAMA_ORIGINS=${origin} (exact origin, never *) and restart Ollama. In packaged Electron direct contact may fail — use the local generator.`;
      case 'model_not_found':
        return 'The configured model was not found on this Ollama. Test the connection to see installed models or type another name.';
      case 'stalled':
      case 'idle_timeout':
      case 'timeout':
        return TIMEOUT_ERROR_COPY;
      case 'invalid_response':
        if (error.validationCode === 'response_truncated') {
          return formatTruncatedErrorCopy(error.receivedChars);
        }
        return `The model response did not pass validation${error.validationCode ? ` (${error.validationCode})` : ''}. You can generate again or use the local generator.`;
      case 'invalid_base_url':
        return 'Invalid URL: use only loopback http://127.0.0.1:11434 (or localhost), with no credentials or paths.';
      case 'steps_limit':
        return 'This pattern has more than 32 steps, beyond AI generation in v1. Use the local generator.';
      case 'empty_prompt':
        return 'Write a prompt or tap a style chip (House, Trap, Boom Bap, Techno).';
      case 'aborted':
        return 'Generation canceled. The prompt was preserved.';
      case 'local_generation_failed':
        return 'The local generator could not produce a valid pattern for these tracks.';
      case 'invalid_context':
        return 'There is no active pattern to generate from.';
      default:
        return (error && error.message) || 'Something went wrong. Try again or use the local generator.';
    }
  }

  showError(error) {
    const message = this.errorCopy(error);
    this.errorEl.textContent = '';
    this.errorEl.textContent = message;
    this.errorEl.hidden = false;
    const cancellable = error && error.code === 'aborted';
    this.localFallbackBtn.hidden = cancellable;
    this.showStatus('');
    return message;
  }

  clearError() {
    this.errorEl.textContent = '';
    this.errorEl.hidden = true;
    this.localFallbackBtn.hidden = true;
  }

  setGenerating(active) {
    this.generating = active;
    this.generateBtn.textContent = active ? 'Cancel' : 'Generate';
  }

  /** Live elapsed-seconds label (~2×/s) written by `update(elapsedSeconds)`. */
  startElapsed(update) {
    this.stopElapsed();
    this.elapsedStartedAt = Date.now();
    this.elapsedUpdate = update;
    const tick = () => {
      if (!this.elapsedUpdate) return;
      const seconds = Math.floor((Date.now() - this.elapsedStartedAt) / 1000);
      try { this.elapsedUpdate(seconds); } catch (_) { /* status element gone */ }
    };
    tick();
    if (typeof setInterval === 'function') {
      this.elapsedTimer = setInterval(tick, 500);
    }
  }

  stopElapsed() {
    if (this.elapsedTimer !== null && typeof clearInterval === 'function') {
      clearInterval(this.elapsedTimer);
    }
    this.elapsedTimer = null;
    this.elapsedStartedAt = null;
    this.elapsedUpdate = null;
  }

  cancelGeneration() {
    if (this.generateAbort) this.generateAbort.abort();
  }

  async handleGenerate() {
    const prompt = this.promptInput.value;
    if (!prompt.trim()) {
      this.showError(Object.assign(new Error('empty'), { code: 'empty_prompt' }));
      this.promptInput.focus();
      return;
    }
    const context = this.getContext();
    if (!context) {
      this.showError(Object.assign(new Error('no context'), { code: 'invalid_context' }));
      return;
    }
    const config = this.persistConfigFields(false);
    if (!config) {
      this.openSettings('url');
      this.showError(Object.assign(new Error('invalid url'), { code: 'invalid_base_url' }));
      return;
    }
    if (!config.model) {
      // Prompt is preserved; surface the hidden config and focus the URL
      // so the user can fill it in without hunting for the gear.
      this.openSettings('url');
      this.showError(Object.assign(new Error('no model'), { code: 'missing_model' }));
      return;
    }
    this.clearError();
    this.clearResearchPlan();
    // A background warm-up shares the client's single-request mutex with
    // generation; cancel it so it cannot supersede (or be superseded by)
    // the real request.
    this.cancelBackgroundPreload();
    this.setGenerating(true);
    // Streamed progress (chars) reported by the controller; the elapsed
    // ticker re-renders it every 500ms and onProgress renders immediately.
    // Planned mode is the default: generation starts at Research and the
    // phase label advances as each phase concludes (onPhase).
    let progressChars = 0;
    let currentPhase = 'researching';
    const renderGenerating = (seconds) => {
      this.showStatus(formatPhaseStatus(currentPhase, seconds, progressChars));
    };
    this.startElapsed(seconds => {
      renderGenerating(seconds);
    });
    const targetOptions = this.getNewTargetOptions();
    this.generateAbort = typeof AbortController !== 'undefined' ? new AbortController() : null;
    try {
      const result = await this.controller.generate({
        config,
        prompt,
        mode: this.mode,
        context,
        signal: this.generateAbort ? this.generateAbort.signal : undefined,
        onProgress: ({ elapsedMs, chars } = {}) => {
          if (Number.isFinite(chars) && chars > progressChars) progressChars = Math.floor(chars);
          const seconds = Number.isFinite(elapsedMs)
            ? Math.floor(elapsedMs / 1000)
            : (this.elapsedStartedAt ? Math.floor((Date.now() - this.elapsedStartedAt) / 1000) : 0);
          renderGenerating(seconds);
        },
        onPhase: ({ phase, elapsedMs, research, plan, webSources, auditTrail } = {}) => {
          if (research !== undefined || webSources !== undefined) this.setResearchBrief(research, webSources);
          if (plan !== undefined) this.setExecutionPlan(plan);
          if (auditTrail !== undefined) this.setAuditTrail(auditTrail);
          // A concluded phase advances the label to the next one; a
          // repairing event means the compose repair is now running.
          if (phase === 'researching' && research !== undefined) currentPhase = 'planning';
          else if (phase === 'planning') currentPhase = 'composing';
          else if (phase === 'repairing') currentPhase = 'repairing';
          else if (phase === 'auditing') currentPhase = 'auditing';
          else if (phase === 'revising') currentPhase = 'revising';
          else if (phase === 'composing') currentPhase = 'composing';
          const seconds = Number.isFinite(elapsedMs)
            ? Math.floor(elapsedMs / 1000)
            : (this.elapsedStartedAt ? Math.floor((Date.now() - this.elapsedStartedAt) / 1000) : 0);
          renderGenerating(seconds);
        },
      });
      this.stopElapsed();
      this.showStatus('');
      await this.acceptCandidate(result, prompt, targetOptions);
    } catch (error) {
      this.stopElapsed();
      this.showStatus('');
      // Research/plan already obtained stay visible for inspection; the
      // prompt is preserved (unchanged in the input) as before.
      if (error && typeof error === 'object') {
        if (error.research !== undefined || error.webSources !== undefined) {
          this.setResearchBrief(error.research, error.webSources);
        }
        if (error.plan !== undefined) this.setExecutionPlan(error.plan);
        if (error.auditTrail !== undefined) this.setAuditTrail(error.auditTrail);
      }
      this.showError(error);
      if (error && error.code === 'missing_model') this.openSettings('url');
    } finally {
      this.stopElapsed();
      this.setGenerating(false);
      this.generateAbort = null;
    }
  }

  async handleLocalFallback() {
    const context = this.getContext();
    if (!context) {
      this.showError(Object.assign(new Error('no context'), { code: 'invalid_context' }));
      return;
    }
    this.clearError();
    this.clearResearchPlan();
    this.cancelBackgroundPreload();
    this.showStatus('Generating with the local generator…');
    this.setGenerating(true);
    try {
      const result = this.controller.generateLocal({
        prompt: this.promptInput.value,
        context,
      });
      this.showStatus('');
      await this.acceptCandidate(result, this.promptInput.value, this.getNewTargetOptions());
    } catch (error) {
      this.showStatus('');
      this.showError(error);
    } finally {
      this.setGenerating(false);
    }
  }

  async acceptCandidate(result, prompt, targetOptions = null) {
    // Planned results carry the sanitized research/plan for display; the
    // workspace candidate above is built only from the validated pattern.
    if (result && typeof result === 'object') {
      if (result.research !== undefined || result.webSources !== undefined) {
        this.setResearchBrief(result.research, result.webSources);
      }
      if (result.plan !== undefined) this.setExecutionPlan(result.plan);
      if (result.auditTrail !== undefined) this.setAuditTrail(result.auditTrail);
    }
    let candidate = null;
    try {
      candidate = this.createCandidate(result.validated, {
        prompt,
        ...(targetOptions || this.getNewTargetOptions()),
      });
    } catch (_) {
      candidate = null;
    }
    if (!candidate) {
      this.showError(Object.assign(new Error('candidate'), { code: 'invalid_response' }));
      return;
    }
    this.candidate = candidate;
    this.candidateSource = result.source;
    this.syncDiscardButtons();
    this.previewSection.hidden = false;
    const sourceText = result.source === 'local'
      ? `Source: local generator${result.localStyle ? ` (${result.localStyle})` : ''} — not AI-generated`
      : result.source === 'ollama-intent'
        ? `Ollama intent + local generator (${result.model || 'configured model'})${result.repaired ? ' after repair' : ''}`
        : `Generated by Ollama (${result.model || 'configured model'})${result.repaired ? ' after repair' : ''}`;
    this.candidateSourceEl.textContent = candidate.mode === 'new'
      ? `${sourceText} · New pattern "${candidate.name}"${candidate.groupName ? ` in group ${candidate.groupName}` : ''}`
      : sourceText;
    const warnings = [...new Set([
      ...(Array.isArray(result.warnings) ? result.warnings : []),
      ...(Array.isArray(candidate.warnings) ? candidate.warnings : []),
    ])];
    this.warningsEl.hidden = !warnings.length;
    this.warningsEl.textContent = warnings.length
      ? `Warnings: ${warnings.map(warning => (warning === 'low_density_for_prompt' ? LOW_DENSITY_WARNING_COPY : warning)).join(', ')}`
      : '';

    this.showStatus('');
    // Start audio preview without blocking the reveal transition: the
    // toggle label syncs whenever playback actually starts.
    try {
      Promise.resolve(this.startPreview(candidate))
        .then(started => this.syncPreviewToggle(started))
        .catch(() => this.syncPreviewToggle(false));
    } catch (_) {
      this.syncPreviewToggle(false);
    }
    this.announce(this.isProvisionalNewCandidate(candidate)
      ? 'New pattern created and selected. Apply keeps it; Discard & delete removes it and restores the previous pattern.'
      : 'Candidate ready to preview. Dashed notes are the candidate, not yet applied.');
    if (isMobileViewport()) {
      this.minimize();
    } else {
      this.applyBtn.focus();
    }
  }

  syncPreviewToggle(started) {
    const active = started === undefined ? this.isPreviewActive() : Boolean(started);
    this.previewToggleBtn.textContent = active ? 'Stop preview' : 'Listen to preview';
  }

  async togglePreviewAudio() {
    if (!this.candidate) return;
    if (this.isPreviewActive()) {
      this.stopPreview();
      this.syncPreviewToggle(false);
      return;
    }
    let started = false;
    try {
      started = await this.startPreview(this.candidate);
    } catch (_) {
      started = false;
    }
    this.syncPreviewToggle(started);
  }

  handleApply() {
    if (!this.candidate) return;
    const isNew = this.candidate.mode === 'new';
    const snapshot = this.applyCandidate(this.candidate);
    if (!snapshot) return;
    this.candidate = null;
    this.candidateSource = null;
    this.syncDiscardButtons();
    this.previewSection.hidden = true;
    this.clearError();
    this.announce(isNew
      ? 'New pattern created. You can undo with Undo in the notice, or when you reopen the assistant.'
      : 'Pattern applied. You can undo with Undo in the notice, or when you reopen the assistant.');
    this.close();
  }

  handleDiscard() {
    const isProvisionalNew = this.isProvisionalNewCandidate();
    this.discardCandidate();
    this.candidate = null;
    this.candidateSource = null;
    this.syncDiscardButtons();
    this.previewSection.hidden = true;
    this.peek.hidden = true;
    if (this.minimized) this.expand();
    this.announce(isProvisionalNew
      ? 'New pattern deleted. The previous pattern is selected again.'
      : 'Candidate discarded. The current pattern was not changed.');
    this.promptInput.focus();
  }

  setTesting(active) {
    this.testing = active;
    this.testBtn.textContent = active ? 'Cancel' : 'Test connection';
    this.prepareBtn.disabled = active;
  }

  cancelTest() {
    if (this.testAbort) this.testAbort.abort();
  }

  setPreparing(active) {
    this.preparing = active;
    this.prepareBtn.textContent = active ? 'Cancel' : 'Prepare model';
    this.testBtn.disabled = active;
  }

  cancelPreload() {
    if (this.preloadAbort) this.preloadAbort.abort();
  }

  cancelBackgroundPreload() {
    if (this.backgroundPreloading && this.preloadAbort) this.preloadAbort.abort();
  }

  configWarmKey(config) {
    return config && config.model ? `${config.baseUrl || config.url || ''}|${config.model}` : null;
  }

  /**
   * Fire-and-forget model warm-up: once per session per saved config, after
   * a successful connection test or when the panel opens with a saved
   * model. Never blocks the prompt; canceled on close/generate and its
   * state is only reflected in the configuration status line.
   */
  maybeStartBackgroundPreload(passedConfig) {
    if (this.backgroundPreloading || this.preparing) return;
    let config = passedConfig || null;
    if (!config) {
      try {
        const loaded = this.controller.loadConfig();
        if (loaded && loaded.model) config = loaded;
      } catch (_) { config = null; }
    }
    const key = this.configWarmKey(config);
    if (!key || this.warmedConfigKey === key) return;
    this.warmedConfigKey = key;
    this.backgroundPreloading = true;
    this.backgroundPreloadKey = key;
    this.preloadAbort = typeof AbortController !== 'undefined' ? new AbortController() : null;
    this.configStatus.hidden = false;
    this.configStatus.textContent = `Warming model "${config.model}" in the background…`;
    const signal = this.preloadAbort ? this.preloadAbort.signal : undefined;
    Promise.resolve()
      .then(() => this.controller.preloadModel({
        config,
        context: this.getContext(),
        signal,
      }))
      .then(result => {
        if (this.backgroundPreloadKey !== key) return;
        this.configStatus.hidden = false;
        this.configStatus.textContent = `Model "${result.model}" ready (keep-alive ${result.keepAlive}). Each generation still sends the full system prompt and payload.`;
      })
      .catch(error => {
        // Once per session/config: keep the key on cancel (close/generate
        // already used the model), clear it only on a real failure.
        if (!(error && error.code === 'aborted') && this.warmedConfigKey === key) {
          this.warmedConfigKey = null;
        }
        if (error && error.code === 'aborted') {
          if (this.backgroundPreloadKey === key) {
            this.configStatus.hidden = false;
            this.configStatus.textContent = 'Background model warm-up canceled.';
          }
          return;
        }
        if (this.backgroundPreloadKey === key) {
          this.configStatus.hidden = false;
          this.configStatus.textContent = this.errorCopy(error);
        }
      })
      .finally(() => {
        if (this.backgroundPreloadKey === key) {
          this.backgroundPreloading = false;
          this.backgroundPreloadKey = null;
          if (!this.preparing) this.preloadAbort = null;
        }
      });
  }

  async handlePrepareModel() {
    const config = this.persistConfigFields(false);
    if (!config) {
      this.configStatus.hidden = false;
      this.configStatus.textContent = this.errorCopy(Object.assign(new Error('url'), { code: 'invalid_base_url' }));
      this.urlInput.focus();
      return;
    }
    if (!config.model) {
      this.configStatus.hidden = false;
      this.configStatus.textContent = this.errorCopy(Object.assign(new Error('no model'), { code: 'missing_model' }));
      this.modelSelect.focus();
      return;
    }
    this.setPreparing(true);
    this.preloadAbort = typeof AbortController !== 'undefined' ? new AbortController() : null;
    this.configStatus.hidden = false;
    this.startElapsed(seconds => {
      this.configStatus.textContent = `Preparing model "${config.model}"… (${seconds}s) this may take a while the first time.`;
    });
    try {
      const result = await this.controller.preloadModel({
        config,
        context: this.getContext(),
        signal: this.preloadAbort ? this.preloadAbort.signal : undefined,
      });
      this.stopElapsed();
      this.warmedConfigKey = this.configWarmKey(config);
      this.configStatus.hidden = false;
      this.configStatus.textContent = `Model "${result.model}" ready (keep-alive ${result.keepAlive}). Each generation still sends the full system prompt and payload.`;
      this.announce(`Model ${result.model} ready.`);
    } catch (error) {
      this.stopElapsed();
      this.configStatus.hidden = false;
      this.configStatus.textContent = error && error.code === 'aborted'
        ? 'Preparation canceled.'
        : this.errorCopy(error);
    } finally {
      this.stopElapsed();
      this.setPreparing(false);
      this.preloadAbort = null;
    }
  }

  fillModelSuggestions(models) {
    const current = this.getSelectedModel();
    this.populateModelSelect(models, current);
    this.modelsLoadedForUrl = this.urlInput.value.trim() || null;
  }

  async handleTestConnection() {
    const config = this.persistConfigFields(false);
    if (!config) {
      this.configStatus.hidden = false;
      this.configStatus.textContent = this.errorCopy(Object.assign(new Error('url'), { code: 'invalid_base_url' }));
      return;
    }
    this.setTesting(true);
    this.testAbort = typeof AbortController !== 'undefined' ? new AbortController() : null;
    try {
      const result = await this.controller.testConnection(config, {
        signal: this.testAbort ? this.testAbort.signal : undefined,
      });
      this.fillModelSuggestions(result.models);
      this.modelsLoadedForUrl = result.baseUrl;
      if (this.getSelectedModel()) this.persistConfigFields(false);
      this.configStatus.hidden = false;
      if (result.modelFound === false) {
        this.configStatus.textContent = `Connection OK (${result.baseUrl}), but model "${result.model}" is not installed/listed on this install. Pick one of the detected models.`;
      } else if (result.modelFound === true) {
        this.configStatus.textContent = `Connected to ${result.baseUrl} · model "${result.model}" found.`;
      } else if (result.model) {
        this.configStatus.textContent = `Connected to ${result.baseUrl} · ${result.models.length} model(s) available.`;
      } else {
        this.configStatus.textContent = `Connected to ${result.baseUrl} · ${result.models.length} model(s) available. Pick a model from the list or use “Custom model…”`;
      }
      // Successful test: warm the selected model in the background (once
      // per session/config) without blocking the prompt.
      if (this.getSelectedModel()) {
        const saved = this.persistConfigFields(false);
        if (saved && saved.model) this.maybeStartBackgroundPreload(saved);
      }
    } catch (error) {
      this.configStatus.hidden = false;
      this.configStatus.textContent = this.errorCopy(error);
    } finally {
      this.setTesting(false);
      this.testAbort = null;
    }
  }

  disarmRemove() {
    this.removeArmed = false;
    this.removeConfirm.hidden = true;
    this.removeBtn.focus();
  }

  handleRemoveConfig() {
    this.controller.clearConfig();
    const fresh = this.controller.loadConfig();
    this.urlInput.value = fresh.baseUrl || '';
    if (this.webResearchInput) this.webResearchInput.checked = false;
    this.modelCustomInput.value = '';
    this.modelCustomActive = false;
    this.modelsLoadedForUrl = null;
    this.populateModelSelect([], '');
    this.removeArmed = false;
    this.removeConfirm.hidden = true;
    this.configStatus.hidden = false;
    this.configStatus.textContent = 'Configuration removed. The URL returned to the local default.';
    this.removeBtn.focus();
  }
}

function defaultFabStorage() {
  try {
    return globalThis.localStorage || null;
  } catch (_) {
    return null;
  }
}

function byIdLocal(root, id) {
  return root && typeof root.querySelector === 'function'
    ? root.querySelector(`#${id}`)
    : null;
}
