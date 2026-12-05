// Pure model, geometry and payload helpers shared by the card and the editor.
//
// Nothing here touches the DOM or the element classes: every helper maps its
// inputs to a plain value, so the render, the service calls and the tests read
// one set of rules.

import { STRINGS } from './strings.js';

export const numeric = (v) => {
  if (v === null || v === undefined || (typeof v === 'string' && (!v.trim() || ['unknown', 'unavailable'].includes(v.trim().toLowerCase())))) return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

// Modes a program may set; heat_cool is included now that a slot can carry
// both target temperatures (the backend requires dual slots in that case).
const SCHEDULABLE_MODES = ['off', 'heat', 'cool', 'auto', 'dry', 'fan_only', 'heat_cool'];

// Both limits mirror schedule.py: a program holds at most 50 slots, and a slot
// id starts alphanumeric and uses letters, digits, dots, underscores or
// hyphens. They are duplicated rather than fetched because the editor must
// refuse what the backend would refuse, without a round trip.
export const MAX_PROGRAM_SLOTS = 50;
export const SLOT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

const slotMinutes = (value) => {
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return null;
  const [hour, minute] = value.split(':').map(Number);
  return hour * 60 + minute;
};

/** The first overlapping pair of slots as `[first, second]`, or null.

 * The same intervals the backend validates: an end earlier than its start
 * continues into the next day, and touching slots (08:00-10:00, 10:00-12:00)
 * do not overlap.
 */
export const overlappingSlots = (slots) => {
  const occupied = new Map();
  for (const slot of Array.isArray(slots) ? slots : []) {
    const start = slotMinutes(slot.start), end = slotMinutes(slot.end);
    if (start === null || end === null || start === end) continue;
    const days = Array.isArray(slot.days) ? slot.days : [];
    for (const day of days) {
      const intervals = end > start ? [[day, start, end]] : [[day, start, 1440], [day % 7 + 1, 0, end]];
      for (const [targetDay, low, high] of intervals) {
        if (low === high) continue;
        const entries = occupied.get(targetDay) || [];
        const clash = entries.find((entry) => low < entry.end && entry.start < high);
        if (clash) return [clash.id, slot.id];
        entries.push({ start: low, end: high, id: slot.id });
        occupied.set(targetDay, entries);
      }
    }
  }
  return null;
};

export const effectiveStep = (entity, fallback = 0.5, override = null) => {
  // An explicitly configured step wins over the entity's declared step, so a
  // card can offer 0.5 increments on an entity that declares 1.
  const overrideValue = numeric(override);
  if (overrideValue !== null) return overrideValue > 0 ? overrideValue : null;
  const attributes = entity?.attributes || {};
  const raw = attributes.target_temp_step;
  if (raw !== undefined && raw !== null && !(typeof raw === 'string' && ['unknown', 'unavailable'].includes(raw.trim().toLowerCase()))) {
    const declared = numeric(raw);
    return declared !== null && declared > 0 ? declared : null;
  }
  return numeric(fallback);
};

export const scheduleDraft = (program) => ({ enabled: Boolean(program?.enabled), awayTemperature: program?.away_temperature ?? null, hvacMode: program?.hvac_mode ?? null, slots: (Array.isArray(program?.slots) ? program.slots : []).map((slot) => ({
  id: String(slot.id ?? ''), days: Array.isArray(slot.days) ? slot.days.filter((day) => Number.isInteger(day) && day >= 1 && day <= 7) : [],
  start: String(slot.start ?? '08:00'), end: String(slot.end ?? '09:00'), temperature: slot.temperature ?? null,
  // `range` is the editor's switch between the two slot shapes the backend
  // accepts: exactly one target form per slot, never both.
  range: slot.target_temp_low !== undefined && slot.target_temp_high !== undefined,
  targetTempLow: slot.target_temp_low ?? null, targetTempHigh: slot.target_temp_high ?? null,
})) });
// Seed a heat_cool pair from the single value a slot already has: on the
// entity grid, inside its limits, low strictly below high.
export const seedRange = (base, step, min, max) => {
  const increment = numeric(step) !== null && numeric(step) > 0 ? numeric(step) : 0.5;
  const floor = numeric(min), ceiling = numeric(max);
  let low = numeric(base);
  if (low === null) low = floor !== null ? floor : 0;
  if (floor !== null) low = Math.max(low, floor);
  if (ceiling !== null) low = Math.min(low, Math.max(floor ?? ceiling, ceiling - increment));
  const high = ceiling !== null ? Math.min(low + increment, ceiling) : low + increment;
  return { low, high };
};
// The one place that picks which target form goes on the wire for a slot.
export const draftSlotPayload = (slot) => {
  const base = { id: slot.id, days: [...(slot.days || [])].sort((a, b) => a - b), start: slot.start, end: slot.end };
  return slot.range
    ? { ...base, target_temp_low: Number(slot.targetTempLow), target_temp_high: Number(slot.targetTempHigh) }
    : { ...base, temperature: Number(slot.temperature) };
};
export const validateScheduleDraft = (draft, strings = STRINGS.en, entity = undefined) => {
  if (!draft || typeof draft.enabled !== 'boolean' || !Array.isArray(draft.slots)) return strings.invalidSchedule;
  if (draft.enabled && draft.slots.length === 0) return strings.needSlot;
  if (draft.slots.length > MAX_PROGRAM_SLOTS) return strings.tooManySlots;
  const away = draft.awayTemperature;
  if (away !== null && away !== undefined && String(away).trim() !== '' && numeric(away) === null) return strings.awayNumber;
  const hasAwayTarget = away !== null && away !== undefined && String(away).trim() !== '';
  const mode = draft.hvacMode;
  if (mode !== null && mode !== undefined && mode !== '' && !SCHEDULABLE_MODES.includes(mode)) return strings.badMode;
  for (const slot of draft.slots) {
    if (typeof slot.id !== 'string' || !SLOT_ID_PATTERN.test(slot.id) || !Array.isArray(slot.days) || !slot.days.length || !/^([01]\d|2[0-3]):[0-5]\d$/.test(slot.start) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(slot.end) || slot.start === slot.end) return strings.slotInvalid;
    if (slot.range) {
      const low = numeric(slot.targetTempLow), high = numeric(slot.targetTempHigh);
      if (slot.targetTempLow === '' || slot.targetTempHigh === '' || low === null || high === null || low >= high) return strings.rangeInvalid;
    } else if (slot.temperature === '' || numeric(slot.temperature) === null) {
      return strings.slotInvalid;
    }
  }
  // Shape rules mirroring the backend: heat_cool has no single temperature to
  // send. Mixed schedules use hvac_mode for scalar slots and temporarily
  // switch range slots to heat_cool.
  // The backend rejects an overlap with slots_overlap: the editor catches it
  // before the service call, so the user sees which two slots clash.
  const overlap = overlappingSlots(draft.slots);
  if (overlap) return strings.slotsOverlap(overlap[0], overlap[1]);
  const hasRange = draft.slots.some((slot) => slot.range);
  const hasSingle = draft.slots.some((slot) => !slot.range);
  const mixedTargets = hasRange && hasSingle;
  if (mode === 'heat_cool' && hasSingle) return strings.heat_coolNeedsRange;
  if (draft.enabled && mode === 'heat_cool' && hasAwayTarget) return strings.awayHeatCool;
  if (draft.enabled && mixedTargets && !mode) return strings.mixedModeRequired;
  if (entity && draft.enabled && validState(entity.state)) {
    const effectiveMode = mode || entity.state;
    if (effectiveMode === 'heat_cool') {
      if (hasSingle) return strings.heat_coolNeedsRange;
      if (hasAwayTarget) return strings.awayHeatCool;
    } else if (effectiveMode !== 'off') {
      if (mixedTargets) {
        const supportedModes = modes(entity);
        if (supportedModes.length && !supportedModes.includes('heat_cool')) return strings.mixedHeatCoolRequired;
      } else if (hasRange) return strings.dualSlotUnsupported;
    }
  }
  return null;
};

export const targetModel = (entity) => {
  const a = entity?.attributes || {}, min = numeric(a.min_temp), max = numeric(a.max_temp);
  const low = numeric(a.target_temp_low), high = numeric(a.target_temp_high);
  const dual = entity?.state === 'heat_cool' && low !== null && high !== null && low <= high;
  const single = entity?.state === 'heat_cool' ? null : numeric(a.temperature);
  const value = dual ? (low + high) / 2 : single;
  const stateAvailable = typeof entity?.state === 'string' && validState(entity.state);
  const limitsValid = min !== null && max !== null && min <= max;
  const gap = dual ? high - low : 0;
  const controllable = stateAvailable && value !== null && limitsValid && (!dual || (gap <= max - min && low >= min && high <= max));
  return { dual, low, high, value, min, max, available: stateAvailable && value !== null, controllable,
    sliderMin: controllable ? (dual ? min + gap / 2 : min) : null,
    sliderMax: controllable ? (dual ? max - gap / 2 : max) : null };
};
export const validState = (state) => Boolean(state && !['unknown', 'unavailable'].includes(state));

export const clampTarget = (value, entity, fallbackStep, overrideStep = null) => {
  const n = numeric(value), a = entity?.attributes || {}, min = numeric(a.min_temp), max = numeric(a.max_temp);
  const increment = effectiveStep(entity, fallbackStep, overrideStep);
  if (n === null || min === null || max === null || min > max || increment === null || increment <= 0) return null;
  const scale = Math.max(1, Math.abs(min), Math.abs(max), Math.abs(increment));
  const tolerance = Number.EPSILON * scale * 8;
  const ratio = (max - min) / increment;
  const ratioTolerance = tolerance / increment;
  const adjustedRatio = ratio + ratioTolerance;
  if (!Number.isFinite(ratio) || !Number.isFinite(ratioTolerance) || !Number.isFinite(adjustedRatio) || adjustedRatio > Number.MAX_SAFE_INTEGER) return null;
  let maxIndex = Math.floor(adjustedRatio);
  const gridValue = (i) => Number((min + i * increment).toPrecision(15));
  let corrections = 0;
  while (maxIndex >= 0 && gridValue(maxIndex) > max) {
    if (++corrections > 2) return null;
    maxIndex -= 1;
  }
  if (maxIndex < 0) return null;
  const index = Math.max(0, Math.min(maxIndex, Math.round((n - min) / increment)));
  const snapped = gridValue(index);
  return snapped >= min && snapped <= max ? snapped : null;
};

export const temperaturePayload = (entity, value, step, overrideStep = null) => {
  const requested = numeric(value);
  if (requested === null || !entity || !validState(entity.state)) return null;
  const attrs = entity?.attributes || {};
  if (entity.state === 'heat_cool') {
    if (numeric(attrs.target_temp_low) === null || numeric(attrs.target_temp_high) === null || numeric(attrs.target_temp_low) > numeric(attrs.target_temp_high)) return null;
    const low = numeric(attrs.target_temp_low), high = numeric(attrs.target_temp_high);
    const min = numeric(attrs.min_temp), max = numeric(attrs.max_temp);
    if (min === null || max === null || min > max || high - low > max - min) return null;
    const increment = effectiveStep(entity, step, overrideStep);
    if (increment === null || increment <= 0) return null;
    const delta = requested - (low + high) / 2;
    const minShiftIndex = Math.ceil((min - low) / increment - 1e-10);
    const maxShiftIndex = Math.floor((max - high) / increment + 1e-10);
    if (minShiftIndex > maxShiftIndex) return null;
    const shiftIndex = Math.max(minShiftIndex, Math.min(maxShiftIndex, Math.round(delta / increment)));
    const shift = Number((shiftIndex * increment).toFixed(8));
    return { target_temp_low: Number((low + shift).toFixed(8)), target_temp_high: Number((high + shift).toFixed(8)) };
  }
  const target = clampTarget(requested, entity, step, overrideStep);
  return target === null ? null : { temperature: target };
};

export const hvacToggleMode = (entity) => { if (!entity || !validState(entity.state)) return null; const mode = entity.state === 'off' ? 'heat' : 'off'; return modes(entity).includes(mode) ? mode : null; };

export const valid = (v) => v !== undefined && v !== null && v !== '' && v !== 'unknown' && v !== 'unavailable';
export const normalizeLayout = (value) => {
  if (value === undefined || value === null || value === '') return 'pill';
  return value === 'pill' || value === 'compact' || value === 'circular' ? value : null;
};
// Card chrome: an optional accent override plus a surface variant. Both are
// normalised so a hand-written config degrades to the theme instead of
// breaking the render, and both are validated eagerly in setConfig.
export const CARD_SURFACES = ['default', 'elevated', 'blend'];
export const normalizeAccentColor = (value) => (typeof value === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value.trim()) ? value.trim().toLowerCase() : null);
export const normalizeSurface = (value) => (CARD_SURFACES.includes(value) ? value : 'default');
// Every language frontend/lib/strings.js translates. The editor menu and the
// config validation read this list, so a new table cannot be added on one side
// and forgotten on the other.
export const CARD_LANGUAGES = ['en', 'it', 'de', 'fr', 'es'];
// Text drawn on top of the accent. The theme's --text-primary-color assumes the
// accent is --primary-color itself, and the card's per-mode accents are pastel
// (white on the heat accent #f59f42 is 2.1:1, below the 4.5:1 that 12px text
// needs), so the ink is chosen from the accent instead of the theme.
const channelLuminance = (value) => {
  const channel = value / 255;
  return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
};
const relativeLuminance = (hex) => {
  const digits = hex.length === 4 ? [...hex.slice(1)].map((digit) => digit + digit) : hex.slice(1).match(/../g);
  const [red, green, blue] = digits.map((pair) => channelLuminance(parseInt(pair, 16)));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};
