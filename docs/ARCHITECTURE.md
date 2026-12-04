# Architecture

## Overview

The app is a static ES Module project with no framework, bundler, or runtime dependency. The only vendored external code is the LGPL LAME encoder (`src/vendor/lamejs.js`), imported lazily for MP3 export.

## Composition

- `index.html`: static markup and a single module entrypoint (`src/app.js`).
- `src/app.js`: thin bootstrap. Loads UI templates (`src/ui/templates/load-templates.js`) and starts `DrumMachineApp`.
- `src/app/drum-machine-app.js`: main composition root. Creates state/audio/UI/services, wires callbacks, and owns high-level orchestration.
- Extracted app controllers:
  - `src/app/export-controller.js`: pattern/loop export flow.
  - `src/app/view-controller.js`: sidebar/topbar/loop layout state.
  - `src/app/playback-controller.js`: play/stop/preview and loop-mode playback switching.
  - `src/app/kit-actions-controller.js`: visibility preset, clear kit/all, sample remove/restore/unload.
  - `src/app/undoable-actions.js`: capture/apply/undo snapshots for destructive kit/visibility/pattern actions.
- Audio export pipeline:
  - `src/audio/export-audio.js`: shared offline render + format dispatch.
  - `src/audio/export-formats.js`: WAV/M4A/MP3 descriptors.
  - `src/audio/instrument-renderers.js`: synthesis renderers per instrument.

## Layers

| Layer | Main modules | Responsibility |
| --- | --- | --- |
| State | `src/state/app-state.js`, `src/state/workspace-model.js`, `src/state/workspace-file.js`, `src/state/workspace/*`, `src/state/*-operations.js` | Workspace model, normalization, CRUD, undo snapshots, file persistence/handles. |
| Audio/timing | `src/audio/*`, `src/sequencer/*` | Web Audio engine, synthesis/sample playback, scheduler, mixer, offline render, WAV/M4A/MP3 encoding. |
| Kits | `src/kits/*` | Instrument definitions, kit loading/decoding, sample cache, ZIP handling, sample data. |
| UI | `src/ui/*` | DOM rendering/event handling. UI modules receive dependencies/callbacks; no storage logic. Includes `src/ui/grid/*` submodules for track menu/reorder/volume drawer. |
| Utils | `src/utils/*` | DOM helpers, clamping/IDs, file output/save targets. |

## Key flows

- **Startup**: `app.js` loads templates, creates `DrumMachineApp`, calls `init()`. UI renders factory workspace; startup dialog chooses New/Open/Open Last.
- **State changes**: UI callback -> `DrumMachineApp`/controller -> `AppState` mutation -> targeted UI refresh. `AppState` notifies `WorkspaceFileController`; persistence is file-based (no `localStorage` autosave).
- **Playback**: `Sequencer` schedules audio ahead with AudioContext time. Visual playhead updates are drained by a RAF loop from a scheduled visual queue (coalesced to latest due event).
- **Export**: export controller requests save target first (user activation), renders offline audio, encodes WAV/MP3/M4A, writes to selected target/download fallback.
- **Workspaces**: Chrome/Edge/Electron can keep a writable handle/path for auto-save to the same file. Browsers without picker fall back to download/reopen.

## Repository layout

```text
index.html      Static markup and module entry
src/app.js      Bootstrap
src/app/        App controllers and DrumMachineApp (+ undoable actions)
src/audio/      Engine, export render/encoders, instrument renderers, sample playback
src/sequencer/  Clock, sequencer, pattern/arrangement/mixer/factory patterns
src/kits/       Instruments, kit loading, ZIP, sample data/cache
src/state/      AppState, workspace file/model, operations, desktop/handle backends
src/ui/         Grid, panels, dialogs, controls, templates, grid submodules
src/utils/      DOM, helpers, file output
styles/         CSS
assets/         Fonts/icons/static assets
electron/       Optional desktop shell
scripts/        Dev server
tests/          Node tests (logic + smoke CDP)
docs/           User/developer docs
```
