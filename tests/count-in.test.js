import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  buildCountInPlan,
  COUNT_IN_BEAT_WORDS,
  COUNT_IN_BPM,
  COUNT_IN_TEMPO_FACTOR,
  getBeatsPerBarForSig,
  selectFirstAudibleRow,
} from '../src/sequencer/pattern.js';
import { AudioEngine } from '../src/audio/audio-engine.js';
import { SchedulerClock } from '../src/sequencer/clock.js';
import { Sequencer } from '../src/sequencer/sequencer.js';
import { PlaybackController } from '../src/app/playback-controller.js';
import { loadCountInEnabled, saveCountInEnabled, COUNT_IN_STORAGE_KEY } from '../src/app/count-in-settings.js';
import { createDefaultWorkspace } from '../src/state/workspace-model.js';
import { buildMidiFileForPattern } from '../src/audio/midi-export.js';

// Sequencer visual loop uses rAF in the browser; stub it for Node.
if (typeof globalThis.requestAnimationFrame !== 'function') {
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
}

function makePattern(overrides = {}) {
  return {
    id: 'p1',
    name: 'Test',
    bpm: 120,
    timeSignature: '4/4',
    swing: 0,
    humanize: 0,
    grid: { kick: [true, false, false, false] },
    ...overrides,
  };
}

// ---------- 6.1 unit: plan ----------

test('count-in plan beats follow the time signature numerator', () => {
  assert.equal(buildCountInPlan({ mode: 'pattern', patternBpm: 120, patternTimeSignature: '2/4' }).beats, 2);
  assert.equal(buildCountInPlan({ mode: 'pattern', patternBpm: 120, patternTimeSignature: '3/4' }).beats, 3);
  assert.equal(buildCountInPlan({ mode: 'pattern', patternBpm: 120, patternTimeSignature: '4/4' }).beats, 4);
  assert.equal(buildCountInPlan({ mode: 'pattern', patternBpm: 120, patternBeatsPerBar: 6 }).beats, 6);
  assert.equal(getBeatsPerBarForSig('6/8'), 6);
  assert.equal(getBeatsPerBarForSig('12/8'), 12);
  assert.equal(getBeatsPerBarForSig('garbage'), 4);
});

test('count-in plan timing, accents, words, and own fixed BPM', () => {
  // Count-in has its own fixed BPM of 100, slowed by factor 0.85 (effective
  // 85 BPM), independent of the pattern/loop context BPM: beatSec = 60/85
  // and 4 beats = 2.8235s. plan.bpm is the nominal count-in BPM (100).
  assert.equal(COUNT_IN_BPM, 100);
  assert.equal(COUNT_IN_TEMPO_FACTOR, 0.85);
  const plan = buildCountInPlan({ mode: 'pattern', patternBpm: 120, patternTimeSignature: '4/4' });
  assert.equal(plan.bpm, 100);
  assert.ok(Math.abs(plan.beatSec - 60 / (COUNT_IN_BPM * COUNT_IN_TEMPO_FACTOR)) < 1e-12);
  assert.ok(Math.abs(plan.beatSec - 0.7058823529411765) < 1e-12);
  assert.ok(Math.abs(plan.totalSec - 2.823529411764706) < 1e-12);
  assert.deepEqual([...plan.accents], [true, false, false, false]);
  assert.deepEqual([...plan.words], ['one', 'two', 'three', 'four']);
  assert.equal(COUNT_IN_BEAT_WORDS.length, 12);

  // Context BPM extremes (40 / 240) no longer move the count-in tempo:
  // same beatSec as 100 x 0.85, only the beat count changes.
  const slow = buildCountInPlan({ mode: 'pattern', patternBpm: 40, patternBeatsPerBar: 12 });
  assert.equal(slow.bpm, 100);
  assert.ok(Math.abs(slow.beatSec - 60 / (COUNT_IN_BPM * COUNT_IN_TEMPO_FACTOR)) < 1e-12);
  assert.ok(Math.abs(slow.totalSec - 12 * 0.7058823529411765) < 1e-12);
  const fast = buildCountInPlan({ mode: 'pattern', patternBpm: 240, patternBeatsPerBar: 2 });
  assert.equal(fast.bpm, 100);
  assert.ok(Math.abs(fast.beatSec - 60 / (COUNT_IN_BPM * COUNT_IN_TEMPO_FACTOR)) < 1e-12);
  assert.ok(Math.abs(fast.totalSec - 2 * 0.7058823529411765) < 1e-12);
  assert.ok(Object.isFrozen(plan));
});