/** The readable text colour for an accent background, or null when there is none. */
export const onAccentColor = (value) => {
  const accent = normalizeAccentColor(value);
  if (!accent) return null;
  const luminance = relativeLuminance(accent);
  // #111111 rather than #000000: the same ratio on every pastel accent, and it
  // keeps the accent readable instead of turning the label into a black hole.
  const dark = (luminance + 0.05) / 0.0556;
  const light = 1.05 / (luminance + 0.05);
  return dark >= light ? '#111111' : '#ffffff';
};


// Card actions: what a tap, a long press and a double tap do on the card
// background. `toggle` is the historic behaviour (switch heating on/off),
// `more-info` opens the entity details, `none` leaves the gesture inert.
export const CARD_ACTIONS = ['toggle', 'more-info', 'none'];
export const normalizeCardAction = (value, fallback) => (CARD_ACTIONS.includes(value) ? value : fallback);
// Per-mode accents, so a card reads as heating or cooling at a glance. An
// explicit accent_color always wins; a missing entry means "use the theme".
export const MODE_ACCENTS = { heat: '#f59f42', cool: '#71c0ff', dry: '#7fd0c8', auto: '#c5a66f', fan_only: '#83d39c' };
export const modeAccentColor = (state) => {
  const accent = typeof state === 'string' ? MODE_ACCENTS[state] : undefined;
  return typeof accent === 'string' && /^#[0-9a-f]{6}$/i.test(accent) ? accent.toLowerCase() : null;
};

