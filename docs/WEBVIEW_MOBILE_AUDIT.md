# WebView mobile layout audit — M0 baseline

This document records the **M0 baseline** for the responsive/WebView readiness work. It is diagnostic only: no product HTML, CSS or JavaScript was changed. The measurements were taken from the current `develop` commit (`f6c58f1`) served over HTTP and driven in headless Microsoft Edge through CDP.

The raw data is in `C:/Users/User/AppData/Local/Temp/opencode/drum-validation/mobile-layout-baseline.json` (generated `2026-11-30T15:37:13.029Z`). The standalone harness is `C:/Users/User/AppData/Local/Temp/opencode/drum-validation/mobile-layout.mjs`; it is intentionally not registered in `run-all-status.mjs` yet.

## M0 result

| Check | Result |
| --- | --- |
| Page load without uncaught errors across all viewports | PASS |
| No console errors across all viewports | PASS |
| Viewport baselines captured | 7/7 |
| Modal baselines captured per viewport | 12/12 for each viewport |

`4/4 mobile baseline checks passed`. Validation server on port 8765 was stopped.

## Viewport measurements

Overflow values are `scrollWidth - clientWidth` for the relevant container. `modal overflow` counts modal boxes whose bottom is more than 1px below the viewport; it is 0 at every size.

| Viewport | Doc overflow | Toolbar overflow | Matrix overflow | Loop overflow | Sidebar width | Track header | Small touch targets (sample) | Modal overflow |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1440×900 desktop | 0 | 0 | 0 | 0 | 315px | 320px | 60 | 0 |
| 860×740 small desktop | 0 | 343 | 94 | 122 | 225px | 280px | 60 | 0 |
| 768×1024 tablet | 0 | 435 | 140 | 206 | 225px | 280px | 60 | 0 |
| 430×932 phone large | 0 | 773 | 309 | 552 | 225px | 280px | 60 | 0 |
| 390×844 phone | 0 | 813 | 329 | 592 | 225px | 280px | 60 | 0 |
| 360×780 phone small | 0 | 843 | 344 | 622 | 225px | 280px | 60 | 0 |
| 844×390 landscape | 0 | 359 | 102 | 138 | 225px | 280px | 60 | 0 |

The `small touch targets` value is capped at 60 by the harness, so it should be read as **at least 60 sampled elements** below 44×44 px, not the full count. Examples include `menuFileBtn` 45×27, `btnToggleTopbar` 29×29, `tempoNumber` 52×21, `tempoSlider` 145×5, `timeSigSelect` 84×28, `btnNewGroup` 57×21 and `btnNewPattern` 63×21.

## Key findings

### 1. The page itself does not scroll; internal regions do

`document.scrollingElement.scrollWidth` equals `clientWidth` in every viewport because `styles/main.css` sets `body { height: 100vh; overflow: hidden; }`. The overflow is carried by internal containers:

- `.main-toolbar` has `overflow-x: auto` and a `scrollWidth` of 1203px at `<=860px`. The controls remain reachable by horizontal scrolling, but the toolbar is 77px tall instead of its 70px minimum because content wraps/increases height at narrow widths.
- `.matrix-viewport` scrolls horizontally/vertically. Its `clientWidth` collapses to 171px at 430px, 131px at 390px, 101px at 360px and 585px in landscape, while `.matrix-table` keeps `min-width: 760px`.
- `.loop-grid-viewport` has a `scrollWidth` of 956px at all non-desktop sizes. At 390×844 and 360×780 its `clientHeight` is **0**, so the loop grid is effectively invisible even though the panel is 176px tall.
- The sidebar keeps 225px at the existing 860px breakpoint. This consumes a large share of a phone viewport before the matrix and loop get space.

This confirms the planned order: viewport/safe-area foundation first, then toolbar/sidebar, then grid/loop.

### 2. Existing responsive support is minimal

Only four `@media` rules exist before this work:

- `styles/sequencer.css:466` — `max-width: 860px`
- `styles/controls.css:837` — `max-width: 860px`
- `styles/loop.css:581` — `max-height: 760px`
- `styles/donation.css:71` — `prefers-reduced-motion`

There is no `dvh`, `env(safe-area-inset-*)`, `viewport-fit=cover`, or `touch-action` rule in the current CSS. `CSS.supports('padding-top', 'env(safe-area-inset-top, 0px)')` is true in headless Edge, but that only proves syntax support; it is not a real notch/status-bar test.