test('count-in tempo is own fixed 100 BPM in both modes, regardless of context BPM', () => {
  const fromPattern = buildCountInPlan({ mode: 'pattern', patternBpm: 180, patternTimeSignature: '4/4' });
  const fromLoop = buildCountInPlan({
    mode: 'loop',
    rows: [{ bpm: 90, timeSignature: '4/4', start: 0, audible: true }],
  });
  for (const plan of [fromPattern, fromLoop]) {
    assert.equal(plan.bpm, COUNT_IN_BPM);
    assert.equal(plan.beats, 4);
    assert.ok(Math.abs(plan.beatSec - 60 / (100 * COUNT_IN_TEMPO_FACTOR)) < 1e-12);
    assert.ok(Math.abs(plan.beatSec - 0.7058823529411765) < 1e-12);
    assert.ok(Math.abs(plan.totalSec - 2.823529411764706) < 1e-12);
  }
  assert.equal(fromPattern.beatSec, fromLoop.beatSec);
  assert.equal(fromPattern.totalSec, fromLoop.totalSec);
});

test('count-in plan ignores swing/humanize (not accepted) and toggle OFF is null', () => {
  const withGroove = buildCountInPlan({
    mode: 'pattern', patternBpm: 100, patternTimeSignature: '3/4', swing: 58, humanize: 80,
  });
  const plain = buildCountInPlan({ mode: 'pattern', patternBpm: 100, patternTimeSignature: '3/4' });
  assert.deepEqual(withGroove, plain);
  assert.equal(buildCountInPlan({ mode: 'pattern', patternBpm: 100, enabled: false }), null);
});

test('loop plan uses first audible row (min block start, tie by row order)', () => {
  const rows = [
    { bpm: 90, timeSignature: '3/4', start: 4, audible: true },
    { bpm: 140, timeSignature: '2/4', start: 0, audible: true },
    { bpm: 200, timeSignature: '12/4', start: 0, audible: false },
  ];
  const plan = buildCountInPlan({ mode: 'loop', rows });
  assert.equal(plan.bpm, COUNT_IN_BPM);
  assert.equal(plan.beats, 2);

  const tie = [
    { bpm: 90, timeSignature: '3/4', blocks: [{ start: 8 }], audible: true },
    { bpm: 140, timeSignature: '2/4', blocks: [{ start: 8 }, { start: 2 }], audible: true },
  ];
  // Second row has the smaller block start (2 < 8): it wins despite order.
  assert.equal(selectFirstAudibleRow(tie).bpm, 140);
  const tieEqual = [
    { bpm: 90, timeSignature: '3/4', start: 2, audible: true },
    { bpm: 140, timeSignature: '2/4', start: 2, audible: true },
  ];
  // Tie on start: first row (3/4) wins the beats; tempo stays the own 100 BPM.
  const tiePlan = buildCountInPlan({ mode: 'loop', rows: tieEqual });
  assert.equal(tiePlan.bpm, COUNT_IN_BPM);
  assert.equal(tiePlan.beats, 3);

  assert.equal(buildCountInPlan({ mode: 'loop', rows: [{ bpm: 90, start: 0, audible: false }] }), null);
  assert.equal(buildCountInPlan({ mode: 'loop', rows: [] }), null);
  assert.equal(buildCountInPlan({ mode: 'loop' }), null);
});

test('pattern mode counts even for an empty pattern', () => {
  const plan = buildCountInPlan({
    mode: 'pattern', patternBpm: 96, patternTimeSignature: '5/4',
  });
  assert.equal(plan.beats, 5);
  assert.deepEqual([...plan.words], ['one', 'two', 'three', 'four', 'five']);
});

// ---------- settings persistence ----------

test('count-in setting defaults OFF, persists under its own key, outside workspace', () => {
  const store = new Map();
  const storage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, value),
  };
  assert.equal(COUNT_IN_STORAGE_KEY, 'zeeone.countIn.enabled');
  assert.equal(loadCountInEnabled(storage), false);
  saveCountInEnabled(true, storage);
  assert.equal(loadCountInEnabled(storage), true);
  saveCountInEnabled(false, storage);
  assert.equal(loadCountInEnabled(storage), false);
  assert.equal(loadCountInEnabled(null), false);
  const workspaceJson = JSON.stringify(createDefaultWorkspace());
  assert.equal(workspaceJson.includes('countIn'), false);
  assert.equal(workspaceJson.includes(COUNT_IN_STORAGE_KEY), false);
});