// Which temperature owns the prominent slot of a layout; the other one falls
// back to the secondary chip. Every layout renders the same decision.
export const mainTemperatureKind = (value) => (value === 'current' ? 'current' : 'target');
// The hero slot prefers the configured temperature and falls back to the other
// one when its value is missing (no current reading, no target), so the card
// never shows an empty hero next to a chip that could have filled it. The chip
// then carries whichever value the hero is not showing.
export const heroTemperaturePlan = (options = {}) => {
  const { hasTarget = false, hasCurrent = false, main = 'target' } = options;
  const want = mainTemperatureKind(main);
  const other = want === 'current' ? 'target' : 'current';
  const available = { target: Boolean(hasTarget), current: Boolean(hasCurrent) };
  const hero = available[want] ? want : available[other] ? other : null;
  const chip = hero === 'target' ? 'current' : 'target';
  return { hero, chip: available[chip] ? chip : null };
};
// Haptics: a short vibration per step or action, only when the browser
// exposes one (silent no-op elsewhere, so nothing needs feature detection at
// the call site).
export const HAPTIC_STYLES = ['light', 'medium', 'heavy'];
export const HAPTIC_PATTERNS = { light: [8], medium: [16], heavy: [26] };
export const hapticPattern = (style) => HAPTIC_PATTERNS[style] || HAPTIC_PATTERNS.medium;
export const normalizeHapticStyle = (value) => (HAPTIC_STYLES.includes(value) ? value : 'medium');
export const vibrateSupported = () => typeof globalThis.navigator?.vibrate === 'function';
export const fireHaptic = (config, style) => {
  if (!config || config.haptics === false) return false;
  if (!vibrateSupported()) return false;
  try { return globalThis.navigator.vibrate(hapticPattern(style || normalizeHapticStyle(config.haptics_style))) !== false; }
  catch { return false; }
};
// Motion: animations can be switched off wholesale, and the duration feeds the
// CSS custom property instead of being hardcoded per rule.
export const ANIMATION_DURATION_DEFAULT = 220;
export const normalizeAnimationDuration = (value) => {
  const parsed = numeric(value);
  return parsed !== null && parsed > 0 ? Math.min(2000, Math.round(parsed)) : ANIMATION_DURATION_DEFAULT;
};
// Commit batching: a slider or a drag can request several values in a row, so
// the service call waits for a short pause (and is retried before the
// optimistic value rolls back, unlike a single button press).
export const COMMIT_DEBOUNCE_MS = 220;
export const COMMIT_RETRY_MS = 400;
export const COMMIT_RETRIES = 2;
// Drag: a horizontal gesture must travel DRAG_THRESHOLD_PX before it stops
// being a tap, and every DRAG_STEP_PX moves the target by one step so the
// value snaps instead of wobbling.
export const DRAG_THRESHOLD_PX = 6;
export const DRAG_STEP_PX = 12;
export const dragStepValue = (origin, deltaPx, step) => {
  const base = numeric(origin), increment = numeric(step), delta = numeric(deltaPx);
  if (base === null || increment === null || increment <= 0 || delta === null) return null;
  return base + Math.round(delta / DRAG_STEP_PX) * increment;
};
// Circular dial: a 270° sweep on a 200x200 viewBox, leaving the gap at the
// bottom. Angles follow the SVG convention (0° at 3 o'clock, y grows down), so
// the sweep runs from 135° (bottom-left) clockwise to 405° (bottom-right).
export const DIAL_SIZE = 200;
export const DIAL_RADIUS = 80;
export const DIAL_START_ANGLE = 135;
export const DIAL_SWEEP = 270;
export const DIAL_DRAG_THRESHOLD_PX = 6;
// Value → [0,1] position on the sweep, tolerant of a missing or inverted range.
export const dialFraction = (value, min, max) => {
  const v = numeric(value), lo = numeric(min), hi = numeric(max);
  if (v === null || lo === null || hi === null || hi <= lo) return 0;
  return Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
};
export const dialAngle = (fraction) => {
  const f = numeric(fraction);
  return DIAL_START_ANGLE + Math.min(1, Math.max(0, f === null ? 0 : f)) * DIAL_SWEEP;
};
export const dialPoint = (fraction, radius = DIAL_RADIUS, center = DIAL_SIZE / 2) => {
  const radians = dialAngle(fraction) * Math.PI / 180;
  return {
    x: Number((center + radius * Math.cos(radians)).toFixed(3)),
    y: Number((center + radius * Math.sin(radians)).toFixed(3)),
  };
};
export const dialFractionFromAngle = (angleDegrees) => {
  const raw = numeric(angleDegrees);
  if (raw === null) return null;
  const offset = ((raw - DIAL_START_ANGLE) % 360 + 360) % 360;
  if (offset <= DIAL_SWEEP) return offset / DIAL_SWEEP;
  // Inside the bottom gap: snap to the nearer end rather than wrapping.
  return offset - DIAL_SWEEP < 360 - offset ? 1 : 0;
};
// Pointer position (viewport coordinates) → the raw value under the finger.
// The dial maps its whole min..max range onto the sweep, so both a single
// target and each side of a heat_cool range read from the same scale.
export const dialValueFromPointer = (clientX, clientY, rect, min, max) => {
  const x = numeric(clientX), y = numeric(clientY), lo = numeric(min), hi = numeric(max);
  if (x === null || y === null || lo === null || hi === null || hi <= lo) return null;
  if (!rect || !(rect.width > 0) || !(rect.height > 0)) return null;
  const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
  const fraction = dialFractionFromAngle(Math.atan2(y - cy, x - cx) * 180 / Math.PI);
  if (fraction === null) return null;
  return lo + fraction * (hi - lo);
};
// One side of a heat_cool range: snapped to the step, kept inside the entity
// limits and always one step away from the other side.
export const dialBoundValue = (value, bound, entity, step) => {
  const attributes = entity?.attributes || {};
  const min = numeric(attributes.min_temp), max = numeric(attributes.max_temp);
  const low = numeric(attributes.target_temp_low), high = numeric(attributes.target_temp_high);
  const increment = numeric(step); const v = numeric(value);
  if (v === null) return null;
  const snap = increment !== null && increment > 0 ? Math.round(v / increment) * increment : v;
  const clampedMin = min === null ? -Infinity : min, clampedMax = max === null ? Infinity : max;
  if (bound === 'low') {
    const limitedByHigh = high === null ? snap : Math.min(snap, high - (increment && increment > 0 ? increment : 0));
    return Number(Math.min(clampedMax, Math.max(clampedMin, limitedByHigh)).toFixed(4));
  }
  const limitedByLow = low === null ? snap : Math.max(snap, low + (increment && increment > 0 ? increment : 0));
  return Number(Math.min(clampedMax, Math.max(clampedMin, limitedByLow)).toFixed(4));
};
// Dash values for the value arc: `start`..`end` in sweep fractions, expressed
// as a dash pattern on the rotated circle (the track uses the same rotation).
export const dialArc = (startFraction, endFraction) => {
  const circumference = 2 * Math.PI * DIAL_RADIUS;
  const track = circumference * (DIAL_SWEEP / 360);
  const from = dialFraction(startFraction, 0, 1);
  const to = dialFraction(endFraction, 0, 1);
  const length = Math.max(0, (to - from) * track);
  return {
    track: Number(track.toFixed(3)),
    dasharray: `${length.toFixed(3)} ${circumference.toFixed(3)}`,
    // `|| 0` keeps a zero offset at +0: SameValue(-0, 0) is false, and the
    // tests compare this number exactly.
    dashoffset: Number((-from * track).toFixed(3)) || 0,
  };
};
export const isClimateActive = (entityOrState) => {
  const state = typeof entityOrState === 'string' ? entityOrState : entityOrState?.state;
  if (typeof state !== 'string') return false;
  const trimmed = state.trim();
  if (!trimmed || trimmed === 'unknown' || trimmed === 'unavailable' || trimmed === 'off') return false;
  return true;
};
export const isClimateHeating = (entity) => {
  if (!isClimateActive(entity)) return false;
  const action = entity?.attributes?.hvac_action;
  return typeof action === 'string' && ['heating', 'preheating'].includes(action.trim().toLowerCase());
};
export const isScheduleEnabled = (program) => Boolean(program?.enabled);
export const awayTemperaturePayload = (value) => {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  return numeric(value);
};
export const climateStatusKey = (entity) => {
  const action = entity?.attributes?.hvac_action;
  if (typeof action === 'string' && action.trim() && valid(action.trim())) return action.trim();
  return typeof entity?.state === 'string' ? entity.state : '';
};

