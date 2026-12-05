// Dial geometry and drag gestures: the mapping between values, angles,
// pointer positions and the bounded pair of a heat_cool target.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  defaultCardConfig, configSchemaFields, normalizeLayout, COMMIT_DEBOUNCE_MS, COMMIT_RETRY_MS,
  COMMIT_RETRIES, DRAG_THRESHOLD_PX, DRAG_STEP_PX, dragStepValue, DIAL_SWEEP, DIAL_START_ANGLE,
  DIAL_RADIUS, DIAL_DRAG_THRESHOLD_PX, dialFraction, dialAngle, dialPoint, dialArc,
  dialFractionFromAngle, dialValueFromPointer, dialBoundValue,
} from './frontend/climate-flow-card.js';

import {
  readCardSource, configuredCard,
} from './test-support/card-helpers.js';

test('dial geometry maps values onto the 270° sweep and back', () => {
  // The dial is the only layout whose position is an angle, so the mapping
  // value ↔ fraction ↔ point is pure math worth pinning down exactly.
  assert.equal(DIAL_START_ANGLE, 135);
  assert.equal(DIAL_SWEEP, 270);
  assert.equal(DIAL_RADIUS, 80);
  assert.equal(DIAL_DRAG_THRESHOLD_PX, 6);
  assert.equal(dialFraction(18.5, 7, 30), (18.5 - 7) / 23);
  assert.equal(dialFraction(7, 7, 30), 0);
  assert.equal(dialFraction(30, 7, 30), 1);
  assert.equal(dialFraction(50, 7, 30), 1, 'a value past the maximum clamps');
  assert.equal(dialFraction(0, 7, 30), 0, 'a value below the minimum clamps');
  assert.equal(dialFraction(20, 30, 7), 0, 'an inverted or empty range stays at zero');
  assert.equal(dialFraction(null, 7, 30), 0);
  assert.equal(dialFraction(20, null, 30), 0);
  assert.equal(dialAngle(0), 135);
  assert.equal(dialAngle(0.5), 270);
  assert.equal(dialAngle(1), 405);
  assert.equal(dialAngle(-3), 135, 'out-of-range fractions clamp to the sweep');
  assert.equal(dialAngle(null), 135);
  // The extremes are symmetric around the bottom gap, the top of the sweep is
  // the midpoint of the range.
  assert.deepEqual(dialPoint(0), { x: 43.431, y: 156.569 });
  assert.deepEqual(dialPoint(0.5), { x: 100, y: 20 });
  assert.deepEqual(dialPoint(1), { x: 156.569, y: 156.569 });
  // Angle back to fraction: the sweep wraps past 360°, and a tap inside the
  // bottom gap snaps to the nearest end instead of wrapping around.
  assert.equal(dialFractionFromAngle(135), 0);
  assert.equal(dialFractionFromAngle(270), 0.5);
  assert.equal(dialFractionFromAngle(45), 1);
  assert.equal(dialFractionFromAngle(0), (360 - 135) / 270);
  assert.equal(dialFractionFromAngle(80), 1, 'the gap snaps to the end it is nearer to');
  assert.equal(dialFractionFromAngle(100), 0);
  assert.equal(dialFractionFromAngle(null), null);
  // Pointer coordinates → value, using a 200x200 rect centred at (100,100).
  const rect = { left: 0, top: 0, width: 200, height: 200 };
  assert.equal(dialValueFromPointer(100, 0, rect, 7, 30), 7 + 0.5 * 23, 'straight up is the middle of the range');
  assert.equal(dialValueFromPointer(0, 100, rect, 7, 30), 7 + (45 / 270) * 23, 'nine o\'clock is a sixth of the sweep');
  assert.equal(dialValueFromPointer(10, 10, rect, 30, 7), null, 'an inverted range has no scale');
  assert.equal(dialValueFromPointer(100, 0, { left: 0, top: 0, width: 0, height: 0 }, 7, 30), null, 'a zero-size rect cannot be measured');
  assert.equal(dialValueFromPointer(NaN, 0, rect, 7, 30), null);
  // The two sides of a heat_cool range keep one step between them and stay
  // inside the entity limits.
  const dualEntity = { attributes: { min_temp: 5, max_temp: 30, target_temp_low: 18, target_temp_high: 22 } };
  assert.equal(dialBoundValue(19.2, 'low', dualEntity, 0.5), 19, 'the dragged bound snaps to the step');
  assert.equal(dialBoundValue(24, 'low', dualEntity, 0.5), 21.5, 'the low bound stops one step below the high one');
  assert.equal(dialBoundValue(1, 'low', dualEntity, 0.5), 5, 'the low bound never passes the minimum');
  assert.equal(dialBoundValue(20.2, 'high', dualEntity, 0.5), 20, '20.2 is nearer to 20 than to 20.5');
  assert.equal(dialBoundValue(20.3, 'high', dualEntity, 0.5), 20.5);
  assert.equal(dialBoundValue(15, 'high', dualEntity, 0.5), 18.5, 'the high bound stays one step above the low one');
  assert.equal(dialBoundValue(99, 'high', dualEntity, 0.5), 30, 'the high bound never passes the maximum');
  assert.equal(dialBoundValue('nonsense', 'high', dualEntity, 0.5), null);
  // The arc: a full sweep, an empty one and the segment between two bounds.
  assert.deepEqual(dialArc(0, 1), { track: 376.991, dasharray: '376.991 502.655', dashoffset: 0 });
  assert.deepEqual(dialArc(0, 0), { track: 376.991, dasharray: '0.000 502.655', dashoffset: 0 });
  assert.deepEqual(dialArc(0.25, 0.75), { track: 376.991, dasharray: '188.496 502.655', dashoffset: -94.248 });
});