// ---------- 4.2 click voice ----------

function fakeAudioContext() {
  const gains = [];
  const oscillators = [];
  const param = () => ({
    value: 0,
    setValueAtTime(v) { this.value = v; },
    exponentialRampToValueAtTime(v) { this.value = v; },
    cancelScheduledValues() {},
    linearRampToValueAtTime() {},
  });
  return {
    currentTime: 10,
    destination: {},
    gains,
    oscillators,
    createGain() {
      const node = { gain: param(), connectedTo: null, connect(dest) { this.connectedTo = dest; }, disconnect() {} };
      gains.push(node);
      return node;
    },
    createOscillator() {
      const node = {
        type: '',
        frequency: param(),
        connectedTo: null,
        startedAt: null,
        stoppedAt: null,
        connect(dest) { this.connectedTo = dest; },
        disconnect() {},
        start(when) { this.startedAt = when; },
        stop(when) { this.stoppedAt = when; },
      };
      oscillators.push(node);
      return node;
    },
  };
}

test('playClick routes to master gain, accents the first click, cancelable', () => {
  const engine = new AudioEngine();
  const ctx = fakeAudioContext();
  const master = ctx.createGain();
  engine.audioContext = ctx;
  engine.masterGain = master;

  const accented = engine.playClick(11, { accented: true });
  const regular = engine.playClick(11.5, { accented: false });
  assert.equal(accented.time, 11);
  assert.equal(ctx.oscillators[0].startedAt, 11);
  assert.equal(regular.time, 11.5);
  assert.ok(ctx.oscillators[0].frequency.value > ctx.oscillators[1].frequency.value);
  // osc -> own gain -> masterGain
  assert.equal(ctx.oscillators[0].connectedTo, ctx.gains[1]);
  assert.equal(ctx.gains[1].connectedTo, master);
  assert.equal(accented.stop(), true);
  assert.equal(accented.stop(), false);
});

// ---------- 6.2 sequencer integration with fake clock ----------

function makeSequencer(pattern = makePattern()) {
  const clicks = [];
  const audioEngine = {
    currentTime: 100,
    async ensureStarted() {},
    playClick(time, options) {
      const handle = {
        time,
        accented: Boolean(options && options.accented),
        stopped: false,
        stop() { this.stopped = true; return true; },
      };
      clicks.push(handle);
      return handle;
    },
  };
  const state = {
    workspace: { arrangement: { enabled: false, rows: [] }, patterns: [pattern], kits: {} },
    activePattern: pattern,
    tracks: [],
  };
  const seq = new Sequencer({ audioEngine, state, kitManager: { getBuffer: () => null } });
  return { seq, clicks, audioEngine, state, pattern };
}

test('count-in offsets cycleStart once; clicks are one-shot and never in cycle events', async () => {
  const { seq, clicks, audioEngine } = makeSequencer();
  const plan = buildCountInPlan({ mode: 'pattern', patternBpm: 120, patternTimeSignature: '4/4' });
  const startedAts = [];
  seq.onCountInStart = state => startedAts.push(state);

  assert.equal(await seq.start({ countIn: plan }), true);
  const delay = seq.clock.startDelaySec;
  assert.deepEqual(clicks.map(c => [c.time, c.accented]), [
    [100 + delay, true],
    [100 + delay + plan.beatSec, false],
    [100 + delay + 2 * plan.beatSec, false],
    [100 + delay + 3 * plan.beatSec, false],
  ]);
  assert.equal(seq.clock.cycleStart, 100 + delay + plan.totalSec);
  assert.equal(startedAts.length, 1);
  assert.equal(startedAts[0].endsAt, seq.clock.cycleStart);
  assert.equal(startedAts[0].active, true);

  // Cycle events carry no clicks and no offset inside the cycle itself.
  const events = seq.getScheduleSource().events();
  assert.equal(events.length, 16);
  assert.ok(events.every(e => e.source === 'pattern' && e.time >= 0));

  // Repeated Play while counting is ignored (no new clicks/cycle).
  assert.equal(await seq.start({ countIn: plan }), false);
  assert.equal(clicks.length, 4);

  // Nothing musical inside the count-in window; step 0 at the offset.
  const scheduled = [];
  seq.scheduleEvent = (event, time) => scheduled.push([event.stepIndex, time]);
  seq.clock.onEvent = (event, time) => scheduled.push([event.stepIndex, time]);
  audioEngine.currentTime = 100 + delay + plan.totalSec - 1;
  seq.clock.tick();
  assert.deepEqual(scheduled, []);
  audioEngine.currentTime = 100 + delay + plan.totalSec - 0.005;
  seq.clock.tick();
  assert.ok(scheduled.length >= 1);
  assert.equal(scheduled[0][1], 100 + delay + plan.totalSec);

  // Wrap: next cycle starts duration later with NO new clicks or offset.
  audioEngine.currentTime = 100 + delay + plan.totalSec + 2 + 0.2;
  seq.clock.tick();
  assert.equal(clicks.length, 4);
  // Second downbeat: slowed count-in (totalSec) + one 2s musical cycle.
  assert.ok(scheduled.some(([, t]) => Math.abs(t - (100 + delay + plan.totalSec + 2)) < 1e-9));

  seq.stop();
});