### 3. Modals fit, but their bodies rely on internal scrolling

Twelve modals were measured at each viewport: `confirmModal`, `exportFormatModal`, `loopPatternModal`, `clearLoopModal`, `tracksModal`, `itemEditorModal`, `kitModal`, `kitImportModal`, `donationModal`, `helpModal`, `startupModal` and `newWorkspaceModal`.

- No modal box extends below the viewport in the baseline.
- `.modal-body` already has `overflow-y: auto`, so long content scrolls inside the box.
- `helpModal` needs internal scrolling at every size: body `clientHeight`/`scrollHeight` is 664/1090 at 1440×900, 606/1454 at 390×844 and 552/1550 at 360×780.
- In 844×390 landscape, `exportFormatModal`, `donationModal` and `helpModal` are 332px high, top 29px, bottom 361px — only 29px of vertical margin. Safe-area insets or a virtual keyboard could push these into the cutout area.

M4 should therefore focus on `dvh`, safe areas, footer reachability and touch-target sizing rather than rebuilding the dialogs.

### 4. Audio and persistence context

- `AudioEngine.ensureStarted()` / `resumeIfSuspended()` already call `AudioContext.resume()`, and `Sequencer.start()` awaits `ensureStarted()`. There is still no global first-gesture unlock, which matters for iOS WKWebView.
- Workspace persistence uses File System Access API + IndexedDB handles, with a JSON download fallback. There is no `localStorage` autosave, so the WebView plan must validate the fallback and IndexedDB availability rather than assume local storage.
- Fonts and icons are local under `assets/`. The Ko-fi iframe is feature-flagged off, so no remote asset is required in the default app path.

## Risks confirmed by the baseline

- Fixing root overflow alone would hide the real problems; the internal scroll regions must be measured separately at every milestone.
- Compressing the matrix or loop too far will make 23 tracks and 32 loop beats unusable. Prefer controlled horizontal scrolling over extreme shrinking.
- `viewport-fit=cover` without matching safe-area padding will move content under the status bar/cutout.
- `100vh` can include browser chrome in mobile WebViews; `dvh` needs a `vh` fallback.
- The loop viewport with `clientHeight: 0` on common phone sizes is a functional regression risk, not only a cosmetic one.
- HTML5 drag/drop used for row reorder does not work reliably on touch; M3 must keep desktop behavior and add a separate touch-safe path.
- The existing `user-select: none` global rule can interfere with text inputs in modals; M2/M4 should add a narrow exception for `input, textarea`.

## Gate to M1

Before changing UI code, confirm the baseline document and harness results. M1 will touch only `index.html`, `styles/main.css` and `styles/themes.css` to add `viewport-fit=cover`, `dvh` with fallback, safe-area variables and internal overscroll containment. Acceptance for M1:

- root and internal overflow do not regress from the values above;
- no content is hidden by a simulated notch/status bar;
- landscape at 844×390 keeps loop and modal content reachable;
- `npm test` remains green and the visual diff remains 0 at desktop size.

## M1 implementation (applied)

M1 kept the changes to the responsive foundation:

- `index.html`: `viewport-fit=cover` added to the existing viewport meta, with zoom left enabled.
- `styles/themes.css`: `--safe-top`, `--safe-right`, `--safe-bottom` and `--safe-left` tokens using `env(safe-area-inset-*, 0px)`.
- `styles/main.css`: `100vh` fallback followed by `100dvh`; safe-area padding on the app shell; safe-area padding on `.modal-backdrop`; safe-area offsets on `.toast`; `overscroll-behavior: contain` on the toolbar, patterns scroll, matrix, loop and modal body.
- The modal `max-height` keeps `85vh` as fallback and uses `min(85vh, calc(100dvh - 32px - safe areas))` where supported, so desktop and no-notch rendering stay unchanged.

Verification after M1:

| Check | Result |
| --- | --- |
| Mobile layout harness (`5/5` checks) | PASS |
| Viewport/modal overflow vs M0 | Unchanged at all 7 viewports |
| `npm test` | 102/102 |
| `run-all-status.mjs` | 13 harnesses, all status 0 |
| Visual comparison at 1440×900 | 0 computed-style differences, 0 / 1,296,000 changed pixels |
| Console/runtime errors | None |