test('disconnecting a circular card removes its window-level drag listeners', () => {
  const previousWindow = globalThis.window;
  const removed = [];
  globalThis.window = { removeEventListener: (type) => removed.push(type) };
  try {
    const card = configuredCard(defaultCardConfig('climate.living_room'));
    card._dragListeners = { onMove() {}, onUp() {}, onCancel() {} };
    card._dialDrag = { active: true };
    card.disconnectedCallback();
    assert.deepEqual(removed, ['pointermove', 'pointerup', 'pointercancel', 'blur']);
    assert.equal(card._dialDrag, null);
    assert.equal(card._dragListeners, null);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test('dragged values snap to the step and stay bounded', () => {
  assert.equal(DRAG_THRESHOLD_PX, 6);
  assert.equal(DRAG_STEP_PX, 12);
  assert.equal(dragStepValue(20, 0, 0.5), 20);
  assert.equal(dragStepValue(20, 12, 0.5), 20.5);
  assert.equal(dragStepValue(20, 30, 0.5), 21.5);
  assert.equal(dragStepValue(20, -13, 0.5), 19.5);
  assert.equal(dragStepValue(20, 5, 0.5), 20, 'below the step threshold nothing moves');
  assert.equal(dragStepValue(null, 12, 0.5), null);
  assert.equal(dragStepValue(20, 12, 0), null);
  assert.equal(dragStepValue(20, null, 0.5), null);
});

test('a batched commit coalesces the gesture, retries and rolls back at the end', async (t) => {
  const entity = { state: 'heat', attributes: { temperature: 21, min_temp: 7, max_temp: 30, target_temp_step: 0.5 } };
  const calls = [];
  let failNext = true;
  const card = configuredCard(defaultCardConfig('climate.living_room'));
  card._hass = { states: { 'climate.living_room': entity }, services: {}, callService: (domain, service, data) => { calls.push([domain, service, { ...data }]); return failNext ? Promise.reject(new Error('boom')) : Promise.resolve(); } };
  const scheduled = new Map();
  let nextId = 1;
  const realSetTimeout = globalThis.setTimeout, realClearTimeout = globalThis.clearTimeout;
  globalThis.setTimeout = (fn, ms) => { const id = nextId++; scheduled.set(id, { fn, ms }); return id; };
  globalThis.clearTimeout = (id) => { scheduled.delete(id); };
  t.after(() => { globalThis.setTimeout = realSetTimeout; globalThis.clearTimeout = realClearTimeout; });
  const flush = async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };
  const timersOf = (ms) => [...scheduled.values()].filter((entry) => entry.ms === ms);
  const fire = (ms) => { const entry = [...scheduled].find(([, timer]) => timer.ms === ms); assert.ok(entry, `a ${ms}ms timer exists`); scheduled.delete(entry[0]); entry[1].fn(); };

  // The gesture shows its value at once and leaves the call for the pause.
  card._setTemperature(22, null, { debounce: true });
  assert.equal(card._optimistic.payload.temperature, 22, 'optimistic value is visible immediately');
  assert.equal(calls.length, 0, 'no service call before the pause');
  assert.equal(timersOf(COMMIT_DEBOUNCE_MS).length, 1, 'one debounced commit');
  assert.equal(timersOf(8000).length, 1, 'the optimistic timeout still runs');

  // A second request inside the window replaces the first one.
  card._setTemperature(23, null, { debounce: true });
  assert.equal(timersOf(COMMIT_DEBOUNCE_MS).length, 1, 'the pending commit is replaced, not stacked');
  assert.equal(calls.length, 0);

  fire(COMMIT_DEBOUNCE_MS);
  await flush();
  assert.equal(calls.length, 1, 'exactly one call for the whole gesture');
  assert.deepEqual(calls[0], ['climate', 'set_temperature', { entity_id: 'climate.living_room', temperature: 23 }]);
  assert.equal(timersOf(COMMIT_RETRY_MS).length, 1, 'a failure schedules a retry');
  assert.equal(card._optimistic.payload.temperature, 23, 'the value stays visible across retries');

  fire(COMMIT_RETRY_MS);
  await flush();
  assert.equal(calls.length, 2);
  assert.equal(timersOf(COMMIT_RETRY_MS).length, 1);

  fire(COMMIT_RETRY_MS);
  await flush();
  assert.equal(calls.length, 1 + COMMIT_RETRIES, 'the commit is attempted once plus the retries');
  assert.equal(card._optimistic, null, 'the optimistic value rolls back when every attempt fails');
  assert.equal(timersOf(COMMIT_RETRY_MS).length, 0, 'no further retries are queued');

  // A successful attempt keeps the value and schedules nothing.
  failNext = false;
  card._setTemperature(24, null, { debounce: true });
  fire(COMMIT_DEBOUNCE_MS);
  await flush();
  assert.equal(calls.length, 1 + COMMIT_RETRIES + 1);
  assert.equal(card._optimistic.payload.temperature, 24, 'a confirmed value is kept');
  assert.equal(timersOf(COMMIT_RETRY_MS).length, 0);
});

test('the circular layout is a first-class citizen of the config', () => {
  const source = readCardSource();
  assert.equal(normalizeLayout('circular'), 'circular');
  assert.equal(normalizeLayout('dial'), null);
  assert.equal(configSchemaFields().find((entry) => entry.name === 'layout').selector.select.options.includes('circular'), true);
  // A taller card: the dial needs the vertical room the other two do not.
  assert.equal(configuredCard({ ...defaultCardConfig('climate.living_room'), layout: 'circular' }).getCardSize(), 3);
  assert.match(source, /Supported layouts are "pill", "compact" and "circular"\./);
  assert.match(source, /layout: 'pill is the horizontal pill card; compact is the two-row layout; circular is the round dial\.'/);
  assert.match(source, /layout: 'pill è la card a pillole orizzontale; compact è il layout a due righe; circular è il quadrante rotondo\.'/);
  // The dial reuses the shared plans instead of inventing its own rules.
  assert.match(source, /heroTemperaturePlan\(\{ hasTarget, hasCurrent: currentValue !== null, main: mainTemperatureKind\(c\.main_temperature\) \}\)/);
  assert.match(source, /dialBoundValue\(/);
  assert.match(source, /const previous = drag\.bound === 'low' \? drag\.low : drag\.high;[\s\S]{0,150}?if \(value === previous\) return;/);
  assert.match(source, /disconnectedCallback\(\)[^\n]*this\._detachDialDrag\(\)/);
  assert.match(source, /paintThumbs/);
  // A heat_cool dial patches each bound through the optimistic payload, which
  // is also what rolls the value back when the service call fails.
  assert.match(source, /target_temp_low: drag\.low, target_temp_high: drag\.high \}, debounce: true/);
});

test('drag, batched commit, haptics and motion are wired in both layouts', () => {
  const source = readCardSource();
  // The drag listens on the window: the shadow tree is rebuilt during the
  // gesture, so an element listener would be lost on the first move.
  assert.match(source, /win\.addEventListener\('pointermove', onMove, \{ passive: false \}\)/);
  assert.match(source, /win\.addEventListener\('pointerup', onUp\)/);
  assert.match(source, /win\.addEventListener\('pointercancel', onCancel\)/);
  assert.match(source, /win\.addEventListener\('blur', onCancel\)/);
  assert.match(source, /Math\.abs\(dx\) < DRAG_THRESHOLD_PX \|\| Math\.abs\(dx\) <= Math\.abs\(dy\)/);
  assert.match(source, /dragStepValue\(drag\.origin, dx, drag\.step\)/);
  assert.match(source, /clampTarget\(value, this\._hass/);
  // An aborted gesture re-renders from the real state instead of keeping the
  // value the finger had reached, while a release commits it once.
  assert.match(source, /const onCancel = \(\) => \{[\s\S]{0,400}?_renderPreservingDeltaFocus\(\);/);
  assert.match(source, /const onUp = \(\) => \{[\s\S]{0,500}?_setTemperature\(drag\.value/);
  // Both heroes are sliders while adjustable and buttons otherwise.
  assert.equal((source.match(/this\._markHeroControl\(/g) || []).length, 3, 'hero role set in every layout');
  assert.equal((source.match(/this\._bindHeroControls\(/g) || []).length, 3, 'hero gestures bound in every layout');
  assert.match(source, /element\.setAttribute\('role', adjustable \? 'slider' : 'button'\)/);
  assert.match(source, /adjustable && plan\.hero === 'target'/);
  // Feedback on every deliberate step or action.
  assert.ok((source.match(/fireHaptic\(/g) || []).length >= 6, 'haptics fire from actions, steps, keys and drags');
  assert.match(source, /fireHaptic\(this\.config, 'light'\)/);
  assert.match(source, /fireHaptic\(c, 'medium'\)/);
  // Motion: one gate per layout, driven by the shared chrome.
  assert.equal((source.match(/@keyframes cf-bump/g) || []).length, 3, 'every layout defines the value animation');
  assert.equal((source.match(/\[data-motion="off"\] \*\{animation:none!important;transition:none!important\}/g) || []).length, 3);
  assert.match(source, /card\.dataset\.motion = this\.config\?\.animations === false \? 'off' : 'on'/);
  assert.match(source, /card\.style\.setProperty\('--cf-motion', `\$\{normalizeAnimationDuration\(this\.config\?\.animation_duration\)\}ms`\)/);
  assert.match(source, /\.bump\{animation:cf-bump var\(--cf-motion,220ms\)/);
  // Continuous inputs batch, direct ones do not.
  assert.ok((source.match(/\{ debounce: true \}/g) || []).length >= 3, 'slider, keys and drag all batch their commit');
  assert.match(source, /this\._setTemperature\(ev\.target\.value, e, \{ debounce: true \}\)/);
  assert.match(source, /COMMIT_DEBOUNCE_MS\)/);
  assert.match(source, /attempt < COMMIT_RETRIES/);
  assert.match(source, /clearTimeout\(this\._commitTimer\)/);

  // The circular layout drags the same way, reading the value from the angle
  // instead of a vertical delta. Its gesture captures one `drag` state: a
  // heat_cool dial has two bounds, and the pointer moves the nearest one
  // alone, so the threshold, the arc patch and the committed payload must all
  // go through that captured object.
  assert.match(source, /this\._dialDrag = drag;/);
  assert.match(source, /this\._dialDrag\.active = true;[\s\S]{0,120}?this\._dragConsumed = true;/);
  assert.match(source, /Math\.hypot\(moveEvent\.clientX - drag\.startClientX, moveEvent\.clientY - drag\.startClientY\) < DIAL_DRAG_THRESHOLD_PX/);
  assert.match(source, /clampTarget\(next, drag\.entity, drag\.step, this\._stepOverride\)/);
  assert.match(source, /dialBoundValue\(next, drag\.bound, drag\.entity, drag\.step\)/);
  assert.match(source, /if \(drag\.bound === 'low'\) drag\.low = value; else drag\.high = value;/);
  assert.match(source, /this\._patchDial\(\{ target_temp_low: drag\.low, target_temp_high: drag\.high \}\);/);
  assert.match(source, /this\._patchDial\(\{ temperature: value \}\);/);
  assert.match(source, /if \(drag\.active && drag\.bound\) \{/);
  assert.match(source, /this\._setTemperature\(null, drag\.entity, \{ payload: \{ target_temp_low: drag\.low, target_temp_high: drag\.high \}, debounce: true \}\);/);
  assert.match(source, /this\._setTemperature\(drag\.value, drag\.entity, \{ debounce: true \}\);/);
  assert.match(source, /const onCancelDial = \(\) => \{/);
  // The patch merges the optimistic payload, so a pending value is never
  // shadowed by a stale attribute while the finger is still on the dial.
  assert.match(source, /_patchDial\(nextAttributes\) \{[\s\S]{0,400}\{ \.\.\.\(base\?\.attributes \|\| \{\}\), \.\.\.nextAttributes \}/);
  assert.match(source, /_bindHeroControls\(hero, \{ entity: c\.entity, adjustable: heroAdjustable, dial: true \}\)/);
  assert.match(source, /if \(active\?\.matches\?\.\('\.dial\[role="slider"\]'\)\) return '\.dial\[role="slider"\]';/);
});