test('snapshot: BPM/pattern changes during count-in do not move clicks or downbeat', async () => {
  const { seq, clicks, audioEngine, pattern } = makeSequencer();
  const plan = buildCountInPlan({ mode: 'pattern', patternBpm: 120, patternTimeSignature: '4/4' });
  await seq.start({ countIn: plan });
  const endsAt = seq.countInEndsAt;
  pattern.bpm = 60;
  pattern.timeSignature = '2/4';
  assert.deepEqual(clicks.map(c => c.time), [
    100.105,
    100.105 + plan.beatSec,
    100.105 + 2 * plan.beatSec,
    100.105 + 3 * plan.beatSec,
  ]);
  assert.equal(seq.clock.cycleStart, endsAt);
  assert.equal(seq.getCountInState().plan.bpm, COUNT_IN_BPM);
  assert.equal(seq.getCountInState().active, true);
  audioEngine.currentTime = endsAt;
  assert.equal(seq.getCountInState().active, false);
  seq.stop();
});

test('Stop during count-in cancels all handles; next Play recounts fully', async () => {
  const { seq, clicks, audioEngine } = makeSequencer();
  const plan = buildCountInPlan({ mode: 'pattern', patternBpm: 120, patternTimeSignature: '4/4' });
  await seq.start({ countIn: plan });
  audioEngine.currentTime = 100.3;
  seq.stop();
  assert.ok(clicks.every(c => c.stopped));
  assert.equal(seq.getCountInState(), null);
  assert.equal(seq.isPlaying, false);
  // Idempotent double-stop.
  seq.stop();

  audioEngine.currentTime = 200;
  await seq.start({ countIn: plan });
  assert.equal(clicks.length, 8);
  assert.equal(clicks[4].time, 200 + seq.clock.startDelaySec);
  assert.equal(clicks[4].accented, true);
  seq.stop();
});

test('OFF (no plan) starts at now + startDelay exactly as before', async () => {
  const { seq, clicks } = makeSequencer();
  assert.equal(await seq.start(), true);
  assert.equal(clicks.length, 0);
  assert.equal(seq.clock.cycleStart, 100 + seq.clock.startDelaySec);
  seq.stop();
});

test('preview override never counts in, even if a plan is passed', async () => {
  const { seq, clicks } = makeSequencer();
  const pattern = makePattern();
  seq.getScheduleSourceOverride = () => ({
    events: () => [{ source: 'preview', time: 0, stepIndex: 0, pattern }],
    duration: () => 2,
  });
  const plan = buildCountInPlan({ mode: 'pattern', patternBpm: 120, patternTimeSignature: '4/4' });
  assert.equal(await seq.start({ countIn: plan }), true);
  assert.equal(clicks.length, 0);
  assert.equal(seq.clock.cycleStart, 100 + seq.clock.startDelaySec);
  seq.stop();
});

test('SchedulerClock.start(startAt) offsets only the first cycle', () => {
  let now = 50;
  const played = [];
  const clock = new SchedulerClock({
    getCurrentTime: () => now,
    getEvents: () => [{ time: 0, stepIndex: 0 }],
    getCycleDuration: () => 1,
    onEvent: (event, time) => played.push(time),
    lookaheadMs: 100000,
  });
  assert.equal(clock.start(53), true);
  assert.equal(clock.cycleStart, 53);
  now = 53.05;
  clock.tick();
  assert.deepEqual(played, [53]);
  now = 54.05;
  clock.tick();
  assert.deepEqual(played, [53, 54]);
  clock.stop();
});

