# Refactor Baseline — P0

## Scope

This document establishes the **P0 baseline** before structural refactors. It is intentionally pragmatic: no behavior change is required by this baseline except explicitly approved fixes.

## Current Baseline (2026-12-01, branch `chore/p0-baseline-dom-contracts`)

- **Branch base:** `develop` @ `0de2f4d7` (`v1.3.3`)
- **Working changes in this branch:**
  - `styles/main.css`: mobile/coarse Tracks modal preview button made square/touch-friendly (`44x44`).
  - `assets/buttons/zeeone-white.jpg`: new untracked asset provided by user, pending inclusion with approved changes.
  - `docs/DOM_CONTRACTS.md`: P0 DOM ID inventory.
  - `docs/REFACTOR_BASELINE_P0.md`: this baseline/checklist.
- **Automated tests:** `npm test` (Node test runner, `tests/*.test.js`) — **102/102 pass** at baseline.
- **Build/bundler:** none; static ES modules loaded by `index.html`.
- **Runtime deps:** none; dev deps include Electron/electron-builder and lamejs.

## Smoke Checklist (manual, run before/after each P0 slice)

Run on desktop (1440×900) and mobile viewport (~390×844), unless noted.

### Startup / Workspace
- [ ] App loads without console error; startup dialog appears.
- [ ] New Project (default kit) creates workspace.
- [ ] New Workspace blank/default options work.
- [ ] Open Workspace `.json` works.
- [ ] Save Workspace writes file; Save As writes new file; auto-save status updates when handle is active.
- [ ] Open Last Workspace works when supported/permission granted.

### Sequencer / Pattern
- [ ] Play/Stop toggles (button and Space). Stop resets playhead.
- [ ] Step toggle on/off works; active step auditions when channel audible.
- [ ] Tempo change updates active pattern BPM.
- [ ] Time signature change resizes grid safely.
- [ ] Clear All steps asks confirmation and supports Undo.
- [ ] Hide All Tracks asks confirmation and supports Undo; preset restore works.
- [ ] Track M/S/Hide/Volume work; hidden tracks are silent.
- [ ] Track reorder by drag grip works; touch reorder works on mobile.

### Patterns / Groups
- [ ] Create/rename/delete group behaves correctly.
- [ ] Create/rename/duplicate/delete/select pattern behaves correctly.
- [ ] Factory pattern restore affects only active factory pattern and supports Undo.
- [ ] Hidden groups toggle works.

### Loop Arrangement
- [ ] Add pattern rows, paint/remove blocks, per-row BPM, clear cells/rows.
- [ ] Loop Mode on plays arrangement; off plays active pattern.
- [ ] Loop export dialog opens and export completes.

### Kits / Samples / Export
- [ ] Load custom drum kit (WAV/MP3 ZIP) works; labels/assignment behave.
- [ ] Assign/remove sample on track behaves; Undo restores sample where supported.
- [ ] Unload Custom Samples restores synth kit and supports Undo.
- [ ] Export Active Pattern: WAV/M4A/MP3 as supported by browser.
- [ ] Export Loop Arrangement: WAV/M4A/MP3 as supported by browser.

### Mobile / Responsive
- [ ] Patterns drawer opens/closes; selecting pattern closes drawer on compact layout.
- [ ] Toolbar More menu exposes controls; no horizontal overflow.
- [ ] Tracks modal preview button is square/touch-friendly (44px target).
- [ ] Track name resizer: quick tap fit, hold-drag resize, quick drag scroll.
- [ ] Volume drawer opens/closes; Escape closes.
- [ ] Modals fit viewport and are scrollable.

## Known Risks / Watchlist

- **`src/app.js`** is a god object (704 lines) wiring audio/state/UI/export/persistence.
- **`src/state/app-state.js`** mixes normalization, domain rules, kit derivation, mixer, arrangement, undo snapshots (1078 lines).
- **DOM contract fragility:** 145 static IDs in `index.html`; many `getElementById` calls in UI constructors.
- **Visual timing:** `Sequencer.scheduleEvent` uses `setTimeout` per scheduled event for playhead/UI sync; audio timing remains AudioContext-based.
- **Render cost:** grid and loop panel do full re-render/replace in several flows.
- **Test gap:** no automated UI/integration/E2E; audio/DOM behavior validated mostly by manual smoke.

## P0 Exit Criteria

- [ ] DOM ID inventory exists and is kept current (`docs/DOM_CONTRACTS.md`).
- [ ] Smoke checklist is executed for every P0 PR.
- [ ] No ID/ARIA contract breakage during HTML extraction slices.
- [ ] `npm test` green on every P0 PR.
- [ ] Any behavior change is intentional, documented, and has regression coverage where practical.
