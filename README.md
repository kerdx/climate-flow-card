<div align="center">

# Climate Flow Card

### A climate card with an optional persistent weekly schedule for Home Assistant.

[![Minimum Home Assistant version](https://img.shields.io/badge/Home%20Assistant-2025.1%2B-41BDF5)](https://www.home-assistant.io/) · [MIT License](LICENSE)

</div>

**Climate Flow Card** (`custom:climate-flow-card`) provides three layouts: `pill`, `compact`, and the interactive `circular` thermostat dial. Each layout adapts to the card's own width, so it remains usable in narrow dashboard columns as well as on wide screens. Its optional scheduler runs in the integration backend and persists across restarts.

## Screenshots

| Pill layout · idle | Pill layout · active |
| --- | --- |
| ![Pill card in the idle state with current and target temperatures](docs/images/pill-idle.png) | ![Pill card in the active state with current and target temperatures](docs/images/pill-active.png) |

| Compact layout | Circular layout |
| --- | --- |
| ![Compact card with target, step buttons, slider, and HVAC mode](docs/images/compact-layout.png) | ![Circular dial card with target, current temperature, and controls](docs/images/circular-layout.png) |

| Empty weekly schedule | Weekly schedule with a slot |
| --- | --- |
| ![Weekly schedule editor before adding a slot](docs/images/schedule-empty.png) | ![Weekly schedule editor with an enabled temperature slot](docs/images/schedule-with-slot.png) |

## Install

Install through HACS as a **custom repository**: add `https://github.com/kerdx/climate-flow-card` with category **Integration**, install **Climate Flow Scheduler**, and restart Home Assistant. Then add the integration under **Settings → Devices & services → Add integration** and add **Climate Flow Card** to a dashboard. The integration registers the card automatically; no Lovelace resource is needed.

Minimum Home Assistant version: **2025.1**. For manual installation, copy `custom_components/climate_flow_scheduler` into `config/custom_components/`, restart, and add the integration.

### Card not in the card picker

The card is loaded by the integration itself, so it only exists once the integration is set up:

1. Check that **Climate Flow Scheduler** is listed and loaded under **Settings → Devices & services**. Installing the files alone registers nothing, because no config entry means `async_setup` never runs.
2. Reload the Home Assistant page in the browser (hard reload: `Ctrl`/`Cmd` + `Shift` + `R`). The frontend index is served once per page load, so a tab opened before the integration was added does not include the card module.
3. Verify the asset is served: open `https://<your-ha>/climate_flow_scheduler/climate-flow-card.js` in a browser tab. A 404 means the integration is not loaded; a JavaScript error means the module failed to parse.
4. Open the browser console on a dashboard: `window.customCards` must contain an entry with `type: "climate-flow-card"`. Card picker registrations only appear if the module was loaded before the picker dialog was opened.

## Card layouts and controls

- **`pill`** keeps the name and status on the left, the current temperature and the calendar on the right, and a segmented control row underneath; the three parts move onto one line only when the card is wide enough for them. **`compact`** stacks its slider on a phone and pairs it with the mode selector once there is room. **`circular`** scales its SVG dial, groups the steps and the mode into one segmented row, and wraps onto a second line when the card narrows.
- Layout breakpoints follow each card's available width rather than the screen viewport, so a card in a narrow dashboard column responds correctly even on a desktop display.
- The target can be adjusted with the +/- buttons, keyboard arrows, or by dragging the temperature control. Continuous slider, drag, and held-arrow changes are batched; failed requests are retried before the optimistic value rolls back. A single +/- press is applied immediately.
- In `heat_cool` mode, the circular dial has separate low/high handles. Drag the nearer handle to adjust that bound while preserving at least one temperature step between them.
- `main_temperature` chooses whether the current or target temperature is prominent. On the circular layout, choosing `current` makes the dial display-only; activating it opens the climate entity details.
- The card editor exposes the same settings as YAML. Background tap, hold, and double-tap actions can independently toggle the climate, open more-info, or do nothing; the default tap remains the historic toggle action.
- Optional calibration, deadzone, sensor-source, and child-lock entities open in a separate **Device settings** panel. The card sends changes directly to those number, select, and switch entities; it does not duplicate the weekly schedule.
- The same panel carries the thermostat's own **fan mode** and **swing mode** when the entity exposes `fan_modes` or `swing_modes`, so a heat pump can be tuned without leaving the card; a thermostat without them keeps the panel and the card as they are.
- The card speaks English, Italian, German, French and Spanish. The long editor help texts and the backend error descriptions are English only today, and a language that misses a string falls back to English instead of showing an empty label.

## Card configuration

```yaml
type: custom:climate-flow-card
entity: climate.living_room
layout: pill # pill | compact | circular
# Optional look, both set from the card editor as well:
# accent_color: "#3f9cf4" # accent for icon, chips, slider and calendar button; remove it to follow the theme again
# surface: default # default | elevated (contrast and depth) | blend (no background, for dark dashboards)
# main_temperature: target # target | current: which temperature takes the prominent slot
# show_entity_picture: false # replace the circular icon with the entity picture
# language: auto # auto | en | it | de | fr | es: fixes the card language independently of the interface
# show_next_change: true # show when the program changes next and the target that applies from then on
# Optional background actions (the default tap still toggles heating off/on):
# tap_action: toggle # toggle | more-info | none
# hold_action: none # toggle | more-info | none (long press)
# double_tap_action: none # toggle | more-info | none
# Interaction and feedback:
# haptics: true # vibrate on every step and action (needs navigator.vibrate)
# haptics_style: medium # light | medium | heavy
# animations: true # value and button animations; false makes the card static
# animation_duration: 220 # milliseconds for the value animation
# Optional auxiliary controls; the Device settings button appears when at least
# one entity is configured. These can also be selected in the card editor.
# calibration_entity: number.living_room_local_temperature_calibration
# deadzone_entity: number.living_room_deadzone_temperature
# sensor_source_entity: select.living_room_sensor
# child_lock_entity: switch.living_room_child_lock
# The target number is draggable (drag to adjust, arrow keys work too) and
# slider/drag/arrow commits are batched into a single service call.
# With layout: circular the dial itself is the control: dragging it moves the
# target, and on a heat_cool entity it grabs the nearer of the two bounds.
```

No legacy card-tag or layout aliases are supported.

## Scheduler

The scheduler stores one weekly program per climate entity. Manage it with the card's calendar button or call the `climate_flow_scheduler` services. Programs contain non-overlapping slots, using Home Assistant's local time; weekdays use ISO numbering (`1` = Monday, `7` = Sunday), and an end time earlier than the start time continues into the next day.

Each slot must use exactly one target shape:

```yaml
# Single target
- id: weekday-comfort
  days: [1, 2, 3, 4, 5]
  start: "06:30"
  end: "08:00"
  temperature: 20

# Dual target for heat_cool
- id: weekday-night
  days: [1, 2, 3, 4, 5]
  start: "22:00"
  end: "06:30"
  target_temp_low: 18
  target_temp_high: 21
```

Targets must fit the climate entity's temperature limits and step. When the entity does not expose `target_temp_step`, the scheduler validates targets on the same 0.5° grid the card uses. Programs may contain both slot shapes. A mixed program must set `hvac_mode` to the mode for its single-target slots; range slots switch to `heat_cool` and the scheduler restores the configured mode at the next scalar slot. The entity must expose both modes. A program set to `hvac_mode: heat_cool` must use dual targets in every slot. The schedule editor offers a **Range** switch when the entity supports `heat_cool` and keeps it enabled for slots that already have a range.

`hvac_mode` is optional; when set, it is applied before the target during and outside the slots. In a mixed program it is the scalar-slot mode, and the scheduler switches to `heat_cool` only for range slots. An optional outside-schedule temperature (`away_temperature`) sets a target outside slots; if it is absent, no target is sent outside slots. The optional `hvac_mode` is still applied outside slots even when no target is sent. The outside-schedule temperature is single-target and cannot be used when the program runs `heat_cool`. Manual overrides and vacation pauses are also single-target and cannot be used by a `heat_cool` program.

Example service call for a `heat_cool` program:

```yaml
service: climate_flow_scheduler.save_program
data:
  climate_entity: climate.living_room
  enabled: true
  hvac_mode: heat_cool
  slots:
    - id: weekday-comfort
      days: [1, 2, 3, 4, 5]
      start: "06:30"
      end: "22:00"
      target_temp_low: 20
      target_temp_high: 22
```

Other services enable/disable or delete a program, set a temporary manual override, pause the schedule for 1–30 days, and resume it. A manual override lasts 30 minutes, 1 hour, 2 hours, or until the next schedule boundary. A vacation pause lasts 1, 3, 7, 14, or 30 days and then resumes the weekly program automatically. **Resume schedule** / `resume_program` clears both an override and a pause immediately. A manual override takes precedence over a pause while active.

Pauses and overrides survive a restart, and the card shows them in its schedule dialog.

Every saved program is published as its own diagnostic sensor (`sensor.<climate>_schedule`), whose state is what the program is doing right now — `active`, `idle`, or `disabled` — and whose attributes are that program: `slots`, `hvac_mode`, `away_temperature`, `active_slot_id`, `next_change`, `last_error`, `manual_override`, and `pause`. One state per program keeps every entity well below the 16 KB limit Home Assistant applies to state attributes, whatever the size of an installation. `sensor.programs` counts the stored programs and is the marker the card uses to find the backend, so a climate entity without a program can still get one from the card.

**Settings → Devices & services → Climate Flow Scheduler → Download diagnostics** adds the runtime state: pending entities, the last applied slot per entity, the recorded errors, and the live temperature limits of each climate entity.

Renaming a climate entity in the entity registry moves its program, override and pause to the new entity id, and recreates its sensor under the new name. Removing a climate entity, or the integration that provides it, deletes its program.

Removing the integration's config entry deletes the stored programs, pauses, and overrides together with `.storage/climate_flow_scheduler.programs`.

Breaking rename: old integration entries, service calls, and stored schedules are not migrated. Services use the `climate_flow_scheduler` domain: `save_program`, `set_enabled`, `delete_program`, `set_manual_override`, `set_pause`, and `resume_program`.

## Development

The card is edited in `frontend/climate-flow-card.js` and served minified from the integration: `npm run build` writes `custom_components/climate_flow_scheduler/www/climate-flow-card.js`, and `npm run build:check` fails when the committed bundle is stale, so a pull request cannot ship the previous card.

- JavaScript tests: `npm test` (reads the source in `frontend/`), or `npm run test:coverage` for the report the CI job reads: it fails under 93% lines, 82% branches or 85% functions, and leaves out `frontend/lib/strings.js`, whose tables are data with their own structural test
- JavaScript lint: `npm run lint` (defect rules only, configured in `eslint.config.js`)
- Build the served card: `npm run build`, or verify it: `npm run build:check`
- Python tests: `python3 -m unittest discover -s tests_backend`
- Browser checks: `npm run test:e2e` (Playwright + axe). They load the served bundle from `e2e/fixture.html`, which stands in for the Home Assistant theme variables and custom elements, and check the three layouts at 360 and 900 px plus 320 and 260 px: nothing overflows, every control is at least 24×24 px, and the accessibility audit reports no WCAG 2.1/2.2 A or AA violation in the light and the dark theme, on every state (heat, off, heat_cool, unavailable) and with the schedule editor, the device settings panel and the config editor open. The schedule editor is also walked with the keyboard: it opens with Enter, keeps the focus inside, closes with Escape and hands the focus back to the calendar button. Screenshots are attached to the report. Pixel baselines are not used: font stacks differ between machines, and a failed comparison would report the font, not the card. The first run needs the browser: `npx playwright install --with-deps chromium`.
- Python lint: `ruff check custom_components tests_backend` (rules configured in `pyproject.toml`)
- Real Home Assistant compatibility: install Home Assistant, then run the Python tests; `tests_backend/test_real_homeassistant.py` exercises the real keyed state tracker and the real entity classes instead of the stubs. CI runs this against the minimum supported release (`2025.1.0`) and against the newest one, the second as a non-blocking canary so an upstream change is visible before it reaches a user's log.

See [issues](https://github.com/kerdx/climate-flow-card/issues) for bug reports and feature requests.
