// Data and configuration checks: schema, payloads, step handling, formatting
// and the localized strings, plus the static source assertions behind them.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ClimateFlowCard, clampTarget, temperaturePayload, targetModel, hvacToggleMode, scheduleDraft,
  validateScheduleDraft, seedRange, draftSlotPayload, defaultCardConfig, configSchema,
  configSchemaFields, getEntitySuggestion, sameCardConfig, errorLabel, effectiveStep,
  normalizeLayout, isClimateActive, isClimateHeating, isScheduleEnabled, awayTemperaturePayload,
  schedulableModes, manualOverrideServicePayload, overrideDurationChoices, formatOverrideExpiry,
  overrideFocusSelector, pauseServicePayload, pauseDurationChoices, activePause,
  PAUSE_DURATIONS, STRINGS, climateStatusKey, statusLabel, modeLabel, resolveLanguage, cardStrings,
  fieldLabel, pickEntityTimestamp, formatRelativeTime, relativeRefreshDelay, formatNumber,
  pillStatusParts, CARD_SURFACES, sliderFillPercent, paintSliderFill, CARD_ACTIONS,
  normalizeCardAction, MODE_ACCENTS, modeAccentColor, cardLanguage, mainTemperatureKind,
  CARD_OPTION_DEFAULTS, cardDefault, stripCardDefaults, heroTemperaturePlan,
  MAX_PROGRAM_SLOTS, SLOT_ID_PATTERN, overlappingSlots, onAccentColor, nextChangeInfo,
} from './frontend/climate-flow-card.js';

import {
  readCardSource, readRepoFile, configuredCard,
} from './test-support/card-helpers.js';

test('module imports without browser DOM and exports the card class', () => {
  assert.equal(typeof ClimateFlowCard, 'function');
  assert.equal(typeof clampTarget, 'function');
});

test('editor schema groups the options into localized sections', () => {
  assert.deepEqual(configSchema.map((entry) => entry.type), ['grid', 'grid', 'expandable', 'expandable']);
  assert.deepEqual(configSchema.map((entry) => entry.name), ['identity', 'chips', 'controls', 'auxiliary']);
  assert.equal(configSchema[2].collapsed, true);
  assert.equal(configSchema[3].collapsed, true);
  for (const lang of ['en', 'it']) {
    const strings = cardStrings(lang);
    assert.deepEqual(Object.keys(strings.sections), ['identity', 'chips', 'controls', 'auxiliary']);
    assert.ok(strings.sections.identity && strings.sections.chips && strings.sections.controls && strings.sections.auxiliary);
  }
  // Every help entry maps to a real schema field, in both languages.
  const names = configSchemaFields().map((entry) => entry.name).sort();
  for (const lang of ['en', 'it']) {
    const help = cardStrings(lang).help;
    assert.deepEqual(Object.keys(help).sort(), names);
  }
});

test('editor schema exposes climate entity and all supported visual options', () => {
  const fields = configSchemaFields();
  assert.deepEqual(fields[0].selector.entity, { filter: { domain: ['climate'] } });
  const names = fields.map((entry) => entry.name);
  for (const name of ['entity', 'name', 'icon', 'layout', 'accent_color', 'surface', 'step', 'show_state_chip', 'show_current_temperature_chip', 'show_humidity_chip', 'show_next_change', 'show_unavailable_badge', 'show_mode_buttons', 'show_step_controls', 'show_schedule_button', 'calibration_entity', 'deadzone_entity', 'sensor_source_entity', 'child_lock_entity']) assert.ok(names.includes(name));
  // The native preset dropdown next to the setpoint is gone for good.
  assert.equal(names.includes('show_preset_modes'), false);
  assert.deepEqual(fields.find((entry) => entry.name === 'layout').selector, { select: { mode: 'dropdown', options: ['pill', 'compact', 'circular'] } });
  assert.deepEqual(fields.find((entry) => entry.name === 'surface').selector, { select: { mode: 'dropdown', options: CARD_SURFACES } });
  assert.deepEqual(fields.find((entry) => entry.name === 'accent_color').selector, { color: {} });
  assert.deepEqual(fields.find((entry) => entry.name === 'calibration_entity').selector.entity.filter.domain, ['number']);
  assert.deepEqual(fields.find((entry) => entry.name === 'deadzone_entity').selector.entity.filter.domain, ['number']);
  assert.deepEqual(fields.find((entry) => entry.name === 'sensor_source_entity').selector.entity.filter.domain, ['select']);
  assert.deepEqual(fields.find((entry) => entry.name === 'child_lock_entity').selector.entity.filter.domain, ['switch']);
  assert.deepEqual(defaultCardConfig('climate.living_room'), {
    entity: 'climate.living_room', layout: 'pill',
    show_state_chip: true, show_current_temperature_chip: true, show_humidity_chip: false, show_next_change: true,
    show_unavailable_badge: true, show_mode_buttons: true, show_step_controls: true, show_schedule_button: true,
  });
  assert.equal(Object.hasOwn(defaultCardConfig('climate.living_room'), 'show_preset_modes'), false);
  assert.equal(typeof ClimateFlowCard.getStubConfig, 'function');
  assert.equal(typeof ClimateFlowCard.getConfigElement, 'function');
});

