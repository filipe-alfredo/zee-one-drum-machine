# Validation

## Automated checks

Run from the repository root:

```bat
npm test
```

The test suite uses Node's built-in test runner (`node --test "tests/*.test.js"`). It covers core logic (state, sequencer/arrangement/mixer, kit/sample/ZIP helpers, export encoders, workspace persistence helpers) and includes a mobile/CDP smoke test.

## Smoke test (mobile/CDP)

- File: `tests/smoke-mobile-cdp.test.js`
- Launches a headless Edge/Chrome via CDP when available.
- Emulates a mobile viewport and checks key app shell elements render, including mobile sidebar-collapsed default.
- **Skips automatically** when no CDP browser or WebSocket support is available.

## Manual smoke checklist

Before release, validate the main flows in a desktop browser and a mobile viewport:

- Startup dialog: New Project, Open Workspace, Open Last Workspace (when supported).
- Playback: play/stop, tempo/signature changes, playhead, mute/solo/volume.
- Pattern/group CRUD, factory pattern restore, undo toasts where provided.
- Loop arrangement: add rows, paint/remove blocks, per-row BPM, Loop Mode, loop export.
- Kit/sample: ZIP import, assign/remove sample, unload samples, undo.
- Export: active pattern and loop in supported formats (WAV/M4A/MP3).
- Workspace persistence: save/save as, reopen, auto-save to same handle/path when supported.
- Mobile/responsive: no horizontal overflow, sidebar behavior, touch targets, modals usable.

## Notes

- Native file picker/handle behavior is browser/platform dependent; tests stub these APIs where needed.
- Real-device WebView checks are still required for release confidence; see `docs/WEBVIEW_RELEASE_GATE.md`.