The M1 report is `C:/Users/User/AppData/Local/Temp/opencode/drum-validation/mobile-layout-M1.json`; the pre-M0 snapshot is preserved as `mobile-layout-baseline-M0.json`. Headless emulation confirms the CSS tokens and `viewport-fit` declaration, but a real notch/cutout and virtual keyboard still need a device/emulator check in the final WebView gate.

## M2 implementation (applied)

M2 targeted the toolbar and pattern sidebar at `<=640px` without changing desktop layout:

- Toolbar gaps/padding were reduced, horizontal `scroll-snap-type: x proximity` was added, and `#btnDonation` no longer relies on a large `margin-left: auto` inside the scrolling strip.
- Collapse toggles, sidebar action buttons, group icon buttons, search box and pattern rows now have at least 44px touch height; pattern rows stay fully selectable.
- The pattern sidebar starts as a 42px rail on phone-width cold starts and expands to a fluid `clamp(190px, min(52vw, --sidebar-width), 315px)` through the existing toggle. Desktop, tablet and landscape startup behavior is unchanged.
- Splitter hit areas were enlarged with `touch-action: none`, while their visual line stays the same.

Overflow change versus M1 (the loop is intentionally unchanged and belongs to M3):

| Viewport | Toolbar M1 → M2 | Matrix M1 → M2 | Loop M1 → M2 | Sidebar M1 → M2 |
| --- | ---: | ---: | ---: | ---: |
| 1440×900 desktop | 0 → 0 | 0 → 0 | 0 → 0 | 315px → 315px |
| 860×740 small desktop | 343 → 343 | 94 → 94 | 122 → 122 | 225px → 225px |
| 768×1024 tablet | 435 → 435 | 140 → 140 | 206 → 206 | 225px → 225px |
| 430×932 phone large | 773 → 677 | 309 → 217 | 552 → 552 | 225px → 42px |
| 390×844 phone | 813 → 717 | 329 → 237 | 592 → 592 | 225px → 42px |
| 360×780 phone small | 843 → 747 | 344 → 252 | 622 → 622 | 225px → 42px |
| 844×390 landscape | 359 → 359 | 102 → 102 | 138 → 138 | 225px → 225px |

Verification after M2:

| Check | Result |
| --- | --- |
| Mobile layout harness (`6/6` checks, including rail default and expanded touch targets) | PASS |
| `npm test` | 102/102 |
| `run-all-status.mjs` | 13 harnesses, all status 0 |
| Visual comparison at 1440×900 | 0 computed-style differences, 0 / 1,296,000 changed pixels |
| Console/runtime errors | None |

The M2 report is `C:/Users/User/AppData/Local/Temp/opencode/drum-validation/mobile-layout-M2.json`. The harness now reloads at each viewport so viewport-dependent startup behavior is covered; its injected page script was wrapped in an IIFE to keep repeated reloads clean.

## M3 implementation (applied)

M3 covered the sequencer matrix, bottom loop arrangement and touch-safe row reordering. Desktop, tablet and landscape layouts are unchanged; all sizing rules are inside `max-width: 640px` (plus the existing `max-height: 760px` toolbar rule for landscape).

- `.matrix-viewport` and `.loop-grid-viewport` use `touch-action: pan-x pan-y`; `.step-pad` and `.loop-cell` use `touch-action: manipulation`; the reorder grip uses `touch-action: none`.
- Mobile rows are 40px high. The matrix viewport is left-aligned so the track header cannot scroll behind the finger, and the header width is `clamp(240px, min(72vw, --track-header-width), 280px)` so the grip stays clear of the volume/control cluster. The matrix still scrolls horizontally inside its own viewport; the document itself never scrolls.
- The loop panel uses `clamp(150px, 24dvh, 220px)` for its height, 18px cells and a 110px label column. Its toolbar is nowrap with horizontal scrolling, and loop buttons are at least 32px high / 44px wide on phones.
- `SequencerGrid` now binds a pointer session to the existing drag grip for `touch`/`pen` pointers. Mouse input still uses the original HTML5 drag/drop path. The touch path captures the pointer, reuses `.drop-before` / `.drop-after`, calls `state.moveTrack(source, target, after)`, re-renders and shows the same toast as desktop.
- A `body.reordering-track` class disables selection and shows the grabbing cursor only while a touch reorder is active.

Overflow and loop visibility versus M2:

