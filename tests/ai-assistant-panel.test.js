import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  AI_FAB_LEGACY_POSITION_KEY,
  AI_FAB_POSITION_KEY,
  FAB_ANCHOR_MARGINS,
  FAB_DRAG_THRESHOLD_PX,
  FAB_PANEL_INSET_PX,
  STALLED_ERROR_COPY,
  TIMEOUT_ERROR_COPY,
  TRUNCATED_ERROR_COPY,
  VERBOSE_OUTPUT_ERROR_COPY,
  formatTruncatedErrorCopy,
  clampFabPosition,
  formatGeneratingStatus,
  computeFabPanelAnchorPosition,
  parseFabPosition,
  shouldGenerateOnPanelEnter,
} from '../src/ui/ai-assistant-panel.js';

const panel = readFileSync(new URL('../src/ui/ai-assistant-panel.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../styles/ai-assistant.css', import.meta.url), 'utf8');

test('panel header has a gear settings button controlling the config section', () => {
  assert.match(panel, /id: 'btnAiSettings'/);
  assert.match(panel, /'aria-expanded': 'false'/);
  assert.match(panel, /'aria-controls': 'aiConfigDetails'/);
  assert.match(panel, /aria-label': 'Model configuration'/);
  assert.match(panel, /toggleSettings/);
  assert.match(panel, /isSettingsOpen\(\)/);
});

test('config section starts closed by default (even without a saved model)', () => {
  // Closed at build time and re-closed on sync; never auto-opened.
  assert.match(panel, /this\.configDetails\.hidden = true/);
  assert.match(panel, /this\.closeSettings\(\);\s*\n\s*this\.populateModelSelect/);
  assert.equal(panel.includes('configDetails.open = true'), false);
  assert.match(css, /\.ai-config\[hidden\][\s\S]*?display: none !important/);
});

test('model is a select populated from the API, with a custom-manual fallback', () => {
  assert.match(panel, /createElement\('select'/);
  assert.match(panel, /id: 'aiModelSelect'/);
  assert.match(panel, /Custom model…/);
  assert.match(panel, /id: 'aiModelCustomInput'/);
  assert.equal(panel.includes("id: 'aiModelInput'"), false);
  assert.equal(panel.includes('aiModelsDatalist'), false);
  // Test connection repopulates the select; opening settings may too.
  assert.match(panel, /fillModelSuggestions\(result\.models\)/);
  assert.match(panel, /populateModelSelect\(models, current\)/);
  assert.match(panel, /maybePopulateModelsOnOpen/);
  // Saved model is kept as an option even when the list lacks it.
  assert.match(panel, /if \(selected && !list\.includes\(selected\)\) addOption\(selected, selected\)/);
});

test('prepare button calls preloadModel and reports state without applying anything', () => {
  assert.match(panel, /id: 'aiPrepareModelBtn'/);
  assert.match(panel, /Prepare model/);
  assert.match(panel, /controller\.preloadModel\(/);
  assert.match(panel, /handlePrepareModel/);
  assert.match(panel, /cancelPreload/);
  assert.match(panel, /Model .* ready \(keep-alive/);
  // Stateless note is documented in the UI.
  assert.match(panel, /stateless per request/);
});

test('generating without a model opens settings and focuses the URL', () => {
  assert.match(panel, /if \(!config\.model\) \{[\s\S]*?openSettings\('url'\)/);
  assert.match(panel, /openSettings\(target\)[\s\S]*?this\.urlInput\.focus\(\)/);
});

test('Esc closes open settings first and returns focus to the gear', () => {
  assert.match(panel, /if \(this\.isSettingsOpen\(\) && !this\.panel\.hidden\) \{[\s\S]*?closeSettings\(\)[\s\S]*?settingsBtn\.focus\(\)/);
});

test('FAB position parse/clamp helpers validate and clamp to the viewport', () => {
  assert.deepEqual(parseFabPosition('{"x":120,"y":80}'), { x: 120, y: 80 });
  assert.deepEqual(parseFabPosition({ x: '10', y: 5 }), { x: 10, y: 5 });
  assert.equal(parseFabPosition('not json'), null);
  assert.equal(parseFabPosition('{"x":"a","y":1}'), null);
  assert.equal(parseFabPosition(null), null);
  assert.equal(clampFabPosition(null, { width: 414, height: 700 }), null);

  const viewport = { width: 414, height: 700 };
  assert.deepEqual(clampFabPosition({ x: 100, y: 100 }, viewport), { x: 100, y: 100 });
  assert.deepEqual(clampFabPosition({ x: -50, y: 9999 }, viewport), { x: 8, y: 700 - 48 - 8 });
  assert.deepEqual(clampFabPosition({ x: 9999, y: -1 }, viewport), { x: 414 - 48 - 8, y: 8 });
  // Safe-area margins widen the clamp edges.
  assert.deepEqual(
    clampFabPosition({ x: 0, y: 0 }, viewport, 48, { left: 20, top: 30, right: 10, bottom: 10 }),
    { x: 20, y: 30 },
  );
  assert.equal(AI_FAB_POSITION_KEY, 'zeeone.ai.fabPosition.v2');
  assert.equal(AI_FAB_LEGACY_POSITION_KEY, 'zeeone.ai.fabPosition');
  assert.equal(FAB_DRAG_THRESHOLD_PX, 6);
  // Explicit zero margins are honoured (panel anchor); absent ones default to 8px.
  assert.deepEqual(
    clampFabPosition({ x: 9999, y: 9999 }, viewport, 48, { left: 0, right: 0, top: 0, bottom: 0 }),
    { x: 414 - 48, y: 700 - 48 },
  );
});

test('FAB drags by pointer events, suppresses the post-drag click and is never persisted', () => {
  assert.match(panel, /AI_FAB_POSITION_KEY = 'zeeone\.ai\.fabPosition\.v2'/);
  // No restore/write of a saved FAB position: stale v2 + legacy keys are
  // cleared on load so an earlier session's drag can never win over the
  // default drum-panel anchor (F5 always returns to the initial spot).
  assert.match(panel, /removeItem\(AI_FAB_POSITION_KEY\)/);
  assert.match(panel, /removeItem\(AI_FAB_LEGACY_POSITION_KEY\)/);
  assert.equal(panel.includes('getItem(AI_FAB_POSITION_KEY)'), false);
  assert.equal(panel.includes('setItem(AI_FAB_POSITION_KEY'), false);
  assert.equal(panel.includes('persistFabPosition'), false);
  assert.equal(panel.includes('restoreFabPosition'), false);
  assert.equal(panel.includes('hasSavedFabPosition'), false);
  assert.match(panel, /addEventListener\('pointerdown', event => this\.handleFabPointerDown\(event\)\)/);
  assert.match(panel, /addEventListener\('pointermove', event => this\.handleFabPointerMove\(event\)\)/);
  assert.match(panel, /addEventListener\('pointerup', event => this\.handleFabPointerEnd\(event\)\)/);
  assert.match(panel, /addEventListener\('pointercancel', event => this\.handleFabPointerEnd\(event\)\)/);
  assert.match(panel, /setPointerCapture\(event\.pointerId\)/);
  assert.match(panel, /Math\.hypot\(dx, dy\) <= FAB_DRAG_THRESHOLD_PX/);
  assert.match(panel, /if \(this\.suppressNextFabClick\) \{[\s\S]*?return;[\s\S]*?\}\s*this\.toggle\(\)/);
  // A drag only marks this session (no storage write); the following
  // click is still suppressed.
  assert.match(panel, /wasMoved\) \{[\s\S]*?this\.fabDraggedThisSession = true;/);
  assert.match(panel, /addEventListener\('resize', \(\) => this\.handleViewportChange\(\)\)/);
  assert.match(panel, /addEventListener\('orientationchange', \(\) => this\.handleViewportChange\(\)\)/);
  assert.match(css, /\.ai-fab \{[^}]*touch-action: none/);
  assert.match(css, /\.ai-fab\.is-dragging \{[^}]*cursor: grabbing/);
  // The panel is no longer anchored to the FAB: it is the fixed right side
  // menu (in-flow in `.workspace` on desktop, drawer at <=1024px).
  assert.equal(panel.includes('positionPanelNearFab'), false);
  assert.equal(panel.includes('computeAiPanelPosition'), false);
  assert.match(panel, /document\.querySelector\('\.workspace'\)/);
  assert.match(panel, /drumPanel\.after\(this\.panel\)/);
});

test('new mode shows group + pattern name; variation hides them', () => {
  assert.match(panel, /id: 'aiPatternGroupSelect'/);
  assert.match(panel, /id: 'aiPatternNameInput'/);
  assert.match(panel, /id: 'aiNewPatternFields'/);
  assert.match(panel, /text: 'Group'/);
  assert.match(panel, /text: 'Pattern name'/);
  assert.match(panel, /this\.newTargetWrap\.hidden = isVariation/);
  assert.match(css, /\.ai-new-target\[hidden\] \{[^}]*display: none !important/);
  // Groups come from the app callback; placeholder derives from the prompt.
  assert.match(panel, /getPatternGroups/);
  assert.match(panel, /refreshPatternGroups\(\)/);
  assert.match(panel, /buildAiCandidateName\(prompt\)/);
  // Generation carries mode/group/name into the candidate (both paths).
  assert.match(panel, /getNewTargetOptions\(\)/);
  assert.match(panel, /\.\.\.\(targetOptions \|\| this\.getNewTargetOptions\(\)\)/);
});

test('provisional new pattern: discard offers delete, closing the panel discards, source keeps group/name', () => {
  // Discard button label switches while a provisional "new" is pending.
  assert.match(panel, /'Discard & delete'/);
  assert.match(panel, /syncDiscardButtons\(\) \{[\s\S]*?isProvisionalNewCandidate\(\) \? 'Discard & delete' : 'Discard'/);
  assert.match(panel, /this\.candidate = candidate;\s*\n\s*this\.candidateSource = result\.source;\s*\n\s*this\.syncDiscardButtons\(\);/);
  // Closing the panel with a provisional pending discards it; the close
  // button routes provisional candidates to close() (variation still minimizes).
  assert.match(panel, /close\(\) \{[\s\S]*?if \(this\.isProvisionalNewCandidate\(\)\) \{[\s\S]*?this\.discardCandidate\(\);/);
  assert.match(panel, /if \(this\.candidate && !this\.isProvisionalNewCandidate\(\)\) this\.minimize\(\);\s*\n\s*else this\.close\(\);/);
  // Source text still carries group/name, without the old "on apply" wording.
  assert.match(panel, /New pattern "\$\{candidate\.name\}"\$\{candidate\.groupName \? ` in group \$\{candidate\.groupName\}` : ''\}/);
  assert.equal(panel.includes('on apply'), false);
});

test('panel subtitle is removed (element and CSS)', () => {
  assert.equal(panel.includes('ai-panel-subtitle'), false);
  assert.equal(panel.includes('this.subtitle'), false);
  assert.match(panel, /titleWrap\.append\(this\.title\)/);
  assert.equal(css.includes('ai-panel-subtitle'), false);
});

test('user-facing assistant UI is in English (no "pedido", prompt wording)', () => {
  for (const text of [
    'AI assistant', 'Open AI assistant', 'Model configuration', 'Undo apply',
    'Test connection', 'Prepare model', 'Remove configuration', 'Yes, remove',
    'Prompt', 'Quick styles', 'Generation mode', 'Variation', 'Group',
    'Pattern name', 'Generate', 'Use local generator', 'Candidate preview',
    'Listen to preview', 'Stop preview', 'Apply', 'Discard', 'Minimize',
    'Generate again', 'Details', 'The prompt was preserved.',
    'Write a prompt or tap a style chip', 'Custom model…', 'Select a model…',
  ]) {
    assert.ok(panel.includes(text), `missing English UI text: ${text}`);
  }
  for (const pt of [
    'pedido', 'Pedido', 'Assistente de IA', 'Configuração do modelo',
    'Desfazer aplicação', 'Testar conexão', 'Preparar modelo', 'Aplicar',
    'Descartar', 'Minimizar', 'Gerar outra vez', 'Ouvir preview', 'Cancelar',
    'Variação', 'Grupo', 'Nome do pattern', 'Usar gerador local',
  ]) {
    assert.equal(panel.includes(pt), false, `Portuguese UI text remains: ${pt}`);
  }
});

test('default FAB anchor sits 8px inside the drum-panel bottom-right corner', () => {
  assert.equal(FAB_PANEL_INSET_PX, 8);
  assert.deepEqual(FAB_ANCHOR_MARGINS, { left: 0, right: 0, top: 0, bottom: 0 });
  const viewport = { width: 1440, height: 900 };
  // FAB right/bottom edges sit 8px inside the panel's: minus 8px inset and
  // the 48px FAB.
  assert.deepEqual(
    computeFabPanelAnchorPosition({ left: 300, right: 1400, top: 80, bottom: 860 }, viewport),
    { x: 1400 - 8 - 48, y: 860 - 8 - 48 },
  );
  // Panel at the viewport edge: the 8px inset still applies, inside the viewport.
  assert.deepEqual(
    computeFabPanelAnchorPosition({ left: 0, right: 1440, top: 0, bottom: 900 }, viewport),
    { x: 1440 - 8 - 48, y: 900 - 8 - 48 },
  );
  // Panel extending past the viewport clamps to the viewport edge (0 margins)
  // instead of leaking out.
  assert.deepEqual(
    computeFabPanelAnchorPosition({ left: 0, right: 2000, top: 0, bottom: 2000 }, viewport),
    { x: 1440 - 48, y: 900 - 48 },
  );
  assert.equal(computeFabPanelAnchorPosition(null, viewport), null);
  assert.equal(computeFabPanelAnchorPosition({ right: 'x', bottom: 10 }, viewport), null);
  // Load: no saved position is ever restored — the constructor clears the
  // persisted keys and applies the 8px-inset anchor; it is also re-applied
  // after layout settles (rAF/load) unless a drag already happened in
  // this session.
  assert.match(panel, /querySelector\('\.drum-panel'\)/);
  assert.match(panel, /clearPersistedFabPositions\(\);\s*\n\s*this\.applyDefaultFabPosition\(\)/);
  assert.match(panel, /removeItem\(AI_FAB_POSITION_KEY\);?\s*\n\s*this\.fabStorage\.removeItem\(AI_FAB_LEGACY_POSITION_KEY\)/);
  assert.match(panel, /if \(anchored\) \{\s*\n\s*this\.applyFabPosition\(anchored\);\s*\n\s*\} else if \(this\.fab\) \{/);
  assert.match(panel, /scheduleDefaultFabAnchor\(\)/);
  assert.match(panel, /if \(!this\.fabDraggedThisSession && !this\.fabDrag\) this\.applyDefaultFabPosition\(\);/);
  assert.match(panel, /requestAnimationFrame/);
  assert.match(panel, /addEventListener\('load', reapply/);
  // Resize/orientation: always reset to the initial anchor (even after a
  // session drag — no reclamp-only path) and drop any in-progress drag.
  assert.match(panel, /handleViewportChange\(\) \{[\s\S]*?this\.fabDraggedThisSession = false;[\s\S]*?this\.applyDefaultFabPosition\(\);/);
  assert.equal(panel.includes('hasSavedFabPosition && this.fabPosition'), false);
});

test('side panel layout: in-flow 380px column on desktop, right drawer + backdrop at <=1024px', () => {
  // Desktop base rule: in-flow flex column (no fixed positioning), own scroll.
  assert.match(css, /\.ai-panel \{[^}]*flex: 0 0 380px/);
  assert.match(css, /\.ai-panel \{[^}]*width: 380px/);
  assert.match(css, /\.ai-panel \{[^}]*align-self: stretch/);
  assert.match(css, /\.ai-panel \{[^}]*overflow-y: auto/);
  assert.match(css, /\.ai-panel \{[^}]*border-left: 1px solid var\(--border-strong\)/);
  assert.equal(/\.ai-panel \{[^}]*position: fixed/.test(css.split('@media (max-width: 1024px)')[0]), false);
  // Mounted in `.workspace` right after `.drum-panel` (Loop Arrangement stays
  // full-width below, outside the workspace column).
  assert.match(panel, /workspace\.querySelector\('\.drum-panel'\)/);
  assert.match(panel, /drumPanel\.after\(this\.panel\)/);
  // Tablet/mobile drawer: fixed right edge, full viewport height, capped width.
  assert.match(css, /@media \(max-width: 1024px\) \{[\s\S]*?\.ai-panel \{[^}]*position: fixed/);
  assert.match(css, /@media \(max-width: 1024px\) \{[\s\S]*?\.ai-panel \{[^}]*top: 0/);
  assert.match(css, /@media \(max-width: 1024px\) \{[\s\S]*?\.ai-panel \{[^}]*right: 0/);
  assert.match(css, /@media \(max-width: 1024px\) \{[\s\S]*?\.ai-panel \{[^}]*height: 100dvh/);
  assert.match(css, /@media \(max-width: 1024px\) \{[\s\S]*?\.ai-panel \{[^}]*width: min\(380px, 92vw\)/);
  // Backdrop: rendered only in the drawer range; click closes/minimizes.
  assert.match(css, /@media \(max-width: 1024px\) \{[\s\S]*?\.ai-backdrop:not\(\[hidden\]\) \{[^}]*position: fixed/);
  assert.match(panel, /className: 'ai-backdrop'/);
  assert.match(panel, /this\.backdrop\.addEventListener\('click', \(\) => this\.closeOrMinimizeToPeek\(\)\)/);
  assert.match(panel, /closeOrMinimizeToPeek\(\) \{[\s\S]*?isProvisionalNewCandidate\(\)\) this\.minimize\(\)/);
  assert.match(panel, /syncBackdropVisibility\(\) \{[\s\S]*?this\.backdrop\.hidden = Boolean\(this\.panel\.hidden\)/);
  // Mobile preview keeps the bottom peek bar so the grid stays visible.
  assert.match(css, /@media \(max-width: 640px\) \{[\s\S]*?\.ai-peek:not\(\[hidden\]\) \{[^}]*display: flex/);
  assert.match(panel, /if \(isMobileViewport\(\)\) \{\s*this\.minimize\(\)/);
});

test('floating placement and header drag are removed; legacy panel position is cleared on load', () => {
  assert.equal(panel.includes('positionPanelNearFab'), false);
  assert.equal(panel.includes('computeAiPanelPosition'), false);
  assert.equal(panel.includes('handlePanelHeaderPointer'), false);
  assert.equal(panel.includes('PANEL_DRAG_THRESHOLD_PX'), false);
  assert.equal(panel.includes('panelCustomPosition'), false);
  assert.equal(panel.includes('AI_PANEL_POSITION_KEY'), false);
  assert.equal(css.includes('ai-panel-header.is-dragging'), false);
  assert.equal(css.includes('82dvh'), false);
  // The old persisted floating position is dropped on load, never restored.
  assert.match(panel, /removeItem\(AI_PANEL_LEGACY_POSITION_KEY\)/);
  assert.match(panel, /AI_PANEL_LEGACY_POSITION_KEY = 'zeeone\.ai\.panelPosition'/);
  // Viewport change only re-anchors the FAB; CSS moves the panel between
  // the desktop column and the drawer.
  assert.match(panel, /handleViewportChange\(\) \{[\s\S]*?this\.applyDefaultFabPosition\(\);\s*\}/);
});

test('generation shows elapsed time, warms the model in background, and cancels it on generate/close', () => {
  assert.match(panel, /startElapsed\(seconds => \{[\s\S]*?renderGenerating\(seconds\)/);
  assert.match(panel, /formatGeneratingStatus\(seconds, chars\)/);
  assert.match(panel, /characters received/);
  assert.match(panel, /onProgress: \(\{ elapsedMs, chars \}/);
  assert.equal(formatGeneratingStatus(12, 340), 'Generating candidate… (12s · 340 characters received)');
  assert.equal(formatGeneratingStatus(3, 0), 'Generating candidate… (3s)');
  assert.match(panel, /setInterval\(tick, 500\)/);
  assert.match(panel, /maybeStartBackgroundPreload/);
  assert.match(panel, /Warming model .* in the background/);
  assert.match(panel, /warmedConfigKey/);
  assert.match(panel, /cancelBackgroundPreload\(\)/);
  assert.match(panel, /Preparing model .* \(\$\{seconds\}s\)/);
});

test('low_density_for_prompt maps to actionable English copy in errors and preview warnings', () => {
  assert.match(panel, /LOW_DENSITY_WARNING_COPY = 'The model returned a sparse pattern for an intense prompt\. The preview was kept — apply only if you like it, or use the local generator\.'/);
  assert.match(panel, /codes\.includes\('low_density_for_prompt'\)/);
  assert.match(panel, /warning === 'low_density_for_prompt' \? LOW_DENSITY_WARNING_COPY : warning/);
});

test('stall error copy covers only no-output stalls (no total deadline) via Prepare model or local generator', () => {
  assert.equal(STALLED_ERROR_COPY, 'The model stopped responding. Try Prepare model again, or use the local generator.');
  assert.equal(TIMEOUT_ERROR_COPY, STALLED_ERROR_COPY);
  assert.match(TIMEOUT_ERROR_COPY, /stopped responding/);
  assert.match(TIMEOUT_ERROR_COPY, /Prepare model/);
  assert.match(TIMEOUT_ERROR_COPY, /local generator/);
  assert.equal(TIMEOUT_ERROR_COPY.includes('timed out'), false);
  assert.equal(TIMEOUT_ERROR_COPY.includes('shorten the prompt'), false);
  assert.match(panel, /case 'stalled':[\s\S]*?case 'idle_timeout':[\s\S]*?case 'timeout':\s+return TIMEOUT_ERROR_COPY;/);
});

test('response_truncated inside invalid_response maps to output-space copy', () => {
  assert.equal(TRUNCATED_ERROR_COPY, 'The model ran out of output space before finishing the pattern. Try generating again, or use the local generator.');
  assert.match(panel, /case 'invalid_response':\s+if \(error\.validationCode === 'response_truncated'\) \{\s+return formatTruncatedErrorCopy\(error\.receivedChars\);\s+\}/);
  // Without a received size the plain copy is used; with one, it is shown.
  assert.equal(formatTruncatedErrorCopy(undefined), TRUNCATED_ERROR_COPY);
  assert.equal(formatTruncatedErrorCopy(0), TRUNCATED_ERROR_COPY);
  assert.equal(
    formatTruncatedErrorCopy(4211),
    'The model ran out of output space before finishing the pattern (received 4211 chars). Try generating again, or use the local generator.',
  );
});

test('verbose_output maps to specific English copy (thinking off / local generator), keeping truncated/stall copies', () => {
  assert.match(VERBOSE_OUTPUT_ERROR_COPY, /too much output/);
  assert.match(VERBOSE_OUTPUT_ERROR_COPY, /thinking off/);
  assert.match(VERBOSE_OUTPUT_ERROR_COPY, /close the JSON/);
  assert.match(VERBOSE_OUTPUT_ERROR_COPY, /local generator/);
  assert.match(panel, /VERBOSE_OUTPUT_ERROR_COPY = 'The model produced too much output before finishing the pattern\. Try generating again — with thinking off, the model should close the JSON — or use the local generator\.'/);
  assert.match(panel, /codes\.includes\('verbose_output'\)/);
  assert.match(panel, /error\.reason === 'verbose_output'/);
  // Existing copies untouched.
  assert.equal(TRUNCATED_ERROR_COPY, 'The model ran out of output space before finishing the pattern. Try generating again, or use the local generator.');
  assert.equal(STALLED_ERROR_COPY, 'The model stopped responding. Try Prepare model again, or use the local generator.');
});

test('candidate source label distinguishes ollama-intent expansion from direct indices generation', () => {
  assert.match(panel, /result\.source === 'ollama-intent'[\s\S]*?Ollama intent \+ local generator \(\$\{result\.model/);
  assert.match(panel, /Generated by Ollama \(\$\{result\.model/);
  // Local candidates are labelled as not AI-generated, and only ever come
  // from the explicit "Use local generator" button (handleLocalFallback →
  // generateLocal); generate() must never produce source 'local' silently.
  assert.match(panel, /result\.source === 'local'[\s\S]*?local generator[\s\S]*?not AI-generated/);
  assert.match(panel, /handleLocalFallback\(\)[\s\S]*?this\.controller\.generateLocal\(/);
});

test('Enter on any panel form field generates once; buttons keep native Enter, Shift+Enter keeps new line', () => {
  // Decision helper: plain Enter on input/select/textarea only.
  const enter = { key: 'Enter', shiftKey: false };
  const shiftEnter = { key: 'Enter', shiftKey: true };
  const field = (tagName, extra = {}) => ({ tagName, ...extra });
  assert.equal(shouldGenerateOnPanelEnter(enter, field('TEXTAREA')), true); // prompt
  assert.equal(shouldGenerateOnPanelEnter(enter, field('INPUT', { type: 'url' })), true); // Ollama URL
  assert.equal(shouldGenerateOnPanelEnter(enter, field('INPUT', { type: 'text' })), true); // custom model / pattern name
  assert.equal(shouldGenerateOnPanelEnter(enter, field('SELECT')), true); // model / group select
  // Shift+Enter never generates (prompt textarea inserts a new line).
  assert.equal(shouldGenerateOnPanelEnter(shiftEnter, field('TEXTAREA')), false);
  assert.equal(shouldGenerateOnPanelEnter(shiftEnter, field('INPUT', { type: 'text' })), false);
  // Buttons/links/[role="button"] keep their native Enter activation,
  // including content nested inside them (e.g. an icon in a button).
  assert.equal(shouldGenerateOnPanelEnter(enter, field('BUTTON', { type: 'button' })), false);
  assert.equal(shouldGenerateOnPanelEnter(enter, field('A')), false);
  assert.equal(shouldGenerateOnPanelEnter(enter, field('INPUT', { type: 'button' })), false);
  const nestedInButton = { tagName: 'path', closest: sel => (sel.includes('button') ? {} : null) };
  assert.equal(shouldGenerateOnPanelEnter(enter, nestedInButton), false);
  const roleButtonField = { tagName: 'INPUT', type: 'text', closest: sel => (sel.includes('[role="button"]') ? {} : null) };
  assert.equal(shouldGenerateOnPanelEnter(enter, roleButtonField), false);
  // Non-Enter keys / missing event or target never generate.
  assert.equal(shouldGenerateOnPanelEnter({ key: 'a', shiftKey: false }, field('INPUT')), false);
  assert.equal(shouldGenerateOnPanelEnter(null, field('INPUT')), false);
  assert.equal(shouldGenerateOnPanelEnter(enter, null), false);
  assert.equal(shouldGenerateOnPanelEnter(enter, field('SECTION')), false);

  // Wiring: single panel-level (bubbling) handler, old prompt-only handler
  // removed so Enter cannot fire Generate twice.
  assert.match(panel, /this\.panel\.addEventListener\('keydown', event => this\.handlePanelEnter\(event\)\)/);
  assert.equal(panel.includes("this.promptInput.addEventListener('keydown'"), false);
  // Handler swallows the native keypress, guards `generating` (button in
  // Cancel state must not duplicate), then runs the Generate path once.
  const handler = panel.match(/handlePanelEnter\(event\) \{[\s\S]*?\n  \}/);
  assert.ok(handler, 'handlePanelEnter method exists');
  assert.match(handler[0], /shouldGenerateOnPanelEnter\(event, event \? event\.target : null\)/);
  assert.match(handler[0], /event\.preventDefault\(\);/);
  assert.match(handler[0], /if \(this\.generating\) return;/);
  assert.equal((handler[0].match(/this\.handleGenerate\(\)/g) || []).length, 1);
});

test('CSS keeps targets at 44px and lays out header actions / config actions', () => {
  assert.match(css, /\.ai-select \{[^}]*min-height: 44px/);
  assert.match(css, /\.ai-panel-header-actions \{/);
  assert.match(css, /\.ai-config-actions \{/);
  assert.match(css, /\.ai-settings-btn\[aria-expanded="true"\]/);
  assert.match(css, /\.ai-manual-wrap\[hidden\][\s\S]*?display: none !important/);
});
