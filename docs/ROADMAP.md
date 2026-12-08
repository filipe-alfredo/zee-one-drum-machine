# Roadmap

Product direction and prioritized feature plan for the ZeeOne Drum Machine.

## Context

ZeeOne is a browser-first, zero-runtime-dependency drum machine. Electron is an optional desktop shell and Capacitor optional mobile shell. Current capabilities through v1.5.1: pattern sequencer, loop arrangement (up to 512 beats), 24 factory patterns, 23 synth tracks, sample tracks via ZIP import, per-track sample layering, humanized groove engine, seed-based pattern generator, live performance controls (MVP), Standard MIDI (`.mid`) export, WAV/M4A/MP3 export, workspace JSON save/open, undo, and donation flows.

**Not yet delivered:** Web MIDI input and synchronization (MIDI clock/sync). MIDI support today is export-only; input/sync is the residual P0 item below (N1-R), not a shipped capability.

## Guiding principles

1. Browser-first and local-first: no backend, no runtime dependencies, no data exfiltration.
2. Desktop/tablet/landscape identity preserved; mobile must not regress desktop.
3. Security posture (private vulnerability reporting, scoped IPC authorization) stays non-negotiable.

Additional guardrails in force: no desktop/mobile regression, and no toolbar clutter — new controls must not pollute the primary toolbar.

## Shipped through v1.5.1

| Version | Item | Status |
| --- | --- | --- |
| v1.4.0 | N1 — MIDI export (partial) | Shipped: Standard MIDI (`.mid`) export. Residual: Web MIDI input/synchronization — see P0-1 (N1-R). |
| v1.4.0 | N2 — Per-track sample layering | Shipped |
| v1.4.0 | I1 — Humanized groove engine | Shipped |
| v1.5.0 | I2 — Generative pattern assistant (MVP) | Shipped as seed-based generator MVP; local copilot v2 is P0-2 below |
| v1.5.0 | I3 — Live performance controls (MVP) | Shipped as MVP; full stage mode is P1 below |
| v1.5.1 | Responsive/UI polish | Shipped: toolbar restoration, More / Groove & Time / Performance grouping, loop More controls |

## Next level vision

A complete local creative loop — **Create → Refine → Perform → Share** — across six pillars:

- **Local copilot:** an explainable in-browser partner that extends the shipped generator, instead of replacing the musician.
- **DAW/hardware ecosystem:** two-way MIDI, so ZeeOne both exports to and plays with external rigs.
- **Professional performance:** stage-ready playback and control mapping.
- **Local-first sharing:** patterns and kits move between people/devices without accounts or a server.
- **Musical depth:** richer groove, sampling, and arrangement tools.
- **Learn and include:** guided onboarding, a browsable library, and essential accessibility.

## Prioritized roadmap

Proposals only — nothing in this table is implemented yet. Completed items were moved to "Shipped through v1.5.1" above.

| Order | Item | Tier | Gain | MVP/Rationale |
| --- | --- | --- | --- | --- |
| 1 | MIDI input & synchronization | P0 | High | Web MIDI input + clock sync; closes the residual gap left by export-only MIDI (see Shipped) |
| 2 | Local creative copilot v2 | P0 | High | Variations/fills of the current pattern with ghost-note preview, A/B, apply/discard, and undo; explainable evolution of the shipped seed generator |
| 3 | Local-first sharing/portability | P0 | High | Pattern code/link with preview; versioned bundles reviewed before import |
| 4 | Guided onboarding + library + essential accessibility | P0 | Medium | First-run guidance; favorites/recents/audition in the sidebar; essential accessibility and layout preferences |
| 5 | Live Pro / Stage Mode with MIDI "learn" mapping | P1 | High | Builds on the shipped performance-controls MVP; learn-mode control mapping for performance rigs |
| 6 | Local sample intelligence | P1 | Medium | Trim/slice/pitch per step, fully on-device |
| 7 | Groove library | P1 | Medium | Import grooves from `.mid`; Euclidean groove generation |
| 8 | Command palette (L1) | P1 | Medium | Keyboard-first command access without adding toolbar surface |
| 9 | Practice mode | P1 | Low | Rehearsal/count-in aids for performers and learners |
| 10 | Lightweight local natural language | P2 | Medium | Closed set of intents only (e.g. fixed command phrases); no generative LLM |
| 11 | External BYO assistant (opt-in, late, security-gated) | P2 | Medium | Off by default; never receives audio or the full workspace; requires explicit security review before any implementation |
| 12 | Async collaboration via diffs | P2 | Low | Share pattern diffs for review/merge; no realtime server |
| 13 | QR handoff | P2 | Low | Deferrable; only if pattern-code sharing proves insufficient |

## Non-goals / guardrails

- No backend, account system, or telemetry for core features; local-first persistence stays.
- No cloud AI by default and no bundled LLM. Any external BYO assistant (P2-11) is opt-in, late, off by default, and gated by explicit security review; it must never receive audio or the full workspace.
- No permanent chat surface in the toolbar.
- No realtime server-based collaboration; async diffs only.
- No marketplace or login.
- No regression of desktop/tablet/landscape identity; mobile must not regress desktop.
- Security posture (private vulnerability reporting, scoped IPC authorization) stays non-negotiable.

## Open questions

- MIDI clock role: should ZeeOne act as master, slave, or both?
- Which browsers are targeted for Web MIDI, given uneven API support?
- Who is the primary audience for the local copilot — beginners or advanced users?
- May sharing bundles embed audio, or patterns only?
- What are the limits for pattern codes/links (length, content, expiry)?
- Is there a formal WCAG target for accessibility work?
- Is there real demand for an external BYO assistant, sufficient to justify its security cost?