| Viewport | Matrix M2 → M3 | Loop M2 → M3 | Loop viewport height M2 → M3 |
| --- | ---: | ---: | ---: |
| 1440×900 desktop | 0 → 0 | 0 → 0 | 104 → 104px |
| 860×740 small desktop | 94 → 94 | 122 → 122 | 68 → 68px |
| 768×1024 tablet | 140 → 140 | 206 → 206 | 96 → 96px |
| 430×932 phone large | 217 → 326 | 552 → 290 | 0 → 112px |
| 390×844 phone | 237 → 366 | 592 → 330 | 0 → 83px |
| 360×780 phone small | 252 → 375 | 622 → 368 | 0 → 67px |
| 844×390 landscape | 102 → 102 | 138 → 138 | 68 → 68px |

The matrix overflow increases because the mobile name column was widened enough to keep the 24×32px grip independently hittable; the overflow remains contained in `.matrix-viewport` and no document overflow was introduced. The loop overflow drops by roughly 45% and, more importantly, the loop viewport is no longer zero-height on phones.

Verification after M3:

| Check | Result |
| --- | --- |
| Mobile layout harness (`8/8` checks) | PASS |
| Synthetic touch drag on the row grip reorders visible tracks | PASS at 430px, 390px and 360px |
| `npm test` | 102/102 |
| `run-all-status.mjs` | 13 harnesses, all status 0 |
| Visual comparison at 1440×900 | 0 computed-style differences, 0 / 1,296,000 changed pixels |
| Console/runtime errors | None |

The M3 report is `C:/Users/User/AppData/Local/Temp/opencode/drum-validation/mobile-layout-M3.json`. The harness now adds one loop row before measuring loop cells and performs a synthetic CDP touch drag from the first row's grip to the third row, verifying the DOM order after release.

## M4 implementation (applied)

M4 focused on modal safe areas, footer reachability and 44px touch targets. It uses `@media (pointer: coarse) and (max-width: 900px)` for touch sizing, so mouse-driven desktop layouts keep their original dimensions even at narrower widths.

- Buttons, selects, text inputs and textareas now have at least 44px height on coarse-pointer devices. Native checkboxes/radios are intentionally excluded because their containing rows are the touch target.
- Sliders keep their thin visual track but expose a 44px-high input hit area using `::-webkit-slider-runnable-track` / `::-moz-range-track` and larger thumbs. Track rows grow to 48px and the name column to `clamp(320px, min(82vw, 360px), 360px)` so the reorder grip stays clear of the enlarged controls.
- Modal headers/footers are non-shrinking and modal bodies use `min-height: 0`, so the body scrolls instead of pushing the footer out of view. Phone and short-viewport modals use tighter header/body/footer padding.
- Short viewports (`max-height: 560px`) cap modal height at `80dvh` and keep `20px + safe-area` padding on both vertical edges. In 844×390 landscape emulation this gives 39px top/bottom gaps and a footer bottom of 350px inside a 390px viewport.
- `input`, `textarea` and `select` now restore `user-select: text`, overriding the shell-wide selection lock so values can be selected in WebViews.

Touch-target counts (visible controls, both sidebar states):

| Viewport | Coarse pointer | Small targets M3 → M4 |
| --- | --- | ---: |
| Tablet 768×1024 | yes | at least 60 sampled → 0 |
| Phone large 430×932 | yes | at least 60 sampled → 0 |
| Phone 390×844 | yes | at least 60 sampled → 0 |
| Phone small 360×780 | yes | at least 60 sampled → 0 |
| Landscape 844×390 | yes | at least 60 sampled → 0 |
| Desktop 1440×900 | no | unchanged mouse layout |
| Small desktop 860×740 | no | unchanged mouse layout |

Matrix overflow increased on phones because the enlarged row controls need a wider name column; it remains contained inside `.matrix-viewport` and does not create document overflow. At 390×844 it moves from 366px to 406px; at 360×780 from 375px to 436px.

Verification after M4:

| Check | Result |
| --- | --- |
| Mobile layout harness (`13/13` checks) | PASS |
| Touch-target count on all coarse-pointer viewports | 0 below 44px |
| Landscape modal top/bottom gaps | >=39px for all 12 dialogs |
| `npm test` | 102/102 |
| `run-all-status.mjs` | 13 harnesses, all status 0 |
| Visual comparison at 1440×900 | 0 computed-style differences, 0 / 1,296,000 changed pixels |
| Console/runtime errors | None |