// ---------- PlaybackController plan building (loop/pattern/preview/OFF) ----------

function makeController({ enabled = true, arrangement, patterns, muted = {}, override = null } = {}) {
  const p1 = makePattern({ id: 'p1', bpm: 90, timeSignature: '3/4', grid: { kick: [true] } });
  const p2 = makePattern({
    id: 'p2', bpm: 140, timeSignature: '2/4', grid: { kick: [false, true] },
  });
  const state = {
    workspace: {
      arrangement: arrangement || { enabled: false, rows: [] },
      patterns: patterns || [p1, p2],
      muted,
      solo: {},
      visibleTracks: {},
    },
    tracks: [{ id: 'kick', patternKey: 'kick' }],
    activePattern: p1,
  };
  const sequencer = {
    getScheduleSourceOverride: override,
    audioEngine: { currentTime: 0 },
    isPlaying: false,
  };
  const controller = new PlaybackController({
    sequencer,
    state,
    toast: { show() {} },
    isCountInEnabled: () => enabled,
  });
  return { controller, p1, p2 };
}

test('controller: loop plan from first audible row; muted loop does not count', () => {
  const arrangement = {
    enabled: true,
    rows: [
      { id: 'r1', patternId: 'p1', bpm: 90, blocks: [{ id: 'b1', start: 4, beats: 3 }] },
      { id: 'r2', patternId: 'p2', bpm: 140, blocks: [{ id: 'b2', start: 0, beats: 2 }] },
    ],
  };
  const { controller } = makeController({ arrangement });
  const plan = controller.buildCountInPlanForPlay();
  assert.equal(plan.bpm, COUNT_IN_BPM);
  assert.equal(plan.beats, 2);

  const muted = makeController({ arrangement, muted: { kick: true } });
  assert.equal(muted.controller.buildCountInPlanForPlay(), null);
});

test('controller: pattern mode counts empty pattern; OFF and preview give null', () => {
  const { controller } = makeController({});
  const plan = controller.buildCountInPlanForPlay();
  assert.equal(plan.bpm, COUNT_IN_BPM);
  assert.equal(plan.beats, 3);

  const off = makeController({ enabled: false });
  assert.equal(off.controller.buildCountInPlanForPlay(), null);

  const preview = makeController({ override: () => ({}) });
  assert.equal(preview.controller.buildCountInPlanForPlay(), null);
});

// ---------- 6.4 exports: construction guarantee ----------

test('export modules contain no count-in/click scheduling (bit-equivalent by construction)', () => {
  for (const file of ['src/audio/wav-export.js', 'src/audio/midi-export.js', 'src/audio/export-audio.js']) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.equal(source.includes('countIn'), false, file);
    assert.equal(source.includes('playClick'), false, file);
  }
  const pattern = makePattern();
  const a = buildMidiFileForPattern({ pattern, workspace: { muted: {}, solo: {} }, tracks: [] });
  const b = buildMidiFileForPattern({ pattern, workspace: { muted: {}, solo: {} }, tracks: [] });
  assert.deepEqual(a, b);
});

// ---------- Desktop secondary row: no section labels, Live-style Count-in ----------

