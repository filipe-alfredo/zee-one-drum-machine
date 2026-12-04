# Roadmap

Product direction and prioritized feature plan for the ZeeOne Drum Machine.

## Context

ZeeOne is a browser-first, zero-runtime-dependency drum machine. Electron is an optional desktop shell and Capacitor optional mobile shell. Current capabilities: pattern sequencer, loop arrangement (up to 512 beats), 24 factory patterns, 23 synth tracks, sample tracks via ZIP import, WAV/M4A/MP3 export, workspace JSON save/open, undo, and donation flows.

## Guiding principles

1. Browser-first and local-first: no backend, no runtime dependencies, no data exfiltration.
2. Desktop/tablet/landscape identity preserved; mobile must not regress desktop.
3. Security posture (private vulnerability reporting, scoped IPC authorization) stays non-negotiable.

## Necessary features (gaps)

### N1 — MIDI export and input synchronization (P0)

- Export patterns/loops to Standard MIDI (`.mid`) with note events derived from synth + sample tracks.
- Web MIDI API input for hardware sequencing control.
- **Gain:** High — integrates with existing DAW/hardware ecosystems; removes biggest pro-workflow friction.

### N2 — Per-track sample layering (P1)

- Allow multiple samples or synth layers per drum track (e.g., layered hits) instead of one sample per track.
- **Gain:** High — creative flexibility for advanced kits; necessary for richer compositions.

## Innovation opportunities

### I1 — Humanized groove engine (P1)

- Swing, velocity randomization, groove presets/templates.
- **Gain:** Medium — musical feel and replayability.

### I2 — Generative pattern assistant (P2)

- Seed-based or learned pattern generation for rapid ideation.
- **Gain:** Medium — onboarding/engagement.

### I3 — Live performance mode (P2)

- Setlist/cue playback, tap tempo, loop cue.
- **Gain:** Medium — performer workflow.

## Prioritized roadmap

| Order | Item | Tier | Gain | Rationale |
| --- | --- | --- | --- | --- |
| 1 | N1 MIDI export + input sync | P0 | High | Workflow integration; closes pro gap |
| 2 | N2 per-track sample layering | P1 | High | Creative capacity |
| 3 | I1 humanized groove engine | P1 | Medium | Feel |
| 4 | I2 generative pattern assistant | P2 | Medium | Engagement |
| 5 | I3 live performance mode | P2 | Medium | Niche/performance |

## Non-goals / guardrails

- No backend dependency for core features.
- Keep local-first persistence.
- No regression of desktop/tablet/landscape identity.

## Open questions

- Scope of MIDI export: pattern vs. loop vs. song arrangement.
- Sample licensing implications for new layering features.