The M4 report is `C:/Users/User/AppData/Local/Temp/opencode/drum-validation/mobile-layout-M4.json`. A real device/emulator check is still required for the virtual keyboard and physical cutout insets; the harness validates the CSS tokens, coarse-pointer behavior and geometry only.

## M5 implementation (applied)

M5 closed the audio/WebView gap and added integration documentation.

- `AudioEngine.installFirstGestureUnlock()` is called from `DrumMachineApp.init()`. It listens once, in capture/passive mode, for `pointerdown`, `touchstart` and `keydown` on `window`. The first event calls `ensureStarted()`, removes all three listeners and schedules no note. The existing `initialization` promise still prevents duplicate contexts, and Play/audition/sample load continue to call `ensureStarted()` directly.
- `docs/WEBVIEW_INTEGRATION.md` is new: it covers WKWebView loading and settings, the gesture unlock, safe areas, file-picker fallbacks, IndexedDB handle behavior, local assets and the Ko-fi feature flag.
- `docs/AUDIO_ENGINE.md` now documents the global unlock and its silent `.catch(() => {})` failure path.

The harness was extended with a real CDP touch in a `390×844` mobile viewport. To avoid counting the same context once per injected instrumentation script, the injected audio probe is now guarded per document. The M5 measurements are:

| Measurement | Result |
| --- | ---: |
| `AudioContext` instances after first touch | 1 |
| Context state after first touch | `running` |
| Notes scheduled by the unlock itself | 0 |
| Contexts after a second touch | 1 (listeners removed / deduped) |
| Contexts after Play | 1 |
| Notes scheduled after Play | 3 |
| Playback active after Play | true |

Verification after M5:

| Check | Result |
| --- | --- |
| Mobile layout harness (`15/15` checks) | PASS |
| `npm test` | 102/102 |
| `run-all-status.mjs` | 13 harnesses, all status 0 |
| Visual comparison at 1440×900 | 0 computed-style differences, 0 / 1,296,000 changed pixels |
| Console/runtime errors | None |

The M5 report is `C:/Users/User/AppData/Local/Temp/opencode/drum-validation/mobile-layout-M5.json`. Headless touch emulation confirms gesture wiring only; an actual iOS/Android device is still needed to confirm audible output, cutout insets, virtual keyboard and native file-download handling.

## M6 implementation (applied)

M6 was the final milestone: persistence and offline hardening.

- Debounced auto-save now reports a blocked write once with a "Use Save As to retry" hint, keeps retrying silently on later mutations, and clears the notice after the next successful write. This avoids toast storms when a WebView download or native file write is repeatedly denied.
- `openLast()` validates the stored handle shape before using it. A stale or non-cloneable IndexedDB handle produces "No usable recent workspace to open" instead of a raw `TypeError`.
- The lazy MP3 encoder import clears its cached promise on failure. An offline first attempt fails with "MP3 encoder could not be loaded. Check the connection and try again."; selecting MP3 again after connectivity returns succeeds without reloading the page.
- `docs/WEBVIEW_INTEGRATION.md` gained an offline-behavior section and documents both failure paths. `docs/AUDIO_ENGINE.md` records the encoder retry.

The harness now uses CDP network emulation after the M5 audio checks:

| Measurement | Result |
| --- | --- |
| Step toggle while offline | changed state, no asset requests |
| Playback while offline | scheduled 2 more notes, transport active |
| Asset requests during offline editing/playback | 0 |
| MP3 export while offline | actionable encoder-load message |
| MP3 export after network restored | `Exported MP3: zeeone_rock_1_100bpm.mp3` |

Verification after M6:

| Check | Result |
| --- | --- |
| Mobile layout harness (`17/17` checks) | PASS |
| `npm test` | 103/103 (new auto-save recovery test) |
| `run-all-status.mjs` | 13 harnesses, all status 0 |
| Visual comparison at 1440×900 | 0 computed-style differences, 0 / 1,296,000 changed pixels |
| Console/runtime errors | None beyond the deliberately blocked offline module request |

The M6 report is `C:/Users/User/AppData/Local/Temp/opencode/drum-validation/mobile-layout-M6.json`. The rollout is complete; only the real-device/WebView release gate remains. The executable checklist is [WEBVIEW_RELEASE_GATE.md](WEBVIEW_RELEASE_GATE.md).

## Post-rollout fix: resizing without a reload