test('desktop hides Edit/Groove/Live labels and Count-in mirrors Live; mobile untouched', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../styles/controls.css', import.meta.url), 'utf8');
  const desktopStart = css.indexOf('@media (min-width: 641px)');
  const desktopEnd = css.indexOf('.tb-btn--more-toggle.active', desktopStart);
  assert.ok(desktopStart >= 0 && desktopEnd > desktopStart, 'desktop >=641px block found');
  const desktopCss = css.slice(desktopStart, desktopEnd);

  // The three section tabs stay in the DOM (mobile nav + data-more-target JS)...
  for (const target of ['edit', 'groove', 'live']) {
    assert.ok(html.includes(`data-more-target="${target}"`), `tab ${target} still in DOM`);
  }
  // ...but are display:none on desktop, so they take no space/gap there.
  for (const section of ['edit', 'groove', 'live']) {
    const rule = new RegExp(
      `\\.toolbar-section--${section} > \\.toolbar-more-label,|\\.toolbar-section--${section} > \\.toolbar-more-label \\{[^}]*display: none`,
    );
    assert.ok(rule.test(desktopCss), `${section} label hidden on desktop`);
  }
  assert.match(desktopCss, /\.toolbar-section--live > \.toolbar-more-label\s*\{\s*display:\s*none;?\s*\}/);

  // Desktop Count-in: same markup pattern as Live (perf-dot + label), same
  // handler hooks, and no On/Off text span (state via .is-on + aria-pressed).
  const desktopBtn = html.match(/id="btnCountInToggle"[\s\S]*?<\/button>/);
  assert.ok(desktopBtn, 'desktop count-in button found');
  assert.ok(desktopBtn[0].includes('data-countin-toggle'));
  assert.ok(desktopBtn[0].includes('aria-pressed="false"'));
  assert.ok(desktopBtn[0].includes('class="perf-dot"'));
  assert.ok(desktopBtn[0].includes('<span>Count-in</span>'));
  assert.equal(desktopBtn[0].includes('countin-state'), false);

  // Compact 36px row + orange on-state with lit dot, mirroring #btnPerformanceMode.
  assert.match(desktopCss, /#btnCountInToggle\s*\{[^}]*height:\s*36px/);
  assert.match(desktopCss, /#btnCountInToggle\.is-on\s*\{[^}]*background-color:\s*rgba\(255, 107, 0, 0\.14\)/);
  assert.match(desktopCss, /#btnCountInToggle\.is-on \.perf-dot\s*\{[^}]*background:\s*#ff6b00/);

  // Mobile count-in: Live-style compact toggle in the Performance tab,
  // before Live (its On/Off span stays in the DOM for JS sync; the old
  // full-width row in the Tempo & Volume tab is gone). The placement and
  // the 1.5/1/0.6/0.8 row weights are asserted in the dedicated test below.
  const mobileBtn = html.match(/id="btnCountInToggleMobile"[\s\S]*?<\/button>/);
  assert.ok(mobileBtn && mobileBtn[0].includes('class="countin-state"'), 'mobile keeps On/Off span in DOM');
  assert.equal(mobileBtn[0].includes('data-more-content="live"'), true, 'mobile toggle follows the live tab');
  assert.equal(html.includes('toolbar-section--countin-mobile'), false, 'old Tempo-tab wrapper removed');
  assert.equal(css.includes('.countin-toggle-row[data-more-content="tempo"]'), false, 'old Tempo-row CSS removed');
  assert.match(css, /\.main-toolbar\.toolbar-expanded \.toolbar-more-label\s*\{[^}]*display:\s*inline-flex/);

  // Desktop secondary-row order: Edit -> Groove -> Count-in -> Live.
  // The desktop button id is matched with its closing quote so the mobile
  // btnCountInToggleMobile (inside the Live section) cannot satisfy it.
  const editIdx = html.indexOf('toolbar-section--edit');
  const grooveIdx = html.indexOf('toolbar-section--groove');
  const countInIdx = html.indexOf('id="btnCountInToggle"');
  const liveIdx = html.indexOf('id="liveSection"');
  assert.ok(editIdx >= 0 && grooveIdx > editIdx, 'secondary row: Edit before Groove');
  assert.ok(countInIdx > grooveIdx, 'secondary row: desktop Count-in after Groove');
  assert.ok(liveIdx > countInIdx, 'secondary row: desktop Count-in before Live');
});

test('mobile Count-in sits in Performance before Live; only Tap is narrowed', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../styles/controls.css', import.meta.url), 'utf8');

  // DOM order: inside .toolbar-more-live-content, before #btnPerformanceMode,
  // with the live-tab visibility hook (no tempo hook left behind).
  const liveContentIdx = html.indexOf('class="toolbar-more-live-content"');
  const mobileIdx = html.indexOf('id="btnCountInToggleMobile"');
  const liveBtnIdx = html.indexOf('id="btnPerformanceMode"');
  assert.ok(liveContentIdx >= 0 && mobileIdx > liveContentIdx, 'mobile Count-in inside the live content');
  assert.ok(liveBtnIdx > mobileIdx, 'mobile Count-in before Live');
  const mobileBtn = html.match(/id="btnCountInToggleMobile"[\s\S]*?<\/button>/);
  assert.ok(mobileBtn, 'mobile count-in button found');
  assert.ok(mobileBtn[0].includes('data-countin-toggle'), 'mobile toggle keeps the shared handler hook');
  assert.ok(mobileBtn[0].includes('data-more-content="live"'), 'mobile toggle shows only on the live tab');
  assert.equal(mobileBtn[0].includes('data-more-content="tempo"'), false, 'no tempo-tab hook left');
  assert.ok(mobileBtn[0].includes('class="perf-dot"'), 'mobile toggle has the Live-style dot');
  assert.ok(mobileBtn[0].includes('class="countin-toggle-label">Count-in<'), 'mobile toggle label');

  // Desktop untouched: the >=641px block never mentions the mobile toggle
  // (it stays display:none there via the base .countin-toggle-row rule).
  const desktopStart = css.indexOf('@media (min-width: 641px)');
  const desktopEnd = css.indexOf('.tb-btn--more-toggle.active', desktopStart);
  assert.ok(desktopStart >= 0 && desktopEnd > desktopStart, 'desktop >=641px block found');
  assert.equal(/#btnCountInToggleMobile\s*\{/.test(css.slice(desktopStart, desktopEnd)), false, 'desktop CSS untouched');
  assert.match(css, /\.countin-toggle-row\s*\{\s*display:\s*none;\s*\}/);

  // Base row (off / on without cue): Count-in 1.5 / Live 1 / Tap 0.6 / Cue 0.8
  // at 44px, 6px gaps; Cue alone shrank (freed space goes to Count-in, the
  // strip follows Tap+Cue = 1.4 so Tap/Live weights stay put) and Cue keeps
  // min-width:0 + ellipsis so it never overflows.
  assert.match(css, /\.toolbar-more-live-content #btnCountInToggleMobile\s*\{[^}]*flex:\s*1\.5 1 0;[^}]*height:\s*44px;/);
  assert.match(css, /\.toolbar-more-live-content #btnPerformanceMode\s*\{[^}]*flex:\s*1 1 0;/);
  assert.match(css, /\.toolbar-more-live-content #btnTapTempo\s*\{[^}]*flex:\s*0\.6 1 0;/);
  assert.match(css, /\.toolbar-more-live-content \.perf-cue-label\s*\{[^}]*flex:\s*0\.8 1 0;/);
  assert.match(css, /\.toolbar-more-live-content \.perf-live-strip\.is-active\s*\{[^}]*flex:\s*1\.4 1 60px;/);
  assert.match(css, /data-more-content="live"\] \.perf-live-strip \{[^}]*flex:\s*1\.4 1 60px;/);
  assert.match(css, /\.toolbar-more-live-content \.perf-cue-label\s*\{[^}]*padding:\s*0 6px;[^}]*font-size:\s*10px;/);
  assert.match(css, /\.toolbar-more-live-content #btnTapTempo\s*\{[^}]*padding:\s*0 6px;/);
  assert.match(css, /\.toolbar-more-live-content \.perf-cue-label\s*\{[^}]*min-width:\s*0;[^}]*text-overflow:\s*ellipsis;/);
  assert.match(css, /data-more-content="live"\] \{[^}]*gap:\s*6px;/);

  // On-state mirrors Live: orange tint + lit dot via .is-on / aria-pressed.
  assert.match(css, /\.countin-toggle-row\[aria-pressed="true"\] \.perf-dot\s*\{[^}]*background:\s*#ff6b00;/);
  assert.match(css, /\.countin-toggle-row\.is-on,\s*\.countin-toggle-row\[aria-pressed="true"\] \{[^}]*color:\s*var\(--orange-bright\);/);

  // Cue armed: >400px Count-in/Live fixed-compact so the status stays in
  // full on one row; <=400px both fixed at 72px and Cue wraps full-width
  // (72 + 72 + 6 + 6 = 156px offset).
  assert.match(css, /\(min-width: 401px\) and \(max-width: 640px\) \{[\s\S]*?#btnCountInToggleMobile \{[^}]*flex:\s*0 0 64px;/);
  assert.match(css, /\(max-width: 400px\) \{[\s\S]*?#btnCountInToggleMobile \{[^}]*flex:\s*0 0 72px;/);
  assert.match(css, /\(max-width: 400px\) \{[\s\S]*?\.perf-cue-label \{[^}]*calc\(100% \+ 156px\)[^}]*margin-left:\s*-156px;/);
});