test('no preset dropdown remains and localized override actions exist', () => {
  // Presets (none/hold/program) were dropped from the card: the climate
  // entity details remain the place to change them.
  const source = readCardSource();
  assert.doesNotMatch(source, /preset-mode|presetModes|presetServicePayload|show_preset_modes|set_preset_mode/);
  assert.doesNotMatch(source, /presetNone|t\.presets/);
  assert.deepEqual(manualOverrideServicePayload('climate.room', 21, '30m', 0.5), { climate_entity: 'climate.room', temperature: 21, duration: '30m', step: 0.5 });
  assert.deepEqual(manualOverrideServicePayload('climate.room', 21, '1h'), { climate_entity: 'climate.room', temperature: 21, duration: '1h' });
  assert.equal(manualOverrideServicePayload('climate.room', 21, '1h', 0), null);
  for (const language of ['en', 'it']) {
    const strings = cardStrings(language);
    assert.ok(strings.overrideChoice && strings.resumeSchedule && strings.overrideActive('18:00'));
    assert.deepEqual(overrideDurationChoices(strings).map(([value]) => value), ['30m', '1h', '2h', 'next_change']);
  }
  assert.equal(formatOverrideExpiry('bad date', 'en'), 'bad date');
  assert.match(formatOverrideExpiry('2026-01-01T12:00:00Z', 'en'), /2026/);
  assert.equal(overrideFocusSelector(true, null), '.slider');
  assert.equal(overrideFocusSelector(false, '0.5'), '[data-delta="0.5"]');
  assert.match(source, /set_manual_override/);
  assert.match(source, /resume_program/);
  assert.doesNotMatch(source, /globalThis\.prompt|window\.prompt/);
  assert.match(source, /dialog\.showModal\(\)/);
  assert.equal((source.match(/overrideActive\(formatOverrideExpiry\(/g) || []).length, 3, 'override expiry is visible in every layout');
  assert.match(source, /_showServiceError\(error\)/);
  assert.match(source, /dualOverrideUnsupported/);
});

test('sameCardConfig compares shallow configs so the editor can skip re-rendering', () => {
  const config = defaultCardConfig('climate.living_room');
  assert.equal(sameCardConfig(config, { ...config }), true);
  assert.equal(sameCardConfig(config, { ...config, name: 'Sala' }), false);
  assert.equal(sameCardConfig({ step: 0.5 }, { step: '0.5' }), false);
  assert.equal(sameCardConfig(undefined, config), false);
  assert.equal(sameCardConfig(config, null), false);
  assert.equal(sameCardConfig(null, null), true);
  // An absent key and an explicit undefined are equivalent for the editor.
  assert.equal(sameCardConfig(config, { ...config, extra: undefined }), true);
  assert.equal(sameCardConfig(config, { ...config, extra: 1 }), false);
});

test('entity suggestion targets climate entities only and wraps the card config', () => {
  // Home Assistant reads suggestion.config, so the suggestion must nest it.
  assert.deepEqual(getEntitySuggestion({}, 'climate.living_room'), {
    config: { type: 'custom:climate-flow-card', ...defaultCardConfig('climate.living_room') },
  });
  assert.equal(getEntitySuggestion({}, 'light.living_room'), null);
  assert.deepEqual(ClimateFlowCard.getStubConfig({ states: {} }), defaultCardConfig('climate.example'));
  assert.equal(Object.hasOwn(ClimateFlowCard.getStubConfig({ states: {} }), 'type'), false);
});

test('target is bounded and rounded to entity step', () => {
  const entity = { attributes: { min_temp: 7, max_temp: 30, target_temp_step: 0.5 } };
  assert.equal(clampTarget(19.26, entity), 19.5);
  assert.equal(clampTarget(21, entity), 21);
  assert.equal(clampTarget(40, entity), 30);
  assert.equal(clampTarget(10, { attributes: { min_temp: 0, max_temp: 10, target_temp_step: 4 } }), 8);
  assert.equal(clampTarget(10, { attributes: { min_temp: 0, max_temp: 9.9999999995, target_temp_step: 10 } }), 0);
  assert.equal(clampTarget(0.3, { attributes: { min_temp: 0.1, max_temp: 0.3, target_temp_step: 0.1 } }), 0.3);
  assert.equal(clampTarget(1, { attributes: { min_temp: 0, max_temp: 10, target_temp_step: 1e-320 } }), null);
  assert.equal(clampTarget(0, { attributes: { min_temp: 5, max_temp: 10, target_temp_step: 4 } }), 5);
  assert.equal(clampTarget(-5, { attributes: { min_temp: 5, max_temp: 10, target_temp_step: 4 } }), 5);
  assert.equal(clampTarget('bad', entity), null);
  assert.equal(clampTarget(null, entity), null);
  assert.equal(clampTarget(20, { attributes: { min_temp: null, max_temp: 30, target_temp_step: 0.5 } }), null);
  assert.equal(clampTarget(20, { attributes: { min_temp: 5, max_temp: 30, target_temp_step: 0 } }), null);
});

test('effective step prefers a valid entity step and otherwise uses fallback', () => {
  assert.equal(effectiveStep({ attributes: { target_temp_step: 0.5 } }), 0.5);
  assert.equal(effectiveStep({ attributes: { target_temp_step: 1 } }, 0.5), 1);
  assert.equal(effectiveStep({ attributes: {} }), 0.5);
  assert.equal(effectiveStep({ attributes: { target_temp_step: null } }, 0.25), 0.25);
  assert.equal(effectiveStep({ attributes: { target_temp_step: 'unavailable' } }, 0.25), 0.25);
  assert.equal(effectiveStep({ attributes: { target_temp_step: 0 } }, 0.25), null);
  assert.equal(effectiveStep({ attributes: { target_temp_step: -1 } }, 0.25), null);
  assert.equal(effectiveStep({ attributes: { target_temp_step: 'invalid' } }, 0.25), null);
  assert.equal(clampTarget(21.4, { attributes: { min_temp: 10, max_temp: 30, target_temp_step: 0 } }, 0.5), null);
  assert.equal(temperaturePayload({ state: 'heat', attributes: { min_temp: 10, max_temp: 30, temperature: 21, target_temp_step: 'invalid' } }, 21, 0.5), null);
  assert.equal(clampTarget(21.4, { attributes: { min_temp: 10, max_temp: 30, target_temp_step: 1 } }, 0.5), 21);
  assert.equal(clampTarget(21.4, { attributes: { min_temp: 10, max_temp: 30 } }, 0.5), 21.5);
});

test('an explicitly configured step overrides the entity step', () => {
  const entity = { state: 'heat', attributes: { min_temp: 10, max_temp: 30, target_temp_step: 1, temperature: 21 } };
  assert.equal(effectiveStep(entity, 0.5, 0.5), 0.5);
  assert.equal(effectiveStep(entity, 0.5, '0.5'), 0.5);
  assert.equal(effectiveStep(entity, 0.5, 1), 1);
  assert.equal(effectiveStep(entity, 0.5, null), 1);
  assert.equal(effectiveStep({ attributes: {} }, 0.5, 0.5), 0.5);
  assert.equal(effectiveStep(entity, 0.5, 0), null);
  assert.equal(effectiveStep(entity, 0.5, -1), null);
  assert.equal(effectiveStep(entity, 0.5, 'invalid'), 1);
  assert.equal(clampTarget(21.4, entity, 0.5, 0.5), 21.5);
  assert.equal(clampTarget(21.4, entity, 0.5), 21);
  assert.deepEqual(temperaturePayload(entity, 21.5, 0.5, 0.5), { temperature: 21.5 });
  assert.deepEqual(temperaturePayload(entity, 21.5, 0.5), { temperature: 22 });
});

test('card background actions normalise and keep the historic toggle behaviour', () => {
  assert.deepEqual(CARD_ACTIONS, ['toggle', 'more-info', 'none']);
  assert.equal(normalizeCardAction('more-info', 'toggle'), 'more-info');
  assert.equal(normalizeCardAction('none', 'toggle'), 'none');
  assert.equal(normalizeCardAction('turbo', 'toggle'), 'toggle');
  assert.equal(normalizeCardAction(undefined, 'none'), 'none');
  for (const [key, fallback] of [['tap_action', 'toggle'], ['hold_action', 'none'], ['double_tap_action', 'none']]) {
    assert.equal(configuredCard(defaultCardConfig('climate.living_room')).config[key], fallback, key);
    assert.equal(configuredCard({ ...defaultCardConfig('climate.living_room'), [key]: 'more-info' }).config[key], 'more-info', key);
  }
  assert.throws(() => configuredCard({ ...defaultCardConfig('climate.living_room'), tap_action: 'turbo' }), /tap_action must be one of/);
});

test('the text on the accent is chosen for contrast, not from the theme', () => {
  // The per-mode accents are pastel: the theme's --text-primary-color (white in
  // the light theme) reads 2.1:1 on the heat accent, below the 4.5:1 that the
  // small labels need, so the dark ink has to win there.
  for (const accent of Object.values(MODE_ACCENTS)) {
    assert.equal(onAccentColor(accent), '#111111', `${accent} is light: dark text`);
  }
  // A user's own accent can be dark, and then the theme ink is the readable one.
  assert.equal(onAccentColor('#1a237e'), '#ffffff');
  assert.equal(onAccentColor('#000'), '#ffffff');
  assert.equal(onAccentColor('#fff'), '#111111');
  // No accent means the theme background and the theme ink.
  assert.equal(onAccentColor(null), null);
  assert.equal(onAccentColor('chartreuse'), null);
  assert.equal(onAccentColor(undefined), null);
});

test('per-mode accents, card language and main temperature helpers', () => {
  assert.equal(MODE_ACCENTS.heat, '#f59f42');
  assert.equal(MODE_ACCENTS.cool, '#71c0ff');
  assert.equal(modeAccentColor('cool'), '#71c0ff');
  assert.equal(modeAccentColor('off'), null);
  assert.equal(modeAccentColor(undefined), null);
  assert.equal(cardLanguage({ language: 'it' }, 'en'), 'it');
  assert.equal(cardLanguage({ language: 'auto' }, 'it'), 'it');
  assert.equal(cardLanguage({}, 'it'), 'it');
  assert.equal(mainTemperatureKind('current'), 'current');
  assert.equal(mainTemperatureKind('target'), 'target');
  assert.equal(mainTemperatureKind('bogus'), 'target');
  // Both are validated like the other cosmetic options.
  assert.throws(() => configuredCard({ ...defaultCardConfig('climate.living_room'), main_temperature: 'both' }), /main_temperature/);
  assert.throws(() => configuredCard({ ...defaultCardConfig('climate.living_room'), language: 'nl' }), /language must be/);
  const card = configuredCard({ ...defaultCardConfig('climate.living_room'), language: 'it', main_temperature: 'current' });
  assert.equal(card.config.main_temperature, 'current');
  assert.equal(cardLanguage(card.config, 'en'), 'it');
});

test('the next change names the boundary and the target that starts there', () => {
  // Local times on purpose: the card shows the wall clock of the browser, and
  // the slot days and starts in the program are wall clock too.
  const monday = new Date(2026, 0, 5, 17, 30); // Monday, 17:30 local
  const now = monday.getTime();
  const at = (minutes) => new Date(now + minutes * 60e3).toISOString();
  const program = (overrides = {}) => ({
    enabled: true,
    next_change: at(30),
    slots: [
      { id: 'evening', days: [1], start: '18:00', end: '23:00', temperature: 20.5 },
      { id: 'range', days: [1], start: '18:00', end: '23:00', target_temp_low: 18, target_temp_high: 22 },
    ],
    ...overrides,
  });
  const single = nextChangeInfo(program(), now);
  assert.equal(single.time, '18:00');
  assert.equal(single.temperature, 20.5);
  assert.equal(single.low, null);
  // A boundary that only closes a slot carries no target of its own.
  const closing = nextChangeInfo(program({ next_change: at(90) }), now);
  assert.equal(closing.time, '19:00');
  assert.equal(closing.temperature, null);
  // A disabled program has no boundary, and neither has one in the past.
  assert.equal(nextChangeInfo(program({ enabled: false }), now), null);
  assert.equal(nextChangeInfo(program({ next_change: at(-1) }), now), null);
  assert.equal(nextChangeInfo(program({ next_change: null }), now), null);
  assert.equal(nextChangeInfo(null, now), null);
  // Sunday is 7 in the slot days, not 0.
  const sunday = new Date(2026, 0, 4, 17, 30);
  const sundayProgram = program({
    next_change: new Date(sunday.getTime() + 30 * 60e3).toISOString(),
    slots: [{ id: 'sunday', days: [7], start: '18:00', end: '20:00', temperature: 19 }],
  });
  assert.equal(nextChangeInfo(sundayProgram, sunday.getTime()).temperature, 19);
});

test('hero slot prefers the configured temperature and falls back, chip takes the other', () => {
  assert.deepEqual(heroTemperaturePlan({ hasTarget: true, hasCurrent: true, main: 'target' }), { hero: 'target', chip: 'current' });
  assert.deepEqual(heroTemperaturePlan({ hasTarget: true, hasCurrent: true, main: 'current' }), { hero: 'current', chip: 'target' });
  // An empty hero takes the other temperature instead of leaving a blank slot.
  assert.deepEqual(heroTemperaturePlan({ hasTarget: true, hasCurrent: false, main: 'current' }), { hero: 'target', chip: null });
  assert.deepEqual(heroTemperaturePlan({ hasTarget: false, hasCurrent: true, main: 'target' }), { hero: 'current', chip: null });
  assert.deepEqual(heroTemperaturePlan({ hasTarget: false, hasCurrent: false, main: 'target' }), { hero: null, chip: null });
  // Anything but "current" means target.
  assert.deepEqual(heroTemperaturePlan({ hasTarget: true, hasCurrent: true, main: 'bogus' }), { hero: 'target', chip: 'current' });
});

test('defaults are resolved per option and stripped from the emitted YAML', () => {
  for (const [name, fallback] of Object.entries(CARD_OPTION_DEFAULTS)) assert.equal(cardDefault(name, 'climate.living_room'), fallback, name);
  assert.equal(cardDefault('show_humidity_chip', 'climate.living_room'), false);
  assert.equal(cardDefault('accent_color', 'climate.living_room'), undefined);
  // A config at its defaults collapses to the only key that cannot be dropped.
  assert.deepEqual(stripCardDefaults({ ...defaultCardConfig('climate.living_room') }), { entity: 'climate.living_room' });
  assert.deepEqual(stripCardDefaults({ entity: 'climate.living_room', surface: 'blend', step: 1 }), { entity: 'climate.living_room', surface: 'blend', step: 1 });
  assert.deepEqual(stripCardDefaults({ entity: 'climate.living_room', name: '', accent_color: null, unknown_option: '' }), { entity: 'climate.living_room' });
  assert.deepEqual(stripCardDefaults({ entity: 'climate.living_room', type: 'custom:climate-flow-card' }), { entity: 'climate.living_room', type: 'custom:climate-flow-card' });
});

test('compact slider fill maps the value onto the entity range', () => {
  assert.equal(sliderFillPercent({ min: '7', max: '30', value: '7' }), 0);
  assert.equal(sliderFillPercent({ min: '7', max: '30', value: '30' }), 100);
  assert.equal(sliderFillPercent({ min: '7', max: '30', value: '18.5' }), 50);
  assert.equal(sliderFillPercent({ min: '5', max: '5', value: '5' }), 100);
  assert.equal(sliderFillPercent({ min: 'a', max: 'b', value: 'c' }), 100);
  assert.equal(sliderFillPercent(undefined), 100);
  const painted = [];
  const slider = { min: '0', max: '10', value: '2.5', style: { setProperty: (key, value) => painted.push([key, value]) } };
  paintSliderFill(slider);
  assert.deepEqual(painted, [['--fill', '25%']]);
  assert.equal(paintSliderFill(null), null);
});

test('new card presets carry no explicit step, so the entity step stays effective', () => {
  // The preset is not an override: an absent `step` key keeps target_temp_step
  // in charge and leaves 0.5 as the runtime fallback only.
  for (const preset of [defaultCardConfig('climate.living_room'), ClimateFlowCard.getStubConfig({ states: {} }), getEntitySuggestion({}, 'climate.living_room').config]) {
    assert.equal(Object.hasOwn(preset, 'step'), false);
    assert.equal(preset.step, undefined);
  }
  const stubCard = configuredCard(ClimateFlowCard.getStubConfig({ states: {} }));
  assert.equal(stubCard._stepOverride, null);
  assert.equal(stubCard.config.step, 0.5);
  assert.equal(effectiveStep({ attributes: { target_temp_step: 1 } }, stubCard.config.step, stubCard._stepOverride), 1);
  assert.equal(effectiveStep({ attributes: {} }, stubCard.config.step, stubCard._stepOverride), 0.5);
  assert.equal(effectiveStep({ attributes: { target_temp_step: null } }, stubCard.config.step, stubCard._stepOverride), 0.5);
  assert.deepEqual(
    temperaturePayload({ state: 'heat', attributes: { min_temp: 10, max_temp: 30, temperature: 21, target_temp_step: 1 } }, 21, stubCard.config.step, stubCard._stepOverride),
    { temperature: 21 },
  );
  const suggestedCard = configuredCard(getEntitySuggestion({}, 'climate.living_room').config);
  assert.equal(suggestedCard._stepOverride, null);
  assert.equal(effectiveStep({ attributes: { target_temp_step: 1 } }, suggestedCard.config.step, suggestedCard._stepOverride), 1);
});

test('an explicitly configured step still overrides the entity step after the preset change', () => {
  const entity = { state: 'heat', attributes: { min_temp: 10, max_temp: 30, temperature: 21, target_temp_step: 1 } };
  const card = configuredCard({ ...defaultCardConfig('climate.living_room'), step: 0.5 });
  assert.equal(card._stepOverride, 0.5);
  assert.equal(effectiveStep(entity, card.config.step, card._stepOverride), 0.5);
  assert.deepEqual(temperaturePayload(entity, 21.5, card.config.step, card._stepOverride), { temperature: 21.5 });
  assert.deepEqual(temperaturePayload(entity, 21, card.config.step, card._stepOverride), { temperature: 21 });
  const explicitStepCard = configuredCard({ ...defaultCardConfig('climate.living_room'), step: 1 });
  assert.equal(explicitStepCard._stepOverride, 1);
  assert.equal(effectiveStep({ attributes: { target_temp_step: 0.5 } }, explicitStepCard.config.step, explicitStepCard._stepOverride), 1);
  assert.throws(() => configuredCard({ ...defaultCardConfig('climate.living_room'), step: 0 }), /step must be a number greater than zero/);
  assert.throws(() => configuredCard({ ...defaultCardConfig('climate.living_room'), step: 'bad' }), /step must be a number greater than zero/);
});

test('an empty step from the editor follows the entity instead of breaking the card', () => {
  // The editor's step box is cleared to ''/null; treating that as an invalid
  // override made setConfig throw, so every toggle in the card editor failed.
  for (const step of ['', '   ', null, undefined]) {
    const card = configuredCard({ ...defaultCardConfig('climate.living_room'), step });
    assert.equal(card._stepOverride, null);
    assert.equal(card.config.step, 0.5);
  }
  // The entity step still wins at runtime for an emptied box.
  const card = configuredCard({ ...defaultCardConfig('climate.living_room'), step: '' });
  assert.equal(effectiveStep({ attributes: { target_temp_step: 1 } }, card.config.step, card._stepOverride), 1);
  // A real number keeps overriding, so only the empty case was relaxed.
  assert.equal(configuredCard({ ...defaultCardConfig('climate.living_room'), step: '0.5' })._stepOverride, 0.5);
});

test('heat_cool model and payload use dual targets and preserve their gap', () => {
  const entity = { state: 'heat_cool', attributes: { min_temp: 5, max_temp: 35, target_temp_step: 0.5, target_temp_low: 18, target_temp_high: 22.5 } };
  assert.deepEqual(targetModel(entity), { dual: true, low: 18, high: 22.5, value: 20.25, min: 5, max: 35, available: true, controllable: true, sliderMin: 7.25, sliderMax: 32.75 });
  assert.deepEqual(temperaturePayload(entity, 20.75, 0.5), { target_temp_low: 18.5, target_temp_high: 23 });
  assert.deepEqual(temperaturePayload(entity, 34, 0.5), { target_temp_low: 30.5, target_temp_high: 35 });
  assert.equal(temperaturePayload({ ...entity, state: 'unavailable' }, 21, 0.5), null);
  assert.equal(temperaturePayload({ ...entity, attributes: { ...entity.attributes, target_temp_low: null } }, 21, 0.5), null);
  assert.equal(temperaturePayload({ ...entity, attributes: { ...entity.attributes, target_temp_high: 17 } }, 21, 0.5), null);
  const invalidBounds = { state: 'heat_cool', attributes: { min_temp: 5, max_temp: 10, target_temp_step: 0.5, target_temp_low: 4, target_temp_high: 10 } };
  assert.equal(temperaturePayload(invalidBounds, 7, 0.5), null);
});

test('single target payload uses standard temperature field', () => {
  assert.deepEqual(temperaturePayload({ state: 'heat', attributes: { min_temp: 10, max_temp: 30 } }, 21, 1), { temperature: 21 });
});

test('zero is a valid single target', () => {
  const entity = { state: 'heat', attributes: { min_temp: 0, max_temp: 10, target_temp_step: 1, temperature: 0 } };
  assert.equal(targetModel(entity).available, true);
  assert.deepEqual(temperaturePayload(entity, 0, 1), { temperature: 0 });
});

test('missing or unavailable climate state cannot produce a service payload', () => {
  const attrs = { min_temp: 5, max_temp: 30, temperature: 20 };
  assert.equal(temperaturePayload({ attributes: attrs }, 21, 0.5), null);
  assert.equal(targetModel({ state: 'unavailable', attributes: attrs }).available, false);
});

test('known target remains readable without numeric limits but is not controllable', () => {
  const model = targetModel({ state: 'heat', attributes: { temperature: 21.5, min_temp: null, max_temp: null } });
  assert.equal(model.available, true);
  assert.equal(model.value, 21.5);
  assert.equal(model.controllable, false);
  assert.equal(model.sliderMin, null);
});

test('schedule draft conversion and validation', () => {
  assert.deepEqual(scheduleDraft({ enabled: true, away_temperature: 17, hvac_mode: 'cool', slots: [{ id: 'a', days: [1, 8, 2], start: '07:30', end: '08:00', temperature: 20 }] }), {
    enabled: true, awayTemperature: 17, hvacMode: 'cool', slots: [{ id: 'a', days: [1, 2], start: '07:30', end: '08:00', temperature: 20, range: false, targetTempLow: null, targetTempHigh: null }],
  });
  const draft = scheduleDraft({ slots: [{ id: 'a', days: [1], start: '07:30', end: '08:00', temperature: 20 }] });
  assert.equal(draft.awayTemperature, null);
  assert.equal(draft.hvacMode, null);
  assert.equal(validateScheduleDraft(draft), null);
  assert.match(validateScheduleDraft({ ...draft, enabled: 'true' }), /Invalid schedule/);
  assert.match(validateScheduleDraft({ enabled: true, slots: [] }), /needs at least one slot/);
  assert.equal(validateScheduleDraft({ enabled: false, slots: [] }), null);
  assert.match(validateScheduleDraft({ enabled: false, slots: [{ ...draft.slots[0], end: '07:30' }] }), /start and end/);
  assert.ok(validateScheduleDraft({ slots: [{ ...draft.slots[0], temperature: '' }] }));
});

test('the editor refuses the overlaps, the cap and the slot ids the backend refuses', () => {
  const slot = (id, days, start, end) => ({
    id, days, start, end, temperature: 20, range: false, targetTempLow: null, targetTempHigh: null,
  });
  const draftOf = (...slots) => ({ enabled: true, awayTemperature: null, hvacMode: null, slots });

  assert.equal(MAX_PROGRAM_SLOTS, 50, 'the backend cap');
  assert.equal(SLOT_ID_PATTERN.test('weekday-comfort'), true);
  assert.equal(SLOT_ID_PATTERN.test('-leading-hyphen'), false);
  assert.equal(SLOT_ID_PATTERN.test(`x${'y'.repeat(64)}`), false, '64 characters is the limit');

  // Touching slots are adjacent, not overlapping.
  assert.equal(overlappingSlots([slot('a', [1], '08:00', '10:00'), slot('b', [1], '10:00', '12:00')]), null);
  assert.deepEqual(overlappingSlots([slot('a', [1], '06:00', '08:00'), slot('b', [1], '07:00', '09:00')]), ['a', 'b']);
  // The same hours on different days never clash.
  assert.equal(overlappingSlots([slot('a', [1], '08:00', '10:00'), slot('b', [2], '08:00', '10:00')]), null);
  // An overnight slot continues into the next day, and Sunday wraps to Monday.
  assert.deepEqual(overlappingSlots([slot('a', [1], '22:00', '03:00'), slot('b', [2], '02:00', '04:00')]), ['a', 'b']);
  assert.deepEqual(overlappingSlots([slot('a', [7], '22:00', '03:00'), slot('b', [1], '02:00', '03:00')]), ['a', 'b']);
  assert.equal(overlappingSlots([slot('a', [1], '22:00', '03:00'), slot('b', [3], '02:00', '04:00')]), null);
  // A malformed time is left to the shape validation instead of crashing.
  assert.equal(overlappingSlots([slot('a', [1], '25:00', '03:00')]), null);

  // The validator surfaces the clash with both ids, in the interface language.
  const overlap = draftOf(slot('morning', [1], '06:00', '08:00'), slot('early', [1], '07:00', '09:00'));
  assert.equal(validateScheduleDraft(overlap), 'Slots "morning" and "early" overlap.');
  assert.match(validateScheduleDraft(overlap, cardStrings('it')), /si sovrappongono/);

  // 51 slots exceed the cap; ids the backend would reject are caught here too.
  const many = Array.from({ length: 51 }, (_, index) => {
    const start = index * 20, pad = (value) => String(value).padStart(2, '0');
    return slot(`s${index}`, [1], `${pad(Math.floor(start / 60))}:${pad(start % 60)}`, `${pad(Math.floor((start + 20) / 60))}:${pad((start + 20) % 60)}`);
  });
  assert.equal(validateScheduleDraft(draftOf(...many.slice(0, 50))), null, '50 slots are allowed');
  assert.equal(validateScheduleDraft(draftOf(...many)), 'A program may contain at most 50 slots.');
  assert.match(validateScheduleDraft(draftOf({ ...slot('-bad', [1], '08:00', '09:00') })), /Each slot needs days/);
});

test('layout normalization accepts the three supported layouts and nothing else', () => {
  assert.equal(normalizeLayout(undefined), 'pill');
  assert.equal(normalizeLayout(null), 'pill');
  assert.equal(normalizeLayout(''), 'pill');
  assert.equal(normalizeLayout('pill'), 'pill');
  assert.equal(normalizeLayout('row'), null);
  assert.equal(normalizeLayout('compact'), 'compact');
  assert.equal(normalizeLayout('circular'), 'circular');
  assert.equal(normalizeLayout('tall'), null);
  assert.equal(defaultCardConfig('climate.living_room').layout, 'pill');
  assert.equal(ClimateFlowCard.getStubConfig({ states: {} }).layout, 'pill');
  assert.equal(getEntitySuggestion({}, 'climate.living_room').config.layout, 'pill');
});

test('program HVAC mode is validated and filtered to schedulable modes', () => {
  const draft = scheduleDraft({ enabled: false, slots: [] });
  for (const hvacMode of [null, '', 'off', 'heat', 'cool', 'auto', 'dry', 'fan_only', 'heat_cool']) {
    assert.equal(validateScheduleDraft({ ...draft, hvacMode }), null, `mode ${String(hvacMode)}`);
  }
  for (const hvacMode of ['banana', true]) {
    assert.match(validateScheduleDraft({ ...draft, hvacMode }), /Unsupported HVAC mode/);
  }
  assert.match(validateScheduleDraft({ ...draft, hvacMode: 'banana' }, cardStrings('it')), /non supportata/);
  // heat_cool joins the list only when the entity exposes it.
  assert.deepEqual(schedulableModes({ attributes: { hvac_modes: ['heat_cool', 'cool', 'heat', 'off'] } }), ['off', 'heat', 'cool', 'heat_cool']);
  assert.deepEqual(schedulableModes({ attributes: { hvac_modes: ['fan_only'] } }), ['fan_only']);
  assert.deepEqual(schedulableModes({ attributes: {} }), ['off', 'heat', 'cool', 'auto', 'dry', 'fan_only', 'heat_cool']);
  assert.deepEqual(schedulableModes(undefined), ['off', 'heat', 'cool', 'auto', 'dry', 'fan_only', 'heat_cool']);
});

test('dual-slot drafts carry the pair through validation and the payload', () => {
  // A heat_cool slot loads as a range and keeps no single temperature around.
  const dual = scheduleDraft({ enabled: true, hvac_mode: 'heat_cool', slots: [{ id: 'day', days: [1, 2], start: '08:00', end: '18:00', target_temp_low: 18, target_temp_high: 22.5 }] });
  assert.deepEqual(dual.slots[0], {
    id: 'day', days: [1, 2], start: '08:00', end: '18:00',
    temperature: null, range: true, targetTempLow: 18, targetTempHigh: 22.5,
  });
  // Exactly one target form goes on the wire, chosen in one place.
  assert.deepEqual(draftSlotPayload(dual.slots[0]), {
    id: 'day', days: [1, 2], start: '08:00', end: '18:00', target_temp_low: 18, target_temp_high: 22.5,
  });
  assert.equal(Object.hasOwn(draftSlotPayload(dual.slots[0]), 'temperature'), false, 'a range slot never carries temperature');
  const single = draftSlotPayload(scheduleDraft({ slots: [{ id: 'a', days: [3, 1], start: '09:00', end: '10:00', temperature: 21 }] }).slots[0]);
  assert.deepEqual(single, { id: 'a', days: [1, 3], start: '09:00', end: '10:00', temperature: 21 });
  assert.equal(Object.hasOwn(single, 'target_temp_low'), false, 'a single slot never carries a pair');
  // String inputs from the number fields are converted, like the old field.
  assert.deepEqual(draftSlotPayload({ ...dual.slots[0], targetTempLow: '18.5', targetTempHigh: '23' }).target_temp_low, 18.5);
  assert.equal(draftSlotPayload({ ...dual.slots[0], targetTempLow: '18.5', targetTempHigh: '23' }).target_temp_high, 23);
});

test('dual-slot draft validation mirrors the backend shape rules', () => {
  const base = { enabled: true, awayTemperature: null, hvacMode: null };
  const range = { id: 'range', days: [2], start: '09:00', end: '10:00', temperature: null, range: true, targetTempLow: 18, targetTempHigh: 22 };
  const single = { ...range, id: 'single', days: [1], range: false, temperature: 21, targetTempLow: null, targetTempHigh: null };
  assert.equal(validateScheduleDraft({ ...base, slots: [range] }), null, 'a dual slot is valid on its own');
  assert.equal(validateScheduleDraft({ ...base, slots: [single] }), null, 'a single slot is valid on its own');
  assert.match(validateScheduleDraft({ ...base, slots: [single, range] }), /need a program HVAC mode/i, 'mixed programs need an explicit scalar-slot mode');
  assert.equal(validateScheduleDraft({ ...base, hvacMode: 'heat', slots: [single, range] }), null, 'a mixed program uses heat for scalar slots and heat_cool for ranges');
  // Both bounds are required and the low one stays strictly below the high one.
  for (const broken of [
    { ...range, targetTempLow: 22, targetTempHigh: 22 },
    { ...range, targetTempLow: 24, targetTempHigh: 22 },
    { ...range, targetTempLow: '', targetTempHigh: 22 },
    { ...range, targetTempLow: 18, targetTempHigh: null },
    { ...range, targetTempLow: 'warm', targetTempHigh: 22 },
  ]) {
    assert.match(validateScheduleDraft({ ...base, slots: [broken] }), /low temperature must stay below/i);
  }
  // heat_cool has no single temperature: every slot must carry a pair.
  assert.match(validateScheduleDraft({ ...base, hvacMode: 'heat_cool', slots: [single] }), /needs a temperature range in every slot/);
  assert.equal(validateScheduleDraft({ ...base, hvacMode: 'heat_cool', slots: [range] }), null);
  assert.match(validateScheduleDraft({ ...base, hvacMode: 'heat_cool', slots: [single, range] }), /needs a temperature range in every slot/, 'a mixed program under heat_cool is rejected');
  // With the entity known, an enabled program must pair the mode and the shape:
  // the same condition the backend validates on save.
  const heatCoolEntity = { state: 'heat', attributes: { hvac_modes: ['off', 'heat', 'heat_cool'] } };
  assert.equal(validateScheduleDraft({ ...base, slots: [single] }, undefined, heatCoolEntity), null, 'a single slot needs nothing special in heat');
  assert.equal(validateScheduleDraft({ ...base, hvacMode: 'heat', slots: [single, range] }, undefined, heatCoolEntity), null, 'mixed slots switch to heat_cool only for their range');
  assert.match(validateScheduleDraft({ ...base, hvacMode: 'heat', slots: [single, range] }, undefined, { state: 'heat', attributes: { hvac_modes: ['off', 'heat'] } }), /must support heat_cool/i);
  assert.equal(validateScheduleDraft({ ...base, hvacMode: 'off', slots: [range] }, undefined, heatCoolEntity), null, 'off never sends a target');
  assert.match(validateScheduleDraft({ ...base, hvacMode: 'heat', slots: [range] }, undefined, heatCoolEntity), /needs heat_cool: change the program mode/);
  assert.equal(validateScheduleDraft({ ...base, hvacMode: 'heat_cool', slots: [single] }, undefined, heatCoolEntity), 'heat_cool needs a temperature range in every slot.');
  assert.equal(validateScheduleDraft({ ...base, hvacMode: 'heat_cool', slots: [range] }, undefined, heatCoolEntity), null, 'heat_cool with pairs saves');
  // An entity already in heat_cool pairs the same way through its own state.
  const liveDual = { state: 'heat_cool', attributes: { hvac_modes: ['off', 'heat_cool'] } };
  assert.match(validateScheduleDraft({ ...base, slots: [single] }, undefined, liveDual), /needs a temperature range in every slot/);
  assert.equal(validateScheduleDraft({ ...base, slots: [range] }, undefined, liveDual), null);
  // A disabled program is only checked on enable, like the backend.
  assert.equal(validateScheduleDraft({ ...base, enabled: false, hvacMode: 'heat', slots: [range] }, undefined, heatCoolEntity), null);
  assert.equal(validateScheduleDraft({ ...base, enabled: false, slots: [single, range] }), null, 'a disabled mixed program can be configured before it is enabled');
  // An unavailable entity cannot be paired against anything at save time.
  assert.equal(validateScheduleDraft({ ...base, hvacMode: 'heat', slots: [range] }, undefined, { state: 'unavailable', attributes: {} }), null);
  // The Italian strings answer the same rules.
  assert.match(validateScheduleDraft({ ...base, slots: [{ ...range, targetTempLow: 24 }] }, cardStrings('it')), /sotto quella alta/);
  assert.match(validateScheduleDraft({ ...base, hvacMode: 'heat_cool', slots: [single] }, cardStrings('it')), /intervallo di temperatura/);
});

test('seeding a range from a single value stays on the grid and inside limits', () => {
  assert.deepEqual(seedRange(21, 0.5, 5, 30), { low: 21, high: 21.5 }, 'one step above the value it came from');
  assert.deepEqual(seedRange(30, 0.5, 5, 30), { low: 29.5, high: 30 }, 'room for the high bound at the maximum');
  assert.deepEqual(seedRange(5, 0.5, 5, 30), { low: 5, high: 5.5 }, 'the minimum is a valid low bound');
  assert.deepEqual(seedRange(null, 0.5, 5, 30), { low: 5, high: 5.5 }, 'without a value start from the minimum');
  assert.deepEqual(seedRange(21, 1, 5, 30), { low: 21, high: 22 }, 'the entity step drives the gap');
  assert.deepEqual(seedRange(21, null, 5, 30), { low: 21, high: 21.5 }, 'an unusable step falls back to half a degree');
});

test('outside-schedule temperature validation and payload', () => {
  const draft = scheduleDraft({ enabled: false, slots: [] });
  for (const awayTemperature of [17, 17.5, '17.5', '', '   ', null, undefined]) {
    assert.equal(validateScheduleDraft({ ...draft, awayTemperature }), null, `away ${String(awayTemperature)}`);
  }
  for (const awayTemperature of ['warm', 'NaN', {}]) {
    assert.match(validateScheduleDraft({ ...draft, awayTemperature }), /outside-schedule temperature/i);
  }
  const heatCoolRange = { id: 'range', days: [1], start: '09:00', end: '10:00', range: true, targetTempLow: 18, targetTempHigh: 22 };
  assert.equal(
    validateScheduleDraft({ enabled: false, awayTemperature: 17, hvacMode: 'heat_cool', slots: [heatCoolRange] }),
    null,
    'a disabled program can retain a draft outside target until it is enabled',
  );
  assert.match(
    validateScheduleDraft({ enabled: true, awayTemperature: 17, hvacMode: 'heat_cool', slots: [heatCoolRange] }),
    /outside-schedule temperature is a single target/i,
  );
  assert.match(
    validateScheduleDraft({ enabled: true, awayTemperature: 17, hvacMode: null, slots: [heatCoolRange] }, undefined, { state: 'heat_cool', attributes: { hvac_modes: ['off', 'heat_cool'] } }),
    /outside-schedule temperature is a single target/i,
  );
  assert.equal(awayTemperaturePayload(17), 17);
  assert.equal(awayTemperaturePayload('17.5'), 17.5);
  for (const empty of ['', '   ', null, undefined, 'unknown']) assert.equal(awayTemperaturePayload(empty), null);
});

test('auxiliary entities are optional and restricted to their Home Assistant domains', () => {
  const card = new ClimateFlowCard();
  card.attachShadow = () => { card.shadowRoot = {}; };
  card._renderPreservingDeltaFocus = () => {};
  card._renderSignature = () => null;
  card._scheduleRelativeRefresh = () => {};
  assert.doesNotThrow(() => card.setConfig({ entity: 'climate.room', calibration_entity: 'number.room_calibration', sensor_source_entity: 'select.room_sensor', child_lock_entity: 'switch.room_lock' }));
  assert.equal(card.config.calibration_entity, 'number.room_calibration');
  assert.doesNotThrow(() => card.setConfig({ entity: 'climate.room' }));
  assert.equal(card.config.calibration_entity, undefined);
  assert.throws(() => card.setConfig({ entity: 'climate.room', deadzone_entity: 'sensor.room_deadzone' }), /deadzone_entity must refer to a number entity/);
  assert.throws(() => card.setConfig({ entity: 'climate.room', sensor_source_entity: 'number.room_sensor' }), /sensor_source_entity must refer to a select entity/);
});

test('climate active state distinguishes running modes from off and unavailable', () => {
  assert.equal(isClimateActive({ state: 'heat' }), true);
  assert.equal(isClimateActive({ state: 'cool' }), true);
  assert.equal(isClimateActive('heat'), true);
  assert.equal(isClimateActive({ state: 'off' }), false);
  assert.equal(isClimateActive({ state: 'unavailable' }), false);
  assert.equal(isClimateActive({ state: 'unknown' }), false);
  assert.equal(isClimateActive({}), false);
  assert.equal(isClimateActive(null), false);
});

test('heating activity uses hvac_action and never treats an off climate as heating', () => {
  assert.equal(isClimateHeating({ state: 'heat', attributes: { hvac_action: 'heating' } }), true);
  assert.equal(isClimateHeating({ state: 'heat', attributes: { hvac_action: 'preheating' } }), true);
  assert.equal(isClimateHeating({ state: 'heat', attributes: { hvac_action: 'idle' } }), false);
  assert.equal(isClimateHeating({ state: 'off', attributes: { hvac_action: 'heating' } }), false);
  assert.equal(isClimateHeating({ state: 'unavailable', attributes: { hvac_action: 'heating' } }), false);
});

test('schedule enabled helper tracks the program enabled flag only', () => {
  assert.equal(isScheduleEnabled({ enabled: true }), true);
  assert.equal(isScheduleEnabled({ enabled: false }), false);
  assert.equal(isScheduleEnabled({ enabled: true, slots: [{ id: 'a' }], active_slot_id: null }), true);
  assert.equal(isScheduleEnabled({ enabled: false, active_slot_id: 'a' }), false);
  assert.equal(isScheduleEnabled({}), false);
  assert.equal(isScheduleEnabled(undefined), false);
  assert.equal(isScheduleEnabled(null), false);
});

test('status key prefers hvac_action and labels stay readable', () => {
  assert.equal(climateStatusKey({ state: 'heat', attributes: { hvac_action: 'heating' } }), 'heating');
  assert.equal(climateStatusKey({ state: 'heat', attributes: {} }), 'heat');
  assert.equal(climateStatusKey({ state: 'off', attributes: { hvac_action: 'off' } }), 'off');
  assert.equal(statusLabel('heating'), 'Heating');
  assert.equal(statusLabel('cooling'), 'Cooling');
  assert.equal(statusLabel('off'), 'Off');
  assert.equal(statusLabel('heat_cool'), 'Heat / cool');
  assert.equal(statusLabel('custom_mode'), 'Custom mode');
  assert.equal(statusLabel(''), '');
  assert.equal(statusLabel(null), '');
});

test('every translated language covers the surface and never invents keys', () => {
  const languages = Object.keys(STRINGS);
  assert.deepEqual(languages, ['en', 'it', 'de', 'fr', 'es']);
  const english = STRINGS.en;
  // A language table may skip the long help texts and the backend error codes
  // (cardStrings fills them in from English), but a key it does carry has to be
  // a key English knows about: a typo would otherwise be invisible.
  const untranslated = new Set(['errors', 'help']);
  const visible = Object.keys(english).filter((key) => !untranslated.has(key));
  for (const code of languages.slice(1)) {
    const table = STRINGS[code];
    for (const key of Object.keys(table)) assert.ok(Object.hasOwn(english, key), `${code} adds an unknown key: ${key}`);
    for (const key of visible) assert.ok(Object.hasOwn(table, key), `${code} misses ${key}`);
    for (const section of ['fields', 'modes', 'statuses', 'sections']) {
      for (const key of Object.keys(table[section])) {
        assert.ok(Object.hasOwn(english[section], key), `${code} adds an unknown ${section}.${key}`);
      }
      for (const key of Object.keys(english[section])) {
        assert.ok(Object.hasOwn(table[section], key), `${code} misses ${section}.${key}`);
      }
    }
    assert.equal(table.dayNames.length, 7, `${code} needs seven day names`);
    assert.equal(new Set(table.dayPills).size, 7, `${code} needs seven distinct day labels`);
    assert.deepEqual(table.dayPills.map((pill) => pill.length), [2, 2, 2, 2, 2, 2, 2], `${code} keeps the pills two letters wide`);
    // Every value is a string or a function that returns one; a missing
    // translation would render "undefined" in the card.
    for (const [key, value] of Object.entries(table)) {
      if (typeof value === 'function' || Array.isArray(value) || (value && typeof value === 'object')) continue;
      assert.equal(typeof value, 'string', `${code}.${key} is a string`);
      assert.ok(value.trim(), `${code}.${key} is not empty`);
    }
  }
  // The parts a language may skip come from English, and the merge is cached.
  assert.equal(cardStrings('de').errors.no_program, english.errors.no_program);
  assert.equal(cardStrings('de').help.entity, english.help.entity);
  assert.equal(cardStrings('de').fields.show_next_change, 'Nächste geplante Änderung anzeigen');
  assert.equal(cardStrings('fr').nextChangeAt('18:00', '20,5 °C'), 'Prochain 18:00 · 20,5 °C');
  assert.equal(cardStrings('es').statuses.heating, 'Calentando');
  assert.equal(cardStrings('es-ES').statuses.heating, 'Calentando');
  assert.equal(cardStrings('nl').statuses.heating, 'Heating');
});

test('UI strings follow the Home Assistant locale with an English fallback', () => {
  assert.equal(resolveLanguage('it'), 'it');
  assert.equal(resolveLanguage('it-IT'), 'it');
  assert.equal(resolveLanguage('IT-it'), 'it');
  assert.equal(resolveLanguage('en-US'), 'en');
  assert.equal(resolveLanguage('de'), 'de');
  assert.equal(resolveLanguage('nl'), 'en');
  assert.equal(resolveLanguage(undefined), 'en');
  assert.equal(resolveLanguage(null), 'en');
  assert.equal(cardStrings('it').saveProgram, 'Salva programma');
  assert.equal(cardStrings('it').toggleHeating, 'Tocca lo sfondo della scheda per alternare riscaldamento e spento');
  assert.equal(cardStrings('it').temperatureControls, 'Controlli temperatura');
  assert.equal(cardStrings('it').dontChange, 'Non cambiare');
  assert.equal(cardStrings('en').badMode, 'Unsupported HVAC mode.');
  assert.equal(cardStrings('it-IT').outsideSchedule, 'Fuori orario');
  assert.equal(cardStrings('de').saveProgram, 'Plan speichern');
  assert.deepEqual(cardStrings('it').dayPills, ['Lu', 'Ma', 'Me', 'Gi', 'Ve', 'Sa', 'Do']);
  assert.deepEqual(cardStrings('en').dayPills, ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']);
  assert.equal(modeLabel('heat', cardStrings('it')), 'Caldo');
  assert.equal(modeLabel('heat'), 'Heat');
  assert.equal(modeLabel('fan_only', cardStrings('it')), 'Solo ventilazione');
  assert.equal(statusLabel('heating', cardStrings('it')), 'Riscaldamento');
  assert.equal(statusLabel('heating'), 'Heating');
  assert.equal(cardStrings('it').statuses.standby, 'In attesa');
  assert.equal(cardStrings('en').statuses.standby, 'Standby');
  assert.equal(fieldLabel(cardStrings('it'), 'entity'), 'Entità climate');
  assert.equal(fieldLabel(cardStrings('it'), 'unknown_field'), 'unknown field');
  assert.match(validateScheduleDraft(scheduleDraft({ enabled: true, slots: [] }), cardStrings('it')), /almeno una fascia/);
  assert.match(validateScheduleDraft(scheduleDraft({ enabled: true, slots: [] })), /needs at least one slot/);
});

test('schedule day pills use unique short labels while aria-labels stay complete', () => {
  const source = readCardSource();
  for (const language of ['en', 'it']) {
    const strings = cardStrings(language);
    assert.equal(strings.dayPills.length, 7, `${language} pill labels`);
    assert.equal(strings.dayNames.length, 7, `${language} day names`);
    assert.equal(new Set(strings.dayPills).size, 7, `${language} pill labels must be unique`);
    assert.equal(new Set(strings.dayNames).size, 7, `${language} day names must be unique`);
    for (const pill of strings.dayPills) assert.equal(pill.length, 2, `${language} pill "${pill}" stays two letters`);
    for (const name of strings.dayNames) assert.ok(name.length > 2, `${language} name "${name}" stays a full day name`);
    for (const pill of strings.dayPills) assert.equal(strings.dayNames.includes(pill), false, `${language} pill "${pill}" is not an accessible name`);
    // First letters alone collide (Mar/Mer, Tue/Thu, Sat/Sun), which is why
    // the pill text no longer derives from them.
    assert.ok(new Set(strings.dayNames.map((name) => name[0])).size < 7, `${language} full names collide on their first letter`);
  }
  assert.doesNotMatch(source, /pill\.textContent = day\[0\]/);
  assert.doesNotMatch(source, /t\.days\.forEach/);
  assert.match(source, /t\.dayNames\.forEach\(\(name, i\) =>/);
  assert.match(source, /pill\.textContent = t\.dayPills\[i\]/);
  // The checkbox keeps the complete accessible name and its ISO weekday.
  assert.match(source, /cb\.setAttribute\('aria-label', name\)/);
  assert.match(source, /cb\.checked = slot\.days\.includes\(i \+ 1\)/);
  assert.match(source, /\[\.\.\.slot\.days, i \+ 1\]/);
  assert.match(source, /slot\.days\.filter\(\(x\) => x !== i \+ 1\)/);
});

test('relative time uses last change before last update and stays short', () => {
  const now = Date.parse('2026-10-12T12:00:00Z');
  assert.equal(formatRelativeTime('2026-10-12T11:59:40Z', now), 'just now');
  assert.equal(formatRelativeTime('2026-10-12T11:55:00Z', now), '5 min ago');
  assert.equal(formatRelativeTime('2026-10-12T10:00:00Z', now), '2 h ago');
  assert.equal(formatRelativeTime('2026-10-09T12:00:00Z', now), '3 d ago');
  assert.equal(formatRelativeTime('not-a-date', now), '');
  assert.equal(formatRelativeTime(null, now), '');
  assert.equal(pickEntityTimestamp({ last_changed: '2026-10-12T11:00:00Z', last_updated: '2026-10-12T11:59:00Z' }), '2026-10-12T11:00:00Z');
  assert.equal(pickEntityTimestamp({ last_updated: '2026-10-12T11:59:00Z' }), '2026-10-12T11:59:00Z');
  assert.equal(pickEntityTimestamp({ last_changed: 'bad', last_updated: 'also-bad' }), null);
  assert.equal(pickEntityTimestamp({}), null);
});

test('relative refresh is scheduled at the next visible time boundary', () => {
  const now = Date.parse('2026-10-12T12:00:00Z');
  assert.equal(relativeRefreshDelay('2026-10-12T11:59:30Z', now, 'en'), 500, 'localized seconds update at the next rounded second');
  assert.equal(relativeRefreshDelay('2026-10-12T11:58:30Z', now, 'en'), 29_500, 'localized minutes update at the next minute');
  assert.equal(relativeRefreshDelay('2026-10-12T11:59:20Z', now, ''), 4_500, 'the English fallback refreshes when just now changes');
  assert.equal(relativeRefreshDelay('2026-10-12T12:00:01Z', now, 'en'), 5_500, 'future timestamps refresh after the now label changes');
  assert.equal(relativeRefreshDelay('not-a-date', now, 'en'), null);
});

test('relative time localizes with hass locale through Intl', (t) => {
  const now = Date.parse('2026-10-12T12:00:00Z');
  const RealRtf = globalThis.Intl.RelativeTimeFormat;
  const seen = [];
  class FakeRtf {
    constructor(locale, options) { seen.push([locale, options]); }
    format(value, unit) {
      const abs = Math.abs(value);
      if (value === 0 && unit === 'second') return 'ora';
      if (unit === 'second') return `${abs} secondi fa`;
      if (unit === 'minute') return abs === 1 ? '1 minuto fa' : `${abs} minuti fa`;
      if (unit === 'hour') return abs === 1 ? '1 ora fa' : `${abs} ore fa`;
      return abs === 1 ? '1 giorno fa' : `${abs} giorni fa`;
    }
  }
  globalThis.Intl.RelativeTimeFormat = FakeRtf;
  t.after(() => { globalThis.Intl.RelativeTimeFormat = RealRtf; });
  assert.equal(formatRelativeTime('2026-10-12T11:59:17Z', now, 'it-IT'), '43 secondi fa');
  assert.equal(formatRelativeTime('2026-10-12T11:59:00Z', now, 'it-IT'), '1 minuto fa');
  assert.equal(formatRelativeTime('2026-10-12T10:00:00Z', now, 'it-IT'), '2 ore fa');
  assert.equal(formatRelativeTime('2026-10-09T12:00:00Z', now, 'it-IT'), '3 giorni fa');
  assert.equal(formatRelativeTime('2026-10-12T11:59:58Z', now, 'it-IT'), 'ora');
  assert.equal(formatRelativeTime('not-a-date', now, 'it-IT'), '');
  assert.equal(formatRelativeTime(null, now, 'it-IT'), '');
  assert.ok(seen.length >= 5);
  for (const [locale, options] of seen) {
    assert.equal(locale, 'it-IT');
    assert.deepEqual(options, { numeric: 'auto' });
  }
});

test('relative time falls back to short English without locale or Intl', (t) => {
  const now = Date.parse('2026-10-12T12:00:00Z');
  assert.equal(formatRelativeTime('2026-10-12T11:59:17Z', now, ''), 'just now');
  assert.equal(formatRelativeTime('2026-10-12T11:59:17Z', now), 'just now');
  const RealIntl = globalThis.Intl;
  globalThis.Intl = undefined;
  t.after(() => { globalThis.Intl = RealIntl; });
  assert.equal(formatRelativeTime('2026-10-12T11:59:17Z', now, 'it-IT'), 'just now');
  assert.equal(formatRelativeTime('2026-10-12T11:55:00Z', now, 'it-IT'), '5 min ago');
  assert.equal(formatRelativeTime('2026-10-12T10:00:00Z', now, 'it-IT'), '2 h ago');
  assert.equal(formatRelativeTime('2026-10-09T12:00:00Z', now, 'it-IT'), '3 d ago');
});

test('pill numbers localize with hass locale while compact keeps raw output', (t) => {
  // Without a locale the helper follows the system default locale, so the
  // expectation must be derived rather than hardcoded as '20.5' (a machine
  // with an Italian default would render '20,5').
  assert.equal(formatNumber(20.5), new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(20.5));
  assert.equal(formatNumber(20), new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(20));
  assert.equal(formatNumber('20.5'), new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(20.5));
  assert.equal(formatNumber(null), '');
  assert.equal(formatNumber('unknown'), '');
  const RealNf = globalThis.Intl.NumberFormat;
  const seen = [];
  class FakeNf {
    constructor(locale, options) { seen.push([locale, options]); this.locale = locale; }
    format(n) {
      if (this.locale === 'it-IT') return String(n).replace('.', ',');
      return String(n);
    }
  }
  globalThis.Intl.NumberFormat = FakeNf;
  t.after(() => { globalThis.Intl.NumberFormat = RealNf; });
  assert.equal(formatNumber(20.5, 'it-IT'), '20,5');
  assert.equal(formatNumber(20.25, 'it-IT'), '20,25');
  assert.equal(formatNumber(20.5, 'en'), '20.5');
  assert.ok(seen.some(([locale, options]) => locale === 'it-IT' && options?.maximumFractionDigits === 2));
});

test('pill status parts keep humidity independent of the state chip', (t) => {
  assert.deepEqual(
    pillStatusParts({ statusText: 'Heating', humidityValue: 55, relativeText: '2 h ago', showStateChip: true, showHumidityChip: true }),
    ['Heating', '55%', '2 h ago'],
  );
  assert.deepEqual(
    pillStatusParts({ statusText: 'Heating', humidityValue: 55, relativeText: '2 h ago', showStateChip: false, showHumidityChip: true }),
    ['55%'],
  );
  assert.deepEqual(
    pillStatusParts({ statusText: 'Heating', humidityValue: 55, relativeText: '2 h ago', showStateChip: false, showHumidityChip: false }),
    [],
  );
  assert.deepEqual(
    pillStatusParts({ statusText: '', humidityValue: null, relativeText: '', showStateChip: true, showHumidityChip: true }),
    [],
  );
  assert.deepEqual(
    pillStatusParts({ statusText: 'Heating', humidityValue: null, relativeText: '2 h ago', showStateChip: true, showHumidityChip: true }),
    ['Heating', '2 h ago'],
  );
  const RealNf = globalThis.Intl.NumberFormat;
  class FakeNf {
    constructor(locale) { this.locale = locale; }
    format(n) {
      if (this.locale === 'it-IT') return String(n).replace('.', ',');
      return String(n);
    }
  }
  globalThis.Intl.NumberFormat = FakeNf;
  t.after(() => { globalThis.Intl.NumberFormat = RealNf; });
  assert.deepEqual(
    pillStatusParts({ statusText: 'Heating', humidityValue: 20.5, relativeText: '', showStateChip: false, showHumidityChip: true, locale: 'it-IT' }),
    ['20,5%'],
  );
});

test('HVAC card toggle only requests supported heat/off modes', () => {
 assert.equal(hvacToggleMode({state:'off',attributes:{hvac_modes:['off','heat']}}),'heat');
 assert.equal(hvacToggleMode({state:'heat',attributes:{hvac_modes:['off','heat']}}),'off');
 assert.equal(hvacToggleMode({state:'off',attributes:{hvac_modes:['off']}}),null);
 assert.equal(hvacToggleMode({state:'heat',attributes:{hvac_modes:['heat']}}),null);
 assert.equal(hvacToggleMode({state:'unavailable',attributes:{hvac_modes:['heat','off']}}),null);
 assert.equal(hvacToggleMode({state:'unknown',attributes:{hvac_modes:['heat','off']}}),null);
});

test('the heat_cool_unsupported text describes the single-target case it reports', () => {
  // Regression: the wording dates from when the scheduler rejected the mode
  // outright; it now fires only when ONE target meets heat_cool, so the old
  // "schedules do not support heat_cool" phrasing contradicted the docs.
  const cardSource = readCardSource();
  const backendSource = readRepoFile('custom_components/climate_flow_scheduler/schedule.py');
  assert.doesNotMatch(backendSource, /do not support the heat_cool/);
  assert.match(backendSource, /A single target cannot be applied while heat_cool is active; both target temperatures are required/);
  assert.match(cardSource, /heat_cool_unsupported: 'A single target cannot be applied while the climate runs heat_cool/);
  assert.doesNotMatch(cardSource, /do not support the heat_cool/);
  for (const file of ['en', 'it']) {
    const { exceptions } = JSON.parse(readRepoFile(`custom_components/climate_flow_scheduler/translations/${file}.json`));
    assert.doesNotMatch(exceptions.heat_cool_unsupported.message, /do not support the heat_cool|non supportano la modalità heat_cool/);
    assert.match(exceptions.heat_cool_unsupported.message, /single target|singolo target/i);
  }
});

test('errorLabel translates backend error codes with context placeholders', () => {
  const t = {
    errors: {
      entity_unavailable: 'The climate entity is unavailable; the target stays pending.',
      slots_overlap: 'Slots {a} and {b} overlap.',
      service_call_failed: 'The climate service call failed: {message}',
      target_outside_limits: 'Target {value} is outside the climate limits.',
    },
  };
  assert.equal(
    errorLabel(t, { code: 'slots_overlap', context: { a: 'morning', b: 'night' }, message: 'raw' }),
    'Slots morning and night overlap.',
  );
  assert.equal(
    errorLabel(t, { code: 'entity_unavailable', context: {}, message: 'Climate entity is unavailable; target is pending' }),
    'The climate entity is unavailable; the target stays pending.',
  );
  assert.equal(
    errorLabel(t, { code: 'service_call_failed', context: {}, message: 'boom' }),
    'The climate service call failed: boom',
  );
  assert.equal(
    errorLabel(t, { code: 'target_outside_limits', context: { value: null }, message: 'raw' }),
    'Target {value} is outside the climate limits.',
  );
  // Unknown code, plain legacy strings, and empty inputs fall back safely.
  assert.equal(errorLabel(t, { code: 'future_code', message: 'kept raw' }), 'kept raw');
  assert.equal(errorLabel(t, 'Legacy English text'), 'Legacy English text');
  assert.equal(errorLabel(t, ''), '');
  assert.equal(errorLabel(t, null), '');
  assert.equal(errorLabel({}, { code: 'slots_overlap', message: 'raw' }), 'raw');
});

test('card surfaces route backend errors through errorLabel for translation', () => {
  const source = readCardSource();
  assert.ok(source.includes("p.textContent = errorLabel(t, program.last_error)"), 'schedule dialog must translate last_error');
  const routed = source.match(/errorLabel\(t, err\?\.message \|\| err\)/g);
  assert.ok(routed && routed.length >= 2, 'delete and save failures must be routed through errorLabel');
  // English and Italian both enumerate every known backend code.
  const maps = String(source).match(/errors: \{/g);
  assert.equal(maps.length, 2, 'both language blocks must carry an errors map');
  for (const code of ['entity_unavailable', 'service_call_failed', 'slots_overlap', 'target_outside_limits', 'no_program', 'unsupported_hvac_mode']) {
    const occurrences = source.split(` ${code}: `).length - 1;
    assert.ok(occurrences >= 2, `code ${code} must be localized in both languages`);
  }
});

test('vacation pause payloads, durations, and active state', () => {
  assert.deepEqual(PAUSE_DURATIONS, ['1d', '3d', '7d', '14d', '30d']);
  assert.deepEqual(pauseServicePayload('climate.room', 16, '7d'), { climate_entity: 'climate.room', temperature: 16, duration: '7d' });
  assert.deepEqual(pauseServicePayload('climate.room', '16.5', '1d'), { climate_entity: 'climate.room', temperature: 16.5, duration: '1d' });
  assert.equal(pauseServicePayload('climate.room', '', '1d'), null);
  assert.equal(pauseServicePayload('climate.room', 'warm', '1d'), null);
  assert.equal(pauseServicePayload('climate.room', 16, '2d'), null);
  assert.equal(pauseServicePayload('climate.room', 16, '1h'), null);
  for (const language of ['en', 'it']) {
    const strings = cardStrings(language);
    assert.ok(strings.pause && strings.pauseStart && strings.pauseInvalid && strings.pauseActive('18:00'));
    assert.deepEqual(pauseDurationChoices(strings).map(([value]) => value), PAUSE_DURATIONS);
    assert.ok(pauseDurationChoices(strings).every(([, label]) => typeof label === 'string' && label.length > 0));
  }
  assert.equal(pauseDurationChoices({}).length, PAUSE_DURATIONS.length);
  const now = Date.parse('2026-01-05T12:00:00Z');
  assert.equal(activePause({ target: 16, until: '2026-01-06T12:00:00Z' }, now).target, 16);
  assert.equal(activePause({ target: 16, until: '2026-01-05T11:59:00Z' }, now), null);
  assert.equal(activePause({ target: 16, until: 'not a date' }, now), null);
  assert.equal(activePause({ target: 16 }, now), null);
  assert.equal(activePause(null, now), null);
  const source = readCardSource();
  assert.match(source, /set_pause/);
  assert.match(source, /pauseServicePayload\(this\.config\.entity, pauseInput\.value, pauseDuration\.value\)/);
  // The pause must be visible in both layouts, like the manual override.
  assert.equal((source.match(/pauseActive\(formatOverrideExpiry\(/g) || []).length, 4, 'pause badge in every layout plus the schedule dialog');
  for (const code of ['invalid_pause_duration', 'pause_hvac_off']) {
    assert.equal(source.split(` ${code}: `).length - 1, 2, `code ${code} must be localized in both languages`);
  }
});