The headless harness reloaded the page at every viewport, which hid a real-world failure: Chrome/Edge's **device toolbar resizes the viewport without reloading**. `DrumMachineApp` computed the phone rail default once in its constructor (`window.innerWidth <= 640`), so a page opened at desktop width kept the 315px sidebar after switching to a phone preset. CSS media queries applied, but the grid was squeezed to 161px at 390px width — the panels looked stacked on top of each other.

Reproduced with CDP using the exact same server as `npm start`, first at 1440×900 and then at 390×844 with DPR 3, touch input and a mobile user agent, with no reload between the two:

| State | Sidebar | Matrix width |
| --- | ---: | ---: |
| 1440×900 desktop load | 315px | 1099px |
| 390×844 device toolbar, no reload (before fix) | 203px | 161px |
| 390×844 after reload | 42px | 322px |
| 390×844 device toolbar, no reload (after fix) | 42px | 322px |

`DrumMachineApp` now tracks the compact breakpoint and listens for `resize`. Entering phone width collapses the rail and leaving it restores the state that was active before the switch. A manual toggle is kept as the user's choice and is not overwritten while the width stays in the same range. The collapse logic was centralized in `setSidebarCollapsed()` so the toggle button, the DOM class and the controls aria state cannot drift apart.

The harness adds a live-resize scenario after the audio checks: it loads at 1440, switches to 390 without reloading, and asserts the rail is 42px and the matrix is at least 300px. Verification after the fix: mobile harness **18/18**, `npm test` **103/103**, `run-all-status.mjs` 13 harnesses all status 0, visual comparison at 1440×900 unchanged (0 / 1,296,000 pixels). The report is `C:/Users/User/AppData/Local/Temp/opencode/drum-validation/mobile-layout-resize-fix.json`.

## M7 implementation (applied)

M7 addressed the mobile UX feedback that the responsive layout was functional but dense. On `<=640px`, the app now uses a stacked layout and drawer navigation; desktop/tablet/landscape behavior remains unchanged.

- **Stacked layout**: `.workspace` becomes a vertical column (`overflow-y: auto`), the sidebar splitter is hidden, and the drum grid and loop panel stack full-width.
- **Patterns drawer**: the pattern sidebar becomes a fixed left drawer (off-canvas by default). A `Patterns` toolbar button opens it; backdrop click, Escape, or selecting a pattern closes it. The old 42px rail is no longer used on phone width.
- **Compact toolbar**: toolbar wraps on mobile. Always-visible controls are Patterns, Play, Stop, Tempo, and More. File/clear/Time Signature/Master Volume/Donation move behind `More`. No horizontal toolbar scroll-snap.
- **Layout safety**: the tempo range had a specificity bug causing 16px document overflow at 390px; fixed with `input[type="range"].orange-range` scoped under `.control-box--tempo` and `max-width: 100%`.

Verification after M7:

| Check | Result |
| --- | --- |
| Mobile layout harness (`18/18` checks, M7 drawer/toolbar assertions) | PASS |
| `npm test` | 102/102 |
| `run-all-status.mjs` | 13 harnesses, all status 0 |
| Visual comparison at 1440×900 | 0 computed-style differences, 0 / 1,296,000 changed pixels |
| Console/runtime errors | None |

The M7 report is `C:/Users/User/AppData/Local/Temp/opencode/drum-validation/mobile-layout-baseline.json`.

## Post-M7 smartphone UX polish (applied)

Follow-up fixes for real smartphone view (`<=640px` / coarse pointer):

- **Square steps**: coarse mobile step pads use fixed 44×44 sizing for clearer tapping/editing.
- **Track actions menu**: Mute/Solo/Load/Hide moved behind a per-row 3-dots menu on mobile; desktop keeps inline buttons.
- **Track name resize**: mobile header width clamp now respects `--track-header-width` and allows drag resize up to `vw - 96px`, so long kit names can be revealed.
- **Loop actions menu**: Clear Loop and Export Loop moved behind a 3-dots menu on mobile; Loop Mode and +Pattern remain visible.
- **Toolbar readability**: Tempo shows label/BPM readout on mobile and remains flexible in row 1; Time Signature, Master Volume, and Pay me remain behind More with wrapped, full-width layout when expanded.

Validation: `npm test` 102/102; mobile harness 18/18; `run-all-status.mjs` 13/13 status 0; visual 1440×900 = 0 px diff.
