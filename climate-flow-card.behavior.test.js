// Card behaviour: services, optimistic rendering, focus, actions, haptics,
// animations, the editor and the custom-element registration.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ClimateFlowCard, ClimateFlowCardEditor, CLIMATE_FLOW_CARD_TAG, CLIMATE_FLOW_CARD_EDITOR_TAG,
  registerClimateFlowElements, isClimateFlowElementsRegistered, isHomeAssistantFrontendReady,
  scheduleClimateFlowReregistration, temperaturePayload, targetModel, defaultCardConfig,
  configSchemaFields, cardStrings, formatNumber, pillStatusParts, currentTemperatureDisplay,
  CARD_SURFACES, normalizeAccentColor, normalizeSurface, CARD_OPTION_DEFAULTS, cardDefault,
  HAPTIC_STYLES, HAPTIC_PATTERNS, hapticPattern, normalizeHapticStyle, vibrateSupported,
  fireHaptic, ANIMATION_DURATION_DEFAULT, normalizeAnimationDuration, SCHEDULE_SCAN_TTL_MS,
} from './frontend/climate-flow-card.js';

import {
  readCardSource, configuredCard, fakeRegistry, fakeTimers, withBrowserStubs,
} from './test-support/card-helpers.js';

test('pill status and temperatures preserve readable separators and spacing', () => {
  assert.deepEqual(pillStatusParts({ statusText: 'Off', relativeText: '1 hour ago' }), ['Off', '1 hour ago']);
  assert.equal(currentTemperatureDisplay(20.5, '°C', 'it-IT'), `${formatNumber(20.5, 'it-IT')} °C`);
  const source = readCardSource();
  assert.match(source, /\.status-line span\+span:before\{content:' · '/);
  assert.match(source, /overflow-x:auto;overflow-y:hidden;overscroll-behavior-inline:contain/);
  assert.match(source, /\.meta\{flex:1 1 0;min-width:0/);
});

test('temperature inputs and +/- controls use polished theme-aware styling', () => {
  const source = readCardSource();
  assert.match(source, /\.field \.temperature-field\{[^}]*linear-gradient/s);
  assert.match(source, /\.temperature-value:focus-within\{[^}]*box-shadow/s);
  assert.match(source, /\.field \.temperature-value input\{[^}]*font-variant-numeric:tabular-nums/s);
  assert.match(source, /\.temperature-step\{[^}]*font-weight:700/s);
  assert.match(source, /adjustTemperatureInput\(input, -1, true/);
  assert.match(source, /\.body button\[data-delta\]\{[^}]*width:38px;height:38px[^}]*background:color-mix\(in srgb,var\(--cf-accent\) 9%,transparent\)[^}]*font-weight:600/s);
  assert.match(source, /\.row button\[data-delta\]\{[^}]*width:38px;height:38px[^}]*background:color-mix\(in srgb,var\(--cf-accent\) 9%,transparent\)[^}]*font-weight:600/s);
  assert.match(source, /unit\.setAttribute\('aria-hidden', 'true'\)/);
});

test('the pill-card target keeps its original unboxed setpoint appearance', () => {
  const source = readCardSource();
  assert.match(source, /\.controls\{[^}]*display:flex;align-items:center;gap:2px[^}]*background:color-mix\(in srgb,var\(--secondary-background-color\) 62%,transparent\)[^}]*border-radius:15px;padding:3px/);
  assert.match(source, /\.controls button\{[^}]*background:transparent;border:0;border-radius:11px;min-height:38px;display:inline-flex;align-items:center;justify-content:center;padding:8px 11px/);
  assert.match(source, /\.controls \.setpoint\{font-weight:700;min-width:62px;text-align:center;background:transparent;font-size:17px;padding:8px 4px;font-variant-numeric:tabular-nums;letter-spacing:-\.03em\}/);
  assert.match(source, /@container climate-flow-card \(min-width:640px\)[^]*?\.controls \.setpoint\{min-width:66px;font-size:18px;padding:8px 4px\}/);
  // The setpoint is the hero of the row, not a third button: bare number, no chrome.
  assert.doesNotMatch(source, /\.controls \.setpoint\{[^}]*border:/);
  assert.doesNotMatch(source, /\.controls \.setpoint\{[^}]*box-shadow:/);
  assert.match(source, /\.controls button\[data-delta\]:not\(:disabled\):hover\{background:color-mix\(in srgb,var\(--cf-accent\) 16%,transparent\)/);
  assert.match(source, /\.controls button\[data-delta\]\.step-feedback:not\(:disabled\)\{background:color-mix\(in srgb,var\(--cf-accent\) 18%,transparent\)[^}]*transform:scale\(\.96\)\}/);
  assert.match(source, /\.status\[data-climate-state="active"\]\[data-show-state-indicator="true"\]::before/);
  assert.match(source, /\.status\[data-climate-state="unavailable"\]\{color:var\(--error-color\)\}/);
});