export const pickEntityTimestamp = (entity) => {
  for (const candidate of [entity?.last_changed, entity?.last_updated]) {
    if (typeof candidate !== 'string' || !candidate.trim()) continue;
    if (Number.isFinite(Date.parse(candidate))) return candidate;
  }
  return null;
};
export const formatNumber = (value, locale) => {
  const n = typeof value === 'number' ? value : numeric(value);
  if (n === null || !Number.isFinite(n)) return '';
  try {
    const tag = typeof locale === 'string' && locale.trim() ? locale.trim() : undefined;
    if (typeof globalThis.Intl?.NumberFormat === 'function') {
      return new globalThis.Intl.NumberFormat(tag, { maximumFractionDigits: 2 }).format(n);
    }
  } catch {}
  return String(n);
};
export const formatRelativeTime = (timestamp, nowMs = Date.now(), locale) => {
  const time = typeof timestamp === 'number' ? timestamp : typeof timestamp === 'string' ? Date.parse(timestamp) : NaN;
  const now = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
  if (!Number.isFinite(time) || !Number.isFinite(now)) return '';
  let diffSeconds = Math.round((now - time) / 1000);
  if (diffSeconds < 0) diffSeconds = 0;
  const tag = typeof locale === 'string' && locale.trim() ? locale.trim() : null;
  if (tag) {
    try {
      const RelativeTimeFormat = globalThis.Intl?.RelativeTimeFormat;
      if (typeof RelativeTimeFormat === 'function') {
        const rtf = new RelativeTimeFormat(tag, { numeric: 'auto' });
        if (diffSeconds < 5) return rtf.format(0, 'second');
        if (diffSeconds < 60) return rtf.format(-diffSeconds, 'second');
        const minutes = Math.floor(diffSeconds / 60);
        if (minutes < 60) return rtf.format(-minutes, 'minute');
        const hours = Math.floor(minutes / 60);
        if (hours < 24) return rtf.format(-hours, 'hour');
        return rtf.format(-Math.floor(hours / 24), 'day');
      }
    } catch {}
  }
  if (diffSeconds < 45) return 'just now';
  const minutes = Math.floor(diffSeconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return `${days} d ago`;
};
export const relativeRefreshDelay = (timestamp, nowMs = Date.now(), locale) => {
  const time = typeof timestamp === 'number' ? timestamp : typeof timestamp === 'string' ? Date.parse(timestamp) : NaN;
  const now = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
  if (!Number.isFinite(time) || !Number.isFinite(now)) return null;
  let usesIntl = false;
  const tag = typeof locale === 'string' && locale.trim() ? locale.trim() : null;
  if (tag) {
    try {
      const RelativeTimeFormat = globalThis.Intl?.RelativeTimeFormat;
      if (typeof RelativeTimeFormat === 'function') {
        new RelativeTimeFormat(tag, { numeric: 'auto' });
        usesIntl = true;
      }
    } catch {}
  }
  if (time > now) return Math.min(2_147_483_647, time - now + (usesIntl ? 4_500 : 44_500));
  const elapsed = (now - time) / 1000;
  const rounded = Math.round(elapsed);
  let nextChange;
  if (usesIntl && rounded < 5) nextChange = 4.5;
  else if (usesIntl && rounded < 60) nextChange = rounded + 0.5;
  else if (!usesIntl && rounded < 45) nextChange = 44.5;
  else if (rounded < 3600) nextChange = (Math.floor(rounded / 60) + 1) * 60 - 0.5;
  else if (rounded < 86_400) nextChange = (Math.floor(rounded / 3_600) + 1) * 3_600 - 0.5;
  else nextChange = (Math.floor(rounded / 86_400) + 1) * 86_400 - 0.5;
  return Math.min(2_147_483_647, Math.max(250, Math.ceil((nextChange - elapsed) * 1000)));
};
export const pillStatusParts = (options = {}) => {
  const { statusText = '', humidityValue = null, relativeText = '', showStateChip = true, showHumidityChip = false, locale } = options;
  const parts = [];
  if (showStateChip && typeof statusText === 'string' && statusText) parts.push(String(statusText));
  if (showHumidityChip && numeric(humidityValue) !== null) parts.push(`${formatNumber(numeric(humidityValue), locale)}%`);
  if (showStateChip && relativeText) parts.push(String(relativeText));
  return parts;
};
export const currentTemperatureDisplay = (value, unit, locale) => {
  const formatted = formatNumber(value, locale);
  return formatted ? `${formatted} ${unit}` : '';
};
export const modes = (entity) => Array.isArray(entity?.attributes?.hvac_modes) ? entity.attributes.hvac_modes : [];
// Fan speed and swing are the two climate controls the card does not put in a
// layout: they live in the device settings panel, where there is room and where
// a thermostat that exposes neither stays exactly as it is.
export const auxiliaryClimateControls = (entity) => {
  const attributes = entity?.attributes ?? {};
  const controls = [];
  // `list` holds the offered modes, `attribute` the current one: the entity
  // publishes fan_modes/fan_mode and swing_modes/swing_mode in pairs.
  for (const [key, list, attribute, service] of [
    ['fanMode', 'fan_modes', 'fan_mode', 'set_fan_mode'],
    ['swingMode', 'swing_modes', 'swing_mode', 'set_swing_mode'],
  ]) {
    const modes = attributes[list];
    if (!Array.isArray(modes) || !modes.length) continue;
    controls.push({ key, list, attribute, service, modes: modes.map(String) });
  }
  return controls;
};
export const manualOverrideServicePayload = (entityId, temperature, duration, step = null) => {
  if (typeof temperature !== 'number' || !Number.isFinite(temperature) || !['30m', '1h', '2h', 'next_change'].includes(duration)) return null;
  if (step !== null && (typeof step !== 'number' || !Number.isFinite(step) || step <= 0)) return null;
  return { climate_entity: entityId, temperature, duration, ...(step === null ? {} : { step }) };
};
export const overrideDurationChoices = (strings) => [
  ['30m', strings.override30m], ['1h', strings.override1h], ['2h', strings.override2h], ['next_change', strings.overrideNext],
];
export const formatOverrideExpiry = (expiry, locale) => {
  const date = new Date(expiry);
  return Number.isNaN(date.getTime()) ? String(expiry ?? '') : date.toLocaleString(locale);
};
// The next boundary of the saved program. The sensor publishes the moment; the
// slot that starts there supplies the target, so the card can say "Next 18:00 ·
// 20.5°" without opening the calendar. A boundary that only ends a slot carries
// no target, and a disabled program has no boundary at all.
export const nextChangeInfo = (program, nowMs = Date.now()) => {
  if (!program || program.enabled !== true) return null;
  const at = typeof program.next_change === 'string' ? Date.parse(program.next_change) : NaN;
  if (!Number.isFinite(at) || !(at > nowMs)) return null;
  const date = new Date(at);
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  const weekday = date.getDay() === 0 ? 7 : date.getDay();
  const slots = Array.isArray(program.slots) ? program.slots : [];
  const slot = slots.find((entry) => entry?.start === time && Array.isArray(entry.days) && entry.days.includes(weekday));
  const low = numeric(slot?.target_temp_low);
  const high = numeric(slot?.target_temp_high);
  return {
    at,
    time,
    temperature: numeric(slot?.temperature),
    low: low !== null && high !== null ? low : null,
    high: low !== null && high !== null ? high : null,
  };
};
export const overrideFocusSelector = (slider, delta) => slider ? '.slider' : delta !== null ? `[data-delta="${delta}"]` : '.setpoint, .target, button, input, select';
// Vacation pause: the backend holds one target for a number of days, then the
// weekly program resumes on its own. Durations mirror the service schema.
export const PAUSE_DURATIONS = ['1d', '3d', '7d', '14d', '30d'];
export const pauseServicePayload = (entityId, temperature, duration) => {
  const target = typeof temperature === 'number' ? temperature : numeric(temperature);
  if (target === null || !PAUSE_DURATIONS.includes(duration)) return null;
  return { climate_entity: entityId, temperature: target, duration };
};
export const pauseDurationChoices = (strings) => PAUSE_DURATIONS.map((value) => [value, strings?.[`pause${value}`] ?? value]);
export const activePause = (pause, nowMs = Date.now()) => {
  // The diagnostic sensor keeps an expired pause until the next evaluation;
  // only an unexpired one may be shown as active.
  if (!pause || typeof pause !== 'object') return null;
  const until = typeof pause.until === 'string' ? Date.parse(pause.until) : NaN;
  const now = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
  return Number.isFinite(until) && until > now ? pause : null;
};
export const schedulableModes = (entity) => {
  const available = modes(entity);
  const supported = available.length ? available : SCHEDULABLE_MODES;
  return SCHEDULABLE_MODES.filter((mode) => supported.includes(mode));
};

// Preset for freshly created cards: it deliberately omits `step`, because a
// configured step is an explicit override. Without it the card follows the
// entity's target_temp_step and keeps 0.5 only as the runtime fallback for an
// entity that declares no step.
export const defaultCardConfig = (entity = 'climate.example') => ({
  entity, layout: 'pill',
  show_state_chip: true, show_current_temperature_chip: true, show_humidity_chip: false, show_next_change: true,
  show_unavailable_badge: true, show_mode_buttons: true, show_step_controls: true, show_schedule_button: true,
});
// Home Assistant expects a suggestion object ({ config }), not a bare card
// configuration: the card picker reads suggestion.config.
export const getEntitySuggestion = (_hass, entityId) => typeof entityId === 'string' && entityId.startsWith('climate.')
  ? { config: { type: 'custom:climate-flow-card', ...defaultCardConfig(entityId) } }
  : null;
// Defaults for the options that carry no key in defaultCardConfig. The editor
// resolves a missing key through cardDefault, so it can show the real value
// without ever writing it back to the YAML.
export const CARD_OPTION_DEFAULTS = {
  language: 'auto', main_temperature: 'target', surface: 'default', show_entity_picture: false,
  tap_action: 'toggle', hold_action: 'none', double_tap_action: 'none',
  haptics: true, haptics_style: 'medium', animations: true, animation_duration: ANIMATION_DURATION_DEFAULT,
};
export const AUXILIARY_ENTITY_DOMAINS = {
  calibration_entity: ['number'],
  deadzone_entity: ['number'],
  sensor_source_entity: ['select'],
  child_lock_entity: ['switch'],
};
export const entityMatchesDomains = (entityId, domains) => typeof entityId === 'string'
  && domains.some((domain) => entityId.startsWith(`${domain}.`) && entityId.length > domain.length + 1);
export const hasConfiguredAuxiliaryEntities = (config) => Object.keys(AUXILIARY_ENTITY_DOMAINS)
  .some((key) => typeof config?.[key] === 'string' && config[key].trim());
export const cardDefault = (name, entity) => {
  const base = defaultCardConfig(entity);
  return Object.hasOwn(base, name) ? base[name] : CARD_OPTION_DEFAULTS[name];
};
// The editor keeps the user's YAML clean: any value equal to its default is
// dropped, empty optional values are dropped too, and `entity` is never
// removable (a config without it would be rejected by setConfig).
export const stripCardDefaults = (config) => {
  const next = { ...config };
  for (const key of Object.keys(next)) {
    if (key === 'entity' || key === 'type') continue;
    const fallback = cardDefault(key, next.entity);
    if (fallback === undefined) {
      if (next[key] === '' || next[key] === null || next[key] === undefined) delete next[key];
      continue;
    }
    if (next[key] === fallback) delete next[key];
  }
  return next;
};

const field = (name, selector) => ({ name, selector });
const grid = (name, schema) => ({ type: 'grid', name, schema });
const expandable = (name, schema, collapsed = true) => ({ type: 'expandable', name, collapsed, schema });
export const configSchema = [
  grid('identity', [
    field('entity', { entity: { filter: { domain: ['climate'] } } }),
    field('name', { text: {} }),
    field('icon', { icon: {} }),
    field('layout', { select: { mode: 'dropdown', options: ['pill', 'compact', 'circular'] } }),
    field('accent_color', { color: {} }),
    field('surface', { select: { mode: 'dropdown', options: CARD_SURFACES } }),
    field('language', { select: { mode: 'dropdown', options: ['auto', ...CARD_LANGUAGES] } }),
    field('entity_picture', { text: {} }),
  ]),
  grid('chips', [
    ...['show_state_chip', 'show_current_temperature_chip', 'show_humidity_chip', 'show_next_change', 'show_unavailable_badge', 'show_entity_picture'].map((name) => field(name, { boolean: {} })),
    field('main_temperature', { select: { mode: 'dropdown', options: ['target', 'current'] } }),
  ]),
  // Advanced controls are grouped separately: new presets omit step so the
  // entity's declared target_temp_step is respected by default.
  expandable('controls', [
    ...['show_mode_buttons', 'show_step_controls', 'show_schedule_button'].map((name) => field(name, { boolean: {} })),
    field('step', { number: { min: 0.01, max: 10, step: 0.01, mode: 'box' } }),
    field('tap_action', { select: { mode: 'dropdown', options: CARD_ACTIONS } }),
    field('hold_action', { select: { mode: 'dropdown', options: CARD_ACTIONS } }),
    field('double_tap_action', { select: { mode: 'dropdown', options: CARD_ACTIONS } }),
    field('haptics', { boolean: {} }),
    field('haptics_style', { select: { mode: 'dropdown', options: HAPTIC_STYLES } }),
    field('animations', { boolean: {} }),
    field('animation_duration', { number: { min: 0, max: 2000, step: 10, mode: 'box' } }),
  ]),
  expandable('auxiliary', [
    field('calibration_entity', { entity: { filter: { domain: AUXILIARY_ENTITY_DOMAINS.calibration_entity } } }),
    field('deadzone_entity', { entity: { filter: { domain: AUXILIARY_ENTITY_DOMAINS.deadzone_entity } } }),
    field('sensor_source_entity', { entity: { filter: { domain: AUXILIARY_ENTITY_DOMAINS.sensor_source_entity } } }),
    field('child_lock_entity', { entity: { filter: { domain: AUXILIARY_ENTITY_DOMAINS.child_lock_entity } } }),
  ]),
];
export const configSchemaFields = () => {
  const flatten = (items) => items.flatMap((item) => (Array.isArray(item?.schema) ? flatten(item.schema) : [item]));
  return flatten(configSchema).filter((item) => item.name);
};

export const sameCardConfig = (a, b) => {
  if (a === b) return true;
  if (!a || !b) return false;
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) if (a[key] !== b[key]) return false;
  return true;
};