test('card layouts are mobile-first and scale from their own container width', () => {
  const source = readCardSource();
  const layouts = [
    ['pill', source.slice(source.indexOf('_renderPill() {'), source.indexOf('_renderCompact() {'))],
    ['compact', source.slice(source.indexOf('_renderCompact() {'), source.indexOf('_scheduleSensor() {'))],
    ['circular', source.slice(source.indexOf('_renderCircular() {'), source.indexOf('_scheduleProgram() {'))],
  ];
  for (const [layout, css] of layouts) {
    assert.match(css, /:host\{display:block;container-type:inline-size;container-name:climate-flow-card/, `${layout} measures its available card width`);
    assert.match(css, /@container climate-flow-card \(max-width:320px\)/, `${layout} has a narrow-card treatment`);
    assert.match(css, /@container climate-flow-card \(min-width:\d+px\)/, `${layout} enhances the mobile base when there is room`);
    assert.doesNotMatch(css, /@media\s*\(max-width:\s*420px\)/, `${layout} does not rely on viewport-first overrides`);
  }
  assert.match(layouts[0][1], /\.icon\{width:42px;height:42px;flex:0 0 42px;border-radius:14px/);
  assert.match(layouts[0][1], /\.pill\{display:grid;grid-template-columns:minmax\(0,1fr\) auto auto;grid-template-areas:"identity current schedule" "identity next next" "controls controls controls"/);
  assert.match(layouts[0][1], /@container climate-flow-card \(min-width:640px\)\{[^]*?\.pill\{display:flex/);
  assert.match(layouts[0][1], /\.controls\{[^}]*scrollbar-width:none/);
  assert.match(layouts[1][1], /\.target\{font-size:34px/);
  assert.match(layouts[1][1], /\.target\{font-size:34px[^}]*flex:0 0 auto/);
  assert.match(layouts[1][1], /\.body\{overflow-x:auto;overflow-y:hidden;padding-bottom:2px;scrollbar-width:none;[^}]*-webkit-overflow-scrolling:touch;overscroll-behavior-inline:contain\}/);
  // A phone keeps the slider on a row of its own instead of a stub between the
  // steps and the mode select.
  assert.match(layouts[1][1], /@container climate-flow-card \(max-width:420px\)\{\.body\{flex-wrap:wrap/);
  assert.match(layouts[2][1], /\.dial\{width:min\(100%,200px\)/);
  assert.match(layouts[2][1], /\.row\{justify-self:center;display:flex;align-items:center;justify-content:center;gap:2px;flex-wrap:wrap;min-width:0;max-width:100%/);
});

test('card service wrapper consumes rejections and exposes them for accessible reporting', async () => {
  const card = new ClimateFlowCard();
  const reported = [];
  card._hass = { callService: async () => { throw new Error('service unavailable'); } };
  card._showServiceError = (error) => reported.push(error.message);
  await assert.doesNotReject(card._service('climate', 'set_temperature', { temperature: 21 }));
  assert.deepEqual(reported, ['service unavailable']);
});

test('editor builds its sections once and never resets the shadow root (static check, no rendering)', () => {
  const source = readCardSource();
  const start = source.indexOf('export class ClimateFlowCardEditor');
  const end = source.indexOf('export class ClimateFlowCard extends');
  assert.ok(start !== -1 && end !== -1 && start < end);
  const editor = source.slice(start, end);
  assert.doesNotMatch(editor, /shadowRoot\.innerHTML\s*=/);
  // hass ticks reach the live controls and preview without rebuilding the DOM.
  assert.match(editor, /if \(this\._entityPicker\) this\._entityPicker\.hass = value;/);
  assert.match(editor, /this\.shadowRoot\.append\(style, panel, previewBox\)/);
  // A field edit compares the merged config before dispatching config-changed.
  assert.match(editor, /if \(sameCardConfig\(this\._config, next\)\) return;/);
  // The dialog opens wide (large/full) while the editor is mounted.
  assert.match(editor, /_widenDialog/);
  assert.match(editor, /hui-dialog-edit-card/);
});

test('editor renders localized sections with help text and an inert live preview', () => {
  const source = readCardSource();
  const start = source.indexOf('export class ClimateFlowCardEditor');
  const end = source.indexOf('export class ClimateFlowCard extends');
  const editor = source.slice(start, end);
  // Section titles come from the localized sections map, fields from fieldLabel.
  assert.match(editor, /strings\.sections\[section\.name\] \|\| section\.name/);
  assert.match(editor, /fieldLabel\(strings, name\)/);
  assert.match(editor, /strings\.help\[name\] \|\| ''/);
  // Switch rows are role=switch inputs bound to boolean config keys.
  assert.match(editor, /input\.type = 'checkbox'/);
  assert.match(editor, /setAttribute\('role', 'switch'\)/);
  // The preview is a real card fed with the edited config, but inert:
  // clicks must never call services while the user is only configuring.
  assert.match(source, /\.preview\{pointer-events:none\}/);
  assert.match(editor, /document\.createElement\('climate-flow-card'\)/);
  assert.match(editor, /this\._preview\.hass = value;/);
  // A null or empty step is stripped before it can reach the card.
  assert.match(editor, /delete raw\.step/);
});

test('accent colour and surface options normalise, validate and reach the chrome', () => {
  // Normalisation keeps a hand-written config from breaking the render.
  assert.equal(normalizeAccentColor('#3F9CF4'), '#3f9cf4');
  assert.equal(normalizeAccentColor(' #abc '), '#abc');
  assert.equal(normalizeAccentColor('#12345'), null);
  assert.equal(normalizeAccentColor('red'), null);
  assert.equal(normalizeAccentColor(undefined), null);
  assert.equal(normalizeAccentColor(42), null);
  assert.deepEqual(CARD_SURFACES, ['default', 'elevated', 'blend']);
  assert.equal(normalizeSurface('elevated'), 'elevated');
  assert.equal(normalizeSurface('blend'), 'blend');
  assert.equal(normalizeSurface('glass'), 'default');
  assert.equal(normalizeSurface(undefined), 'default');
  // A typo in YAML fails loudly instead of being silently ignored.
  assert.throws(() => configuredCard({ ...defaultCardConfig('climate.living_room'), accent_color: 'red' }), /hex colour/);
  assert.throws(() => configuredCard({ ...defaultCardConfig('climate.living_room'), surface: 'glass' }), /surface must be one of/);
  // Accepted values are stored normalised, and an emptied editor field is dropped.
  assert.equal(configuredCard({ ...defaultCardConfig('climate.living_room'), accent_color: '#ABCDEF' }).config.accent_color, '#abcdef');
  assert.equal(configuredCard({ ...defaultCardConfig('climate.living_room'), surface: 'blend' }).config.surface, 'blend');
  const emptied = configuredCard({ ...defaultCardConfig('climate.living_room'), accent_color: '', surface: '' });
  assert.equal(Object.hasOwn(emptied.config, 'accent_color'), false);
  assert.equal(Object.hasOwn(emptied.config, 'surface'), false);

  // The chrome lands on ha-card, the element every accent rule reads from.
  const card = configuredCard({ ...defaultCardConfig('climate.living_room'), accent_color: '#ABC', surface: 'blend' });
  const sets = [], removed = [];
  const recording = () => ({ style: { setProperty: (key, value) => sets.push([key, value]), removeProperty: (key) => removed.push(key) }, dataset: {} });
  const target = recording();
  Object.defineProperty(card, 'shadowRoot', { value: { querySelector: (selector) => (selector === 'ha-card' ? target : null) }, configurable: true });
  card._applyCardChrome();
  assert.deepEqual(sets, [['--climate-flow-accent-color', '#abc'], ['--cf-motion', '220ms']]);
  assert.equal(target.dataset.surface, 'blend');
  assert.equal(target.dataset.motion, 'on');
  // Without an override the property is removed and the surface falls back.
  const plain = configuredCard(defaultCardConfig('climate.living_room'));
  const plainTarget = recording();
  Object.defineProperty(plain, 'shadowRoot', { value: { querySelector: () => plainTarget }, configurable: true });
  plain._applyCardChrome();
  assert.deepEqual(removed, ['--climate-flow-accent-color']);
  assert.equal(plainTarget.dataset.surface, 'default');
  assert.equal(plainTarget.dataset.motion, 'on');
  // Disabling animations flips the motion flag and a duration override feeds
  // the same custom property.
  const still = configuredCard({ ...defaultCardConfig('climate.living_room'), animations: false, animation_duration: 500 });
  const stillTarget = recording();
  Object.defineProperty(still, 'shadowRoot', { value: { querySelector: () => stillTarget }, configurable: true });
  still._applyCardChrome();
  assert.equal(stillTarget.dataset.motion, 'off');
  assert.equal(sets.at(-1)[0], '--cf-motion');
  assert.equal(sets.at(-1)[1], '500ms');
});

test('the scheduler sensor lookup scans the states once and then reuses its id', () => {
  const sensor = {
    entity_id: 'sensor.living_room_schedule',
    state: 'idle',
    attributes: { scheduler_domain: 'climate_flow_scheduler', climate_entity: 'climate.living_room' },
  };
  let scans = 0;
  const countingStates = (states) => new Proxy(states, {
    ownKeys(target) { scans += 1; return Reflect.ownKeys(target); },
  });
  const card = configuredCard(defaultCardConfig('climate.living_room'));
  card._hass = { states: countingStates({ 'sensor.living_room_schedule': sensor }) };
  assert.equal(card._scheduleSensor(), sensor);
  assert.equal(scans, 1, 'the first lookup scans the state machine');
  assert.equal(card._scheduleSensor(), sensor);
  assert.equal(scans, 1, 'following ticks reuse the cached entity id');

  // A moved sensor is discovered again and the cache follows it.
  const replacement = { ...sensor, entity_id: 'sensor.living_room_schedule_2' };
  card._hass = { states: countingStates({ 'sensor.living_room_schedule_2': replacement }) };
  assert.equal(card._scheduleSensor(), replacement);
  assert.equal(scans, 2, 'a stale cached id falls back to one rescan');
});

test('only this entity\'s own program sensor is ever used', () => {
  const card = configuredCard(defaultCardConfig('climate.living_room'));
  // Another climate entity's program: same marker, different owner.
  const foreign = {
    entity_id: 'sensor.kitchen_schedule',
    state: 'idle',
    attributes: { scheduler_domain: 'climate_flow_scheduler', climate_entity: 'climate.kitchen' },
  };
  card._hass = { states: { 'sensor.kitchen_schedule': foreign } };
  assert.equal(card._scheduleSensor(), null, 'a program of another entity is not this card\'s');
  assert.equal(card._scheduleProgram(), null);

  // The status sensor carries the marker but no program: it must never be
  // read as if it were this entity's schedule.
  const status = { entity_id: 'sensor.programs', state: '1', attributes: { scheduler_domain: 'climate_flow_scheduler' } };
  card._hass = { states: { 'sensor.programs': status } };
  card._scheduleSensorId = null;
  card._scheduleMissAt = 0;
  assert.equal(card._scheduleSensor(), null);
  assert.equal(card._scheduleProgram(), null, 'the backend marker is not a program');

  // The right owner is what makes the attributes a program.
  card._hass = { states: { 'sensor.living_room_schedule': {
    entity_id: 'sensor.living_room_schedule',
    state: 'active',
    attributes: { scheduler_domain: 'climate_flow_scheduler', climate_entity: 'climate.living_room', enabled: true, slots: [] },
  } } };
  card._scheduleSensorId = null;
  card._scheduleMissAt = 0;
  assert.equal(card._scheduleProgram()?.enabled, true);
});

test('a missing program sensor is not re-scanned on every tick', () => {
  let scans = 0;
  const countingStates = (states) => new Proxy(states, {
    ownKeys(target) { scans += 1; return Reflect.ownKeys(target); },
  });
  const card = configuredCard(defaultCardConfig('climate.living_room'));
  const states = { 'climate.living_room': { entity_id: 'climate.living_room', state: 'heat', attributes: {} } };
  card._hass = { states: countingStates(states) };
  assert.equal(card._scheduleSensor(), null);
  assert.equal(card._scheduleSensor(), null);
  assert.equal(scans, 1, 'a cached miss is trusted instead of rescanning the state machine');

  // The cached miss expires: a program created elsewhere shows up by itself.
  card._scheduleMissAt = Date.now() - SCHEDULE_SCAN_TTL_MS - 1;
  states['sensor.living_room_schedule'] = {
    entity_id: 'sensor.living_room_schedule',
    state: 'idle',
    attributes: { scheduler_domain: 'climate_flow_scheduler', climate_entity: 'climate.living_room' },
  };
  assert.equal(card._scheduleSensor()?.entity_id, 'sensor.living_room_schedule');
  assert.equal(scans, 2, 'the expired miss is re-checked exactly once');
});

test('actions, mode accents, language and main temperature are wired in both layouts', () => {
  const source = readCardSource();
  // Background gestures: tap, double tap (after its window) and long press.
  assert.match(source, /this\._runCardAction\(this\.config\.tap_action\)/);
  assert.match(source, /this\._runCardAction\(doubleTap\)/);
  assert.match(source, /this\._runCardAction\(hold\)/);
  assert.match(source, /pointerdown', \(ev\)=>\{ if \(!eligible\(ev\)\) return;/);
  assert.match(source, /normalizeCardAction\(this\.config\.tap_action, 'toggle'\)/);
  assert.match(source, /this\._holdFired\s*=\s*true/);
  // The aria-label tells what the background does instead of assuming toggle.
  assert.equal((source.match(/_actionLabel\(t\)/g) || []).length, 3, 'every layout labels the card by its tap action');
  // The mode accent only fills in when no explicit accent is configured.
  assert.match(source, /normalizeAccentColor\(this\.config\?\.accent_color\) \|\| modeAccentColor\(/);
  // main_temperature drives the hero slot of each layout, with the shared
  // fallback rule (an empty hero takes the other temperature).
  assert.ok((source.match(/heroTemperaturePlan\(\{/g) || []).length >= 2, 'both layouts plan hero and chip');
  assert.match(source, /const showHero = \(plan\.hero === 'target' && hasTarget\)/);
  // The entity picture swaps the glyph in both layouts.
  assert.ok((source.match(/this\._paintIcon\(/g) || []).length >= 2, 'both layouts paint the entity picture');
  assert.match(source, /_paintIcon\(box, glyph, picture\)/);
});

test('haptics, motion and drag helpers normalise without a vibration API', () => {
  assert.deepEqual(HAPTIC_STYLES, ['light', 'medium', 'heavy']);
  assert.deepEqual(hapticPattern('light'), [8]);
  assert.deepEqual(hapticPattern('heavy'), [26]);
  assert.deepEqual(hapticPattern('bogus'), HAPTIC_PATTERNS.medium);
  assert.equal(normalizeHapticStyle('heavy'), 'heavy');
  assert.equal(normalizeHapticStyle('nope'), 'medium');
  assert.equal(normalizeAnimationDuration(500), 500);
  assert.equal(normalizeAnimationDuration('250'), 250);
  assert.equal(normalizeAnimationDuration(0), ANIMATION_DURATION_DEFAULT);
  assert.equal(normalizeAnimationDuration('bad'), ANIMATION_DURATION_DEFAULT);
  assert.equal(normalizeAnimationDuration(999999), 2000);
  // Node exposes no navigator.vibrate: firing a haptic must be a silent no-op.
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  if (original && !original.configurable) return;
  delete globalThis.navigator;
  assert.equal(vibrateSupported(), false);
  assert.equal(fireHaptic({ haptics: true, haptics_style: 'heavy' }), false);
  const seen = [];
  Object.defineProperty(globalThis, 'navigator', { value: { vibrate: (pattern) => { seen.push(pattern); return true; } }, configurable: true, writable: true });
  try {
    assert.equal(vibrateSupported(), true);
    assert.equal(fireHaptic({ haptics: true, haptics_style: 'light' }), true);
    assert.deepEqual(seen, [[8]]);
    assert.equal(fireHaptic({ haptics: true }), true);
    assert.deepEqual(seen.at(-1), [16]);
    assert.equal(fireHaptic({ haptics: false, haptics_style: 'heavy' }), false);
    assert.equal(fireHaptic(undefined), false);
    assert.deepEqual(seen.length, 2);
  } finally {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else delete globalThis.navigator;
  }
  // Config validation: bad feedback options fail loudly, good ones normalise.
  assert.throws(() => configuredCard({ ...defaultCardConfig('climate.living_room'), haptics: 'yes' }), /haptics must be true or false/);
  assert.throws(() => configuredCard({ ...defaultCardConfig('climate.living_room'), animations: 1 }), /animations must be true or false/);
  assert.throws(() => configuredCard({ ...defaultCardConfig('climate.living_room'), haptics_style: 'soft' }), /haptics_style must be one of/);
  assert.throws(() => configuredCard({ ...defaultCardConfig('climate.living_room'), animation_duration: -5 }), /animation_duration/);
  const tuned = configuredCard({ ...defaultCardConfig('climate.living_room'), haptics: false, animations: false, haptics_style: 'heavy', animation_duration: '400' });
  assert.equal(tuned.config.haptics, false);
  assert.equal(tuned.config.animations, false);
  assert.equal(tuned.config.haptics_style, 'heavy');
  assert.equal(tuned.config.animation_duration, 400);
  const defaults = configuredCard(defaultCardConfig('climate.living_room'));
  assert.equal(defaults.config.haptics, true);
  assert.equal(defaults.config.animations, true);
  assert.equal(defaults.config.haptics_style, 'medium');
  assert.equal(Object.hasOwn(defaults.config, 'animation_duration'), false);
  // The feedback options are part of the default table, so the editor and the
  // YAML stripping treat them like every other option.
  for (const name of ['haptics', 'haptics_style', 'animations', 'animation_duration']) {
    assert.equal(cardDefault(name, 'climate.living_room'), CARD_OPTION_DEFAULTS[name], name);
    assert.ok(configSchemaFields().some((entry) => entry.name === name), `${name} is exposed in the editor`);
    for (const lang of ['en', 'it']) assert.ok(cardStrings(lang).help[name], `${lang} help for ${name}`);
  }
});

test('editor field sync resolves defaults instead of the raw config', () => {
  // The editor keeps only non-default values in its config, so a control that
  // reads the raw config back shows every default as switched off: the
  // schedule-button toggle used to render off while the card showed it.
  const source = readCardSource();
  const start = source.indexOf('export class ClimateFlowCardEditor');
  const end = source.indexOf('export class ClimateFlowCard extends');
  const editor = source.slice(start, end);
  assert.ok(start !== -1 && end > start, 'editor class slice');
  assert.match(editor, /const checked = Boolean\(this\._value\(name\)\)/);
  assert.match(editor, /const accent = normalizeAccentColor\(this\._value\(name\)\)/);
  assert.match(editor, /const current = this\._value\(name, control\._options \|\| \[\]\)/);
  assert.match(editor, /const value = this\._value\(name\) \?\? ''/);
  // Building reads the resolved value too, not the stripped config.
  assert.match(editor, /input\.checked = Boolean\(this\._value\(item\.name\)\)/);
  // The only direct read of the raw config lives inside _value itself.
  assert.equal((editor.match(/this\._config\[/g) || []).length, 1, 'raw config is read only by _value');
});

test('hero slider focus survives optimistic renders for held arrow keys', () => {
  const card = configuredCard(defaultCardConfig('climate.living_room'));
  let active = {
    matches: (selector) => selector === '.setpoint[role="slider"]',
  };
  let restored = false;
  const hero = { focus: () => { restored = true; active = hero; }, isConnected: true };
  const root = {
    host: card,
    get activeElement() { return active; },
    querySelector: (selector) => selector === '.setpoint[role="slider"]' ? hero : null,
  };
  Object.defineProperty(card, 'shadowRoot', { value: root, configurable: true });
  card._render = () => { active = root; };
  card._renderPreservingDeltaFocus();
  assert.equal(restored, true);
  assert.equal(active, hero);
});

test('compact layout carries the premium accent, surface and hero-number treatment', () => {
  const source = readCardSource();
  const compact = source.slice(source.indexOf('_renderCompact() {'), source.indexOf('_scheduleSensor() {'));
  // Surface variants hang off the card element, keyed by data-surface.
  assert.match(compact, /ha-card\[data-surface="elevated"\]/);
  assert.match(compact, /ha-card\[data-surface="blend"\]/);
  assert.match(compact, /--cf-accent:var\(--climate-flow-accent-color,var\(--primary-color\)\)/);
  // Hero target: number and unit are separate spans, the state chip is tinted.
  assert.match(compact, /unitText\.className='unit'/);
  assert.match(compact, /targetText\.append\(value, unitText\)/);
  assert.match(compact, /\.chip\.state\{/);
  assert.match(compact, /this\._statusDisplay\(e, t\), 'state'\)/);
  // The icon tells an enabled mode from an active heating call.
  assert.match(compact, /\.icon\[data-active="true"\]/);
  assert.match(compact, /root\.querySelector\('\.icon'\)\.dataset\.active = String\(active\)/);
  assert.match(compact, /dataset\.heating = String\(!unavailable && isClimateHeating\(e\)\)/);
  assert.match(compact, /--fill,50%/);
  assert.match(compact, /paintSliderFill\(slider\)/);
  assert.match(compact, /\.slider'\)\?\.addEventListener\('input', \(ev\) => paintSliderFill\(ev\.target\)\)/);
  // The surface option must work in the pill layout too, otherwise the editor
  // offers a choice that silently does nothing on the default layout.
  const pill = source.slice(source.indexOf('_renderPill() {'), source.indexOf('_renderCompact() {'));
  assert.match(pill, /ha-card\[data-surface="elevated"\]/);
  assert.match(pill, /ha-card\[data-surface="blend"\]/);
  // The shared control gates must survive the restyle.
  assert.match(compact, /if \(c\.show_step_controls\) for \(const \[d,label,text\]/);
  assert.match(compact, /if \(c\.show_mode_buttons && modeList\.length\)/);
});

test('editor exposes a colour picker with a theme reset and default-first segments', () => {
  const source = readCardSource();
  assert.match(source, /if \(selector\.color\) return this\._buildColor\(item, strings\)/);
  assert.match(source, /input\.type = 'color'/);
  assert.match(source, /this\._themeAccent\(\)/);
  assert.match(source, /group\._options = options/);
  assert.match(source, /const current = this\._value\(item\.name, options\)/);
  assert.match(source, /this\._value\(name, control\._options \|\| \[\]\)/);
  assert.match(source, /reset\.disabled = !current/);
});

test('control toggles gate +/- buttons and the HVAC select in both layouts', () => {
  const source = readCardSource();
  const pill = source.slice(source.indexOf('_renderPill() {'), source.indexOf('_renderCompact() {'));
  const compact = source.slice(source.indexOf('_renderCompact() {'), source.indexOf('_scheduleSensor() {'));
  // Pill: the mode select is rendered only when show_mode_buttons is on (it
  // used to be missing entirely), and the +/- pair honors show_step_controls.
  assert.match(pill, /if \(c\.show_step_controls && adjustable\) \{ const minus/);
  assert.match(pill, /if \(c\.show_mode_buttons && modeList\.length\) \{ const select/);
  // Compact: same gates around the slider buttons and the hvac-mode select.
  assert.match(compact, /if \(c\.show_step_controls\) for \(const \[d,label,text\]/);
  assert.match(compact, /if \(c\.show_mode_buttons && modeList\.length\)/);
});

test('editor widening toggles the HA edit dialog large flag and restores it', () => {
  const editor = new ClimateFlowCardEditor();
  const dialog = { large: false };
  editor._findEditDialog = () => dialog;
  editor.connectedCallback();
  assert.equal(dialog.large, true);
  editor.disconnectedCallback();
  assert.equal(dialog.large, false);
  // A dialog the user already enlarged stays enlarged on close.
  const own = { large: true };
  const editor2 = new ClimateFlowCardEditor();
  editor2._findEditDialog = () => own;
  editor2.connectedCallback();
  assert.equal(own.large, true);
  editor2.disconnectedCallback();
  assert.equal(own.large, true);
  // A missing dialog (editor outside the HA dialog) is a harmless no-op.
  const editor3 = new ClimateFlowCardEditor();
  editor3._findEditDialog = () => null;
  editor3.connectedCallback();
  editor3.disconnectedCallback();
});

test('the schedule dialog wires the range toggle, the pair fields and the payload', () => {
  const source = readCardSource();
  // The toggle only appears where heat_cool exists, but an already dual slot
  // keeps it so the user can go back to one temperature.
  assert.match(source, /const rangeCapable = schedulableModes\(entity\)\.includes\('heat_cool'\)/);
  assert.match(source, /if \(rangeCapable \|\| slot\.range\)/);
  assert.match(source, /rangeInput\.addEventListener\('change'/);
  // Switching on seeds a pair (live range when the entity has one), switching
  // off reuses the low bound, which is already on the entity grid.
  assert.match(source, /slot\.targetTempLow = liveLow; slot\.targetTempHigh = liveHigh;/);
  assert.match(source, /seedRange\(slot\.temperature, effectiveStep\(entity, this\.config\.step\)/);
  assert.match(source, /slot\.temperature = numeric\(slot\.targetTempLow\)/);
  // The slot fields render one shape or the other, never both.
  assert.match(source, /if \(slot\.range\) entries\.push\(\['targetTempLow', t\.targetLowField, 'number'\], \['targetTempHigh', t\.targetHighField, 'number'\]\)/);
  assert.match(source, /else entries\.push\(\['temperature', t\.targetField, 'number'\]\)/);
  // Save goes through the single payload builder and validates with the entity.
  assert.match(source, /slots: this\._scheduleDraft\.slots\.map\(draftSlotPayload\)/);
  assert.match(source, /validateScheduleDraft\(this\._scheduleDraft, t, entity\)/);
  assert.doesNotMatch(source, /temperature: Number\(s\.temperature\)/, 'the inline single-shape payload is gone');
});

test('pill schedule pill is a sibling of temperature controls in markup', () => {
  const source = readCardSource();
  const pillSection = source.slice(source.indexOf('  _renderPill() {'), source.indexOf('  _renderCompact() {'));
  assert.match(pillSection, /<div class="controls"><\/div><div class="actions"><button class="schedule"/);
  assert.match(pillSection, /this\._addAuxiliaryButton\(actions\)/);
  assert.doesNotMatch(pillSection, /controls\.append\(schedule\)/);
});

test('pill shadow CSS scopes a hidden rule to .pill (static presence check, no rendering)', () => {
  // No DOM available here, so verify the pill shadow CSS statically: an
  // explicit `.pill [hidden]` rule must beat the author `.current`/`.controls`
  // display declarations (which otherwise override the UA `[hidden] none`).
  const source = readCardSource();
  const pillStart = source.indexOf('  _renderPill() {');
  const compactStart = source.indexOf('  _renderCompact() {');
  assert.ok(pillStart !== -1 && compactStart !== -1 && pillStart < compactStart);
  const pillSection = source.slice(pillStart, compactStart);
  assert.match(pillSection, /\.pill\s*\[hidden\][^{]*\{[^}]*display\s*:\s*none\s*!important/);
  const compactSection = source.slice(compactStart);
  assert.doesNotMatch(compactSection, /\.pill\s*\[hidden\]/);
});

test('calendar button accent CSS exists per layout (static presence check, no rendering)', () => {
  // The calendar button is tinted with the same accent used by the active
  // current-temperature chip when the schedule program is enabled; verify the
  // rule is present and scoped in both layouts without rendering.
  const source = readCardSource();
  const pillStart = source.indexOf('  _renderPill() {');
  const compactStart = source.indexOf('  _renderCompact() {');
  assert.ok(pillStart !== -1 && compactStart !== -1 && pillStart < compactStart);
  const pillSection = source.slice(pillStart, compactStart);
  const compactSection = source.slice(compactStart);
  assert.match(pillSection, /\.schedule\[data-active="true"\]\{background:color-mix\(in srgb,var\(--cf-accent\) 22%,transparent\)/);
  assert.match(compactSection, /\.head \.schedule\[data-active="true"\]\{background:color-mix\(in srgb,var\(--cf-accent\) 22%,transparent\)/);
  assert.match(pillSection, /schedule\.dataset\.active = scheduleActive/);
  assert.match(compactSection, /schedule\.dataset\.active = scheduleActive/);
});

test('card registration is idempotent in the same registry', (t) => {
  const registry = fakeRegistry();
  const win = { customCards: [] };
  withBrowserStubs(t, { registry, win });
  assert.equal(registerClimateFlowElements(), true);
  assert.equal(registerClimateFlowElements(), true);
  assert.equal(registry.get(CLIMATE_FLOW_CARD_TAG), ClimateFlowCard);
  assert.equal(registry.get(CLIMATE_FLOW_CARD_EDITOR_TAG), ClimateFlowCardEditor);
  assert.equal(registry.get(CLIMATE_FLOW_CARD_TAG), ClimateFlowCard);
  assert.equal(registry.get(CLIMATE_FLOW_CARD_EDITOR_TAG), ClimateFlowCardEditor);
  assert.equal(isClimateFlowElementsRegistered(), true);
  assert.equal(win.customCards.filter((card) => card?.type === 'climate-flow-card').length, 1);
  const [entry] = win.customCards.filter((card) => card?.type === 'climate-flow-card');
  assert.equal(entry.preview, true);
  assert.equal(entry.documentationURL, 'https://github.com/kerdx/climate-flow-card');
  assert.deepEqual(entry.getEntitySuggestion({}, 'climate.living_room'), {
    config: { type: 'custom:climate-flow-card', ...defaultCardConfig('climate.living_room') },
  });
});

test('window.customCards entry is preserved without customElements', (t) => {
  const prevElements = globalThis.customElements;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevWindow = globalThis.window;
  const win = { customCards: [] };
  delete globalThis.customElements;
  delete globalThis.HTMLElement;
  globalThis.window = win;
  t.after(() => {
    if (prevElements === undefined) delete globalThis.customElements;
    else globalThis.customElements = prevElements;
    if (prevHTMLElement === undefined) delete globalThis.HTMLElement;
    else globalThis.HTMLElement = prevHTMLElement;
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  });
  assert.equal(registerClimateFlowElements(), false);
  assert.equal(registerClimateFlowElements(), false);
  assert.equal(win.customCards.filter((card) => card?.type === 'climate-flow-card').length, 1);
});

test('card re-registers in a replaced scoped registry once the frontend is ready', (t) => {
  const win = { customCards: [] };
  const nativeRegistry = fakeRegistry();
  withBrowserStubs(t, { registry: nativeRegistry, win });
  assert.equal(registerClimateFlowElements(), true);
  assert.equal(nativeRegistry.get(CLIMATE_FLOW_CARD_TAG), ClimateFlowCard);
    // Scoped polyfill replaces window.customElements: fresh registry that only
  // knows the app bundle element, reproducing customElements.get(card) holes.
  class HomeAssistantElement {}
  const scopedRegistry = fakeRegistry({ 'home-assistant': HomeAssistantElement });
  globalThis.customElements = scopedRegistry;
  assert.equal(isHomeAssistantFrontendReady(), true);
  assert.equal(scopedRegistry.get('climate-flow-card'), undefined);
  assert.equal(registerClimateFlowElements(), true);
  assert.equal(scopedRegistry.get(CLIMATE_FLOW_CARD_TAG), ClimateFlowCard);
  assert.equal(scopedRegistry.get(CLIMATE_FLOW_CARD_EDITOR_TAG), ClimateFlowCardEditor);
      assert.equal(isClimateFlowElementsRegistered(), true);
  assert.equal(win.customCards.filter((card) => card?.type === 'climate-flow-card').length, 1);
  assert.equal(nativeRegistry.get(CLIMATE_FLOW_CARD_TAG), ClimateFlowCard);
  });

test('deferred poll registers queued attempt in the live scoped registry', (t) => {
  const win = { customCards: [] };
  withBrowserStubs(t, { registry: fakeRegistry(), win });
  assert.equal(isHomeAssistantFrontendReady(), false);
  const timers = fakeTimers();
  const warnings = [];
  const cancel = scheduleClimateFlowReregistration({
    intervalMs: 1, maxAttempts: 5,
    schedule: timers.schedule, clear: timers.clear, warn: (message) => warnings.push(String(message)),
  });
  assert.equal(typeof cancel, 'function');
  assert.equal(timers.pending.size, 1);
  const [queuedId] = [...timers.pending.keys()];
  // Scoped polyfill swaps the registry while the poll is pending: the new live
  // registry already contains home-assistant but lost our tags.
  class HomeAssistantElement {}
  const scopedRegistry = fakeRegistry({ 'home-assistant': HomeAssistantElement });
  globalThis.customElements = scopedRegistry;
  assert.equal(isHomeAssistantFrontendReady(), true);
  const queuedPoll = timers.pending.get(queuedId);
  assert.equal(typeof queuedPoll, 'function');
  timers.pending.delete(queuedId);
  queuedPoll();
  assert.equal(scopedRegistry.get(CLIMATE_FLOW_CARD_TAG), ClimateFlowCard);
  assert.equal(scopedRegistry.get(CLIMATE_FLOW_CARD_EDITOR_TAG), ClimateFlowCardEditor);
    assert.equal(isClimateFlowElementsRegistered(), true);
  assert.equal(timers.pending.size, 0);
  assert.equal(warnings.length, 0);
  cancel();
});

test('ready poll retries until the bounded limit when verification keeps failing', (t) => {
  const win = { customCards: [] };
  class HomeAssistantElement {}
  // Registry reports the frontend as ready but silently drops our tags, so
  // every register() attempt leaves verification false without throwing.
  const store = new Map([['home-assistant', HomeAssistantElement]]);
  const refusingRegistry = {
    store,
    get(tag) { return store.get(tag); },
    define(tag, ctor) {
      if (typeof ctor !== 'function') throw new TypeError('Custom element constructor must be a function');
      if (tag === 'home-assistant') {
        if (!store.has(tag)) store.set(tag, ctor);
        return;
      }
    },
  };
  withBrowserStubs(t, { registry: refusingRegistry, win });
  assert.equal(isHomeAssistantFrontendReady(), true);
  const timers = fakeTimers();
  const warnings = [];
  scheduleClimateFlowReregistration({
    intervalMs: 1, maxAttempts: 2,
    schedule: timers.schedule, clear: timers.clear, warn: (message) => warnings.push(String(message)),
  });
  assert.equal(timers.pending.size, 1);
  assert.equal(isClimateFlowElementsRegistered(), false);
  const first = [...timers.pending.values()][0];
  timers.pending.clear();
  first();
  assert.equal(timers.pending.size, 1);
  assert.equal(isClimateFlowElementsRegistered(), false);
  const second = [...timers.pending.values()][0];
  timers.pending.clear();
  second();
  assert.equal(timers.pending.size, 0);
  assert.equal(isClimateFlowElementsRegistered(), false);
  assert.equal(warnings.length, 1);
});

test('define failure in poll surfaces once and stops polling without uncaught', (t) => {
  const win = { customCards: [] };
  withBrowserStubs(t, { registry: fakeRegistry(), win });
  assert.equal(isHomeAssistantFrontendReady(), false);
  const timers = fakeTimers();
  const warnings = [];
  scheduleClimateFlowReregistration({
    intervalMs: 1, maxAttempts: 5,
    schedule: timers.schedule, clear: timers.clear, warn: (message) => warnings.push(String(message)),
  });
  assert.equal(timers.pending.size, 1);
  const [queuedId] = [...timers.pending.keys()];
  // Scoped swap delivers a live registry that reports the frontend as ready
  // but throws deterministically when defining the card tag.
  class HomeAssistantElement {}
  const store = new Map([['home-assistant', HomeAssistantElement]]);
  const throwingRegistry = {
    get(tag) { return store.get(tag); },
    define(tag, ctor) {
      if (tag === CLIMATE_FLOW_CARD_TAG) throw new TypeError('invalid constructor');
      if (typeof ctor !== 'function') throw new TypeError('Custom element constructor must be a function');
      if (!store.has(tag)) store.set(tag, ctor);
    },
  };
  globalThis.customElements = throwingRegistry;
  assert.equal(isHomeAssistantFrontendReady(), true);
  const queuedPoll = timers.pending.get(queuedId);
  assert.equal(typeof queuedPoll, 'function');
  timers.pending.delete(queuedId);
  assert.doesNotThrow(queuedPoll);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /failed to register custom elements/);
  assert.match(warnings[0], /invalid constructor/);
  assert.equal(timers.pending.size, 0);
  assert.equal(isClimateFlowElementsRegistered(), false);
});

test('cancel clears a pending poll before it runs', (t) => {
  const win = { customCards: [] };
  withBrowserStubs(t, { registry: fakeRegistry(), win });
  assert.equal(isHomeAssistantFrontendReady(), false);
  const timers = fakeTimers();
  const warnings = [];
  let ran = 0;
  const originalSchedule = timers.schedule;
  const cancel = scheduleClimateFlowReregistration({
    intervalMs: 1, maxAttempts: 5,
    schedule: (fn, ms) => originalSchedule(() => { ran += 1; fn(); }, ms),
    clear: timers.clear,
    warn: (message) => warnings.push(String(message)),
  });
  assert.equal(timers.pending.size, 1);
  const [timerId] = [...timers.pending.keys()];
  cancel();
  assert.deepEqual(timers.cleared, [timerId]);
  assert.equal(timers.pending.size, 0);
  assert.equal(ran, 0);
  cancel();
  assert.equal(timers.cleared.length, 1);
  assert.equal(warnings.length, 0);
});

test('card tap excludes controls and target updates optimistically with service rerender', () => {
 const source=readCardSource();
 assert.match(source,/role="group" aria-label="Tap card background to toggle heating"/);
 assert.doesNotMatch(source,/ha-card tabindex="0" role="button"/);
 assert.match(source,/path\.some\(node=>node!==card[\s\S]*?node\?\.matches\?\.\('button,input,select,textarea,a,\[role="slider"\],\[role="button"\],\[role="group"\]'\)/);
 assert.match(source,/node!==card && node\?\.matches\?\./);
 assert.match(source,/ev\.key==='Enter'\|\|ev\.key===' '/);
 assert.match(source,/\.slider'\)\?\.addEventListener\('change'/);
 assert.doesNotMatch(source,/\.slider'\)\?\.addEventListener\('input',[^;]*_setTemperature/);
 assert.match(source,/this\._optimistic=\{entityId:this\.config\.entity,payload\}/);
 assert.match(source,/this\._renderPreservingDeltaFocus\(\); this\._optimisticTimer=setTimeout/);
 assert.match(source,/Promise\.resolve\(\)\.then\(\(\)=>this\._hass\?\.callService\('climate','set_temperature'/);
 assert.match(source,/if\(this\._optimistic===seq\)\{clearTimeout\(this\._optimisticTimer\);this\._optimistic=null;this\._renderPreservingDeltaFocus\(\);\}/);
 assert.match(source,/catch\(\(\)=>/);
});

test('optimistic target model uses the service payload for single and dual targets', () => {
 const single={state:'heat',attributes:{temperature:20,min_temp:5,max_temp:30,target_temp_step:1}};
 const payload=temperaturePayload(single,22,0.5); assert.deepEqual(payload,{temperature:22});
 assert.equal(targetModel({...single,attributes:{...single.attributes,...payload}}).value,22);
 const dual={state:'heat_cool',attributes:{target_temp_low:18,target_temp_high:22,min_temp:5,max_temp:30,target_temp_step:1}};
 const dualPayload=temperaturePayload(dual,23,0.5); assert.deepEqual(dualPayload,{target_temp_low:21,target_temp_high:25});
 assert.deepEqual([targetModel({...dual,attributes:{...dual.attributes,...dualPayload}}).low,targetModel({...dual,attributes:{...dual.attributes,...dualPayload}}).high],[21,25]);
});

test('every card rebuild restores focus on an active +/- delta and never steals it', async (t) => {
  const source = readCardSource();

  // Static wiring: all rebuild paths go through the same wrapper, and the
  // hass gate avoids rebuilding the DOM when nothing displayed has changed.
  assert.match(source, /const signature = this\._renderSignature\(\);\s+if \(signature === this\._renderedSignature && this\.shadowRoot\) \{\s+this\._scheduleRelativeRefresh\(\);\s+return;\s+\}\s+this\._renderedSignature = signature;\s+this\._renderPreservingDeltaFocus\(\);/);
  const cardStart = source.indexOf('export class ClimateFlowCard extends');
  const configStart = source.indexOf('  setConfig(config) {', cardStart);
  const hassStart = source.indexOf('  set hass(hass)', configStart);
  assert.ok(configStart !== -1 && hassStart > configStart, 'card config setter exists');
  assert.match(source.slice(configStart, hassStart), /this\._renderPreservingDeltaFocus\(\)/);
  assert.match(source, /this\._optimistic=\{entityId:this\.config\.entity,payload\}; this\._renderPreservingDeltaFocus\(\); this\._optimisticTimer=setTimeout/);
  assert.match(source, /this\._optimisticTimer=setTimeout\(\(\)=>\{this\._optimistic=null;this\._optimisticTimer=null;this\._renderPreservingDeltaFocus\(\);\},8000\)/);
  assert.match(source, /if\(this\._optimistic===seq\)\{clearTimeout\(this\._optimisticTimer\);this\._optimistic=null;this\._renderPreservingDeltaFocus\(\);\}/);
  // The wrapper captures the delta before the swap and restores it after it.
  const wrapStart = source.indexOf('_renderPreservingDeltaFocus() {');
  assert.ok(wrapStart !== -1, 'wrapper exists');
  const wrap = source.slice(wrapStart, source.indexOf('_setTemperature(', wrapStart));
  const capture = wrap.indexOf('const delta = this._focusedDelta();');
  const rebuild = wrap.indexOf('this._render();');
  const restore = wrap.indexOf('this._restoreDeltaFocus(delta);');
  assert.ok(capture !== -1 && rebuild !== -1 && restore !== -1, 'capture, render and restore all present');
  assert.ok(capture < rebuild && rebuild < restore, 'capture happens before the render and restore after it');
  assert.match(source, /activeElement\?\.dataset\?\.delta/);
  assert.match(source, /root\.querySelector\(`\[data-delta="\$\{delta\}"\]`\)\?\.focus\?\.\(\)/);

  // Behavioural checks without a DOM: a fake shadow root records every step.
  const delta = { dataset: { delta: '-0.5' } };
  const restored = ['activeElement', 'activeElement', 'render', 'activeElement', 'query [data-delta="-0.5"]', 'focus'];
  const newHarness = (callService = () => {}) => {
    const card = configuredCard(defaultCardConfig('climate.living_room'));
    const order = [];
    const focusState = { active: null };
    const shadow = { querySelector: (selector) => { order.push(`query ${selector}`); return selector === '[data-delta="-0.5"]' ? { focus: () => order.push('focus') } : null; } };
    Object.defineProperty(shadow, 'activeElement', { get: () => { order.push('activeElement'); return focusState.active; }, configurable: true });
    Object.defineProperty(card, 'shadowRoot', { value: shadow, configurable: true });
    card._render = () => order.push('render');
    card._hass = {
      states: { 'climate.living_room': { state: 'heat', attributes: { temperature: 21, min_temp: 7, max_temp: 30, target_temp_step: 0.5 } } },
      callService,
    };
    t.after(() => card.disconnectedCallback());
    return { card, order, focusState };
  };
  const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
  // Swap setTimeout just for the scheduling call, so the 8s optimistic timer
  // can be fired by hand instead of waiting or mocking global timers.
  const scheduleOf = (run) => {
    const scheduled = [];
    const realSetTimeout = globalThis.setTimeout;
    globalThis.setTimeout = (fn, ms) => { scheduled.push({ fn, ms }); return scheduled.length; };
    try { run(); } finally { globalThis.setTimeout = realSetTimeout; }
    return scheduled;
  };

  // Optimistic render, then a hass tick, then the 8s timeout: the delta that
  // owns focus keeps it through every rebuild.
  const kept = newHarness();
  kept.focusState.active = delta;
  const timers = scheduleOf(() => kept.card._setTemperature(20.5, null));
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 8000);
  assert.deepEqual(kept.order, restored);
  await flush();
  kept.order.length = 0;
  // The first tick through the setter repaints and seals the gate (HA hands
  // hass over right after setConfig), then identical ticks do nothing at all.
  const firstEntity = kept.card._hass.states['climate.living_room'];
  kept.card.hass = { ...kept.card._hass, states: { 'climate.living_room': { ...firstEntity, attributes: { ...firstEntity.attributes, temperature: 21.5 } } } };
  assert.deepEqual(kept.order, restored, 'a changed tick repaints and restores the delta focus');
  kept.order.length = 0;
  kept.card.hass = { ...kept.card._hass, states: { ...kept.card._hass.states } };
  assert.deepEqual(kept.order, [], 'an idle tick skips the rebuild entirely');
  kept.order.length = 0;
  // A tick that really changes the entity repaints and restores the delta.
  const liveEntity = kept.card._hass.states['climate.living_room'];
  kept.card.hass = { ...kept.card._hass, states: { 'climate.living_room': { ...liveEntity, attributes: { ...liveEntity.attributes, temperature: 20.5 } } } };
  assert.deepEqual(kept.order, restored, 'hass update restores the delta focus');
  kept.order.length = 0;
  timers[0].fn();
  assert.deepEqual(kept.order, restored, 'optimistic timeout restores the delta focus');

  // The same timer with focus already moved to a plain control: no restore.
  kept.order.length = 0;
  kept.focusState.active = { dataset: {} };
  const second = scheduleOf(() => kept.card._setTemperature(22, null));
  assert.deepEqual(kept.order, ['activeElement', 'activeElement', 'render']);
  kept.order.length = 0;
  second[0].fn();
  assert.deepEqual(kept.order, ['activeElement', 'activeElement', 'render']);

  // Service rollback re-renders too, and behaves the same way.
  const failing = newHarness(() => Promise.reject(new Error('service failed')));
  failing.focusState.active = delta;
  scheduleOf(() => failing.card._setTemperature(21, null));
  failing.order.length = 0;
  await flush();
  assert.equal(failing.card._optimistic, null, 'rollback clears the optimistic payload');
  assert.deepEqual(failing.order, restored, 'rollback restores the delta focus');

  const failingUnfocused = newHarness(() => Promise.reject(new Error('service failed')));
  scheduleOf(() => failingUnfocused.card._setTemperature(21, null));
  failingUnfocused.order.length = 0;
  await flush();
  assert.deepEqual(failingUnfocused.order, ['activeElement', 'activeElement', 'render']);

  // A live control that still owns focus after the swap keeps it: nothing is
  // queried and nothing is refocused.
  const keptLive = newHarness();
  keptLive.focusState.active = { dataset: { delta: '-0.5' }, isConnected: true };
  keptLive.card.hass = { ...keptLive.card._hass, states: { ...keptLive.card._hass.states } };
  assert.deepEqual(keptLive.order, ['activeElement', 'activeElement', 'render', 'activeElement']);

  // Focus already moved outside the card: the restore must not steal it back.
  // If a real entity update later rebuilds the tree while focus has fallen to
  // the document body, the captured delta is restored.
  const body = {};
  globalThis.document = { body, activeElement: { id: 'somewhere-else' } };
  try {
    const outside = newHarness();
    outside.focusState.active = delta;
    outside.card.hass = { ...outside.card._hass, states: { ...outside.card._hass.states } };
    assert.deepEqual(outside.order, ['activeElement', 'activeElement', 'render', 'activeElement']);
    globalThis.document.activeElement = body;
    outside.order.length = 0;
    const entity = outside.card._hass.states['climate.living_room'];
    outside.card.hass = { ...outside.card._hass, states: { 'climate.living_room': { ...entity, attributes: { ...entity.attributes, temperature: 21.5 } } } };
    assert.deepEqual(outside.order, restored);
  } finally { delete globalThis.document; }

  // A focus target without a delta (the slider, or nothing) is left alone.
  const plain = newHarness();
  plain.focusState.active = { dataset: {} };
  plain.card._setTemperature(21.5, null);
  assert.deepEqual(plain.order, ['activeElement', 'activeElement', 'render']);
  plain.order.length = 0;
  plain.focusState.active = null;
  plain.card._setTemperature(22, null);
  assert.deepEqual(plain.order, ['activeElement', 'activeElement', 'render']);
  plain.order.length = 0;
  assert.equal(plain.card._focusedDelta(), null);
  plain.card._restoreDeltaFocus(null);
  assert.deepEqual(plain.order, ['activeElement']);
});
