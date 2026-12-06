# Changelog

## v1.11.0

- Fold the identity of the pill layout back to two lines: the next program change leaves the status block and sits under the current-temperature chip, in muted text with a small accent ring instead of accent-coloured text that outshone the name in the dark theme.
- Draw the current-temperature chip with a thermometer: `mdi:home-thermometer` read as "average of the home" next to a single room's reading.
- Let the tiles carry themselves by tint alone, without the 1px outline: icon, chips, calendar and auxiliary buttons lost their border, and the calendar keeps a ring only while the program is enabled. Inside the segmented controls the mode selector is separated by an inset line instead of a rule that slices the group from top to bottom.
- Design the unavailable state instead of leaving it empty: the pill keeps its control row with the missing target named, and the calendar stays reachable because a program is still worth opening while the thermostat is offline.
- Scale the circular dial with the card: 300 px at 700 px wide and 340 px at 900, with the hero number growing to 48 and 54 px, instead of a 238 px dial floating in the middle of an 850 px card. The accent arc loses its coloured halo for a neutral shadow, and the empty part of the track gains enough weight to read in the dark theme.
- Deepen the card shadow slightly, so a card sits above a white dashboard instead of looking pasted on it.
- Fix the config editor on a phone: stacking the row turned the desktop flex bases into heights, so every setting was 230-400 px tall and the form 9163 px long. Controls now size to their content, segmented controls share the row, and the sections fold, so the same form is 3545 px and one setting fits one row.
- Test the phone editor where the bug appeared: every row stays under 170 px, nothing overflows and the form is audited at 360 px.
- Refresh the README screenshots to the new surfaces.

## v1.10.0

- Publish one diagnostic sensor per saved program (`sensor.<climate>_schedule`, state `active`, `idle` or `disabled`) instead of putting every program in one state attribute. A single state is what Home Assistant silently drops above 16 KB, and four maximum-size programs already reached 16.1 KB. `sensor.programs` becomes the number of stored programs and stays the marker the card uses to find the backend; templates that read `state_attr('sensor.programs', 'programs')` must read the entity's own sensor instead.
- Add the diagnostics download: stored programs, overrides, pauses, recorded errors, pending entities, the last applied slot, and the live temperature limits of each climate entity.
- Delete the stored programs when the config entry is removed, instead of resurrecting the previous schedule on reinstall.
- Follow a renamed climate entity: its program, override, pause, pending marker and last applied slot move to the new entity id, and its sensor is recreated under the new name. Removing a climate entity deletes its program instead of keeping a schedule that records `entity_unavailable` on every tick.
- Accept a climate entity whose state first appears during an active slot: the target is applied immediately instead of waiting for the next minute tick.
- Keep a manual override and a vacation pause when a save only reorders slots or weekdays, instead of treating a reordered program as a replacement.
- Report an absurdly large temperature limit or step as an invalid range instead of letting `OverflowError` escape the validators.
- Translate the six service names, descriptions and fields in English and Italian, so Developer Tools no longer falls back to `services.yaml`.
- Speed up the schedule display: the DST transition scan ran 432 offset probes per program on every repaint, and now takes 0.023 ms instead of 1.14 ms.
- Stop rescanning the whole state machine on every tick for a card whose entity has no program yet: a failed lookup is cached for two seconds, so a program created elsewhere still appears on the card by itself.
- Serve the card minified from a readable source in `frontend/`: 235 KB became 163 KB, and `npm run build:check` fails when the committed bundle is stale.
- Split the integration into `scheduler.py`, `services.py`, `sensor.py` and `diagnostics.py`, lint the card and its tests with eslint, extend the ruff rule set, pin the hassfest and HACS actions to commits, and run the release only after the same gates as a pull request.
- Run the backend suite against the newest Home Assistant as a non-blocking canary next to the minimum supported release.
- Refuse the programs the backend refuses before the service call: the editor now reports two overlapping slots, a 51st slot and a malformed slot id on the spot, instead of showing a backend error after the save. The copy of those two limits in the card is checked against `schedule.py` by the test suite.
- Translate the program sensor states: the card's sensors declare a `translation_key`, so `active`, `idle` and `disabled` read `Attivo`, `Inattivo` and `Disattivato` in Italian instead of staying English in the entity card, the states page and the logbook.
- Pick the text colour drawn on the accent by its contrast instead of using the theme's `--text-primary-color`: white on the pastel heat accent was 2.1:1 for the temperature chip, and the HVAC select label was 1.9:1 on its tinted background. Both now pass 4.5:1, and a dark custom accent still gets white.
- Enlarge the step buttons of the narrow pill layout to a 24 px pointer target.
- Add browser checks (Playwright + axe) for the three layouts at a phone and a desktop width: horizontal overflow, 24 px pointer targets, and zero WCAG 2.1/2.2 A and AA violations in the light and dark theme, with the screenshots attached to the run.
- Show when the program changes next, and the target that applies from then on, in all three layouts (`show_next_change`, on by default). The card reads the `next_change` the sensor already published instead of leaving the question to the calendar.
- Translate the card into German, French and Spanish. A language table may cover only the visible surface: the missing strings — the long editor help texts and the backend error descriptions — fall back to English key by key instead of blanking the label.
- Expose the thermostat's fan mode and swing mode in the Device settings panel, so a heat pump can be tuned without leaving the card. The panel appears for a thermostat that has them even with no auxiliary entity configured.
- Judge the muted text by the surface it sits on: the theme's secondary colour is 3.8:1 on the secondary background the card uses for chips and captions, and 4.5:1 on the tinted card of the hover state. Both now clear 4.5:1, and the config editor publishes the accent (and the ink for it) itself, so its pressed segments no longer fall back to white on the theme blue.
- Return the focus to the calendar button when the schedule editor closes: after an Escape the focus used to land on the body, and the next Tab restarted from the top of the dashboard.
- Gate the card tests on coverage (93% lines, 82% branches, 85% functions), leaving out the translation tables, which are data with their own structural test.
- Extend the browser checks to the off, heat_cool and unavailable states, to 320 and 260 px, to reduced motion, and to the schedule editor, the device settings panel and the config editor: every one of them is audited where it is reachable.
- Restyle the three layouts as one design language: 22–24 px card corners with a two-layer shadow and a hairline accent line, the entity icon in a tinted squircle instead of a full circle, the accent used as an 8–22 % tint with a contrast-checked text colour rather than as a solid block of white text, and the step buttons as tinted 38 px tiles.
- Give the pill layout a status line that stays whole: the next program change moves to its own line, the state keeps its dot, and under 380 px the relative age steps aside instead of truncating the state to "Hea…".
- Turn the pill controls into one segmented group: a dark surface, a soft divider before the HVAC selector, and a mode select that shrinks instead of clipping its label when the target is a range.
- Keep the compact layout readable on a phone: the title keeps its own line above the chips, the slider takes a row of its own instead of a stub between the step buttons and the mode select, and the mode select follows it.
- Rebuild the circular layout around the dial: a 12 px rounded track, an accent arc with a soft glow, a thumb with a drop shadow, a 34–40 px hero number with a smaller unit, and a segmented controls row.
- Move the heating badge to the corner of the icon tile and shrink it, so the flame sits above the glyph instead of across it; the glow still pulses while heat is requested and still respects the motion toggle.
- Refresh the README screenshots to the new styling, and draw the real Material glyphs in the browser-test fixture so a screenshot shows the icon a user sees.

## v1.9.3

- Accept climate entities that do not expose `target_temp_step`: targets are validated on the same 0.5° fallback grid the card uses instead of rejecting every program.
- Track state changes only for climate entities that have a program, instead of receiving every state change in Home Assistant, and stop polling the diagnostic sensor.
- Reject enabling an empty saved program with the same `empty_enabled_program` error used when saving one.
- Preserve the original `ScheduleValidationError` translation metadata when a service call fails, so the Home Assistant UI can localize the message.
- Repaint the card only when the climate entity or the programs sensor actually changes, and discover the scheduler sensor once per card instead of scanning every entity on each update.
- Package releases from tracked files so generated `__pycache__` folders are excluded from the archive.
- Add ruff linting and a CI job that runs the backend suite against a real Home Assistant 2025.1 install.

## v1.9.2

- Make the heating indicator read at a glance: a larger amber-gradient badge with a white flame, a warm glow around both the badge and the entity icon, and a stronger pulse that respects the motion toggle and reduced-motion preference.
- Enlarge the pill layout's narrow-column sizing — icon, title, status, temperature chip, setpoint, step buttons, and schedule/auxiliary buttons — so the card stays legible on a phone, with a gentler shrink below 320px and the wide single-row layout unchanged.
- Give the pill controls a 40px minimum touch height (step buttons, setpoint, HVAC selector, schedule and auxiliary buttons) so they are comfortable under a thumb.
- Keep the temperature chip readable: it no longer truncates on wide cards, and the title ellipsizes first; below 260px the heating badge shrinks so it stops crowding the status line.
- Refresh the README pill screenshots to the current styling.

## v1.9.1

- Distinguish an enabled thermostat on standby from one actively heating, with localized status labels and a heating indicator across all card layouts.

## v1.9.0

- Add an optional Device settings panel for configured temperature-calibration and deadzone numbers, sensor-source select, and child-lock switch entities. Values stay synchronized with Home Assistant, edits call the corresponding entity services, and the weekly schedule remains separate.
- Extend the card editor's entity picker and validation to support the auxiliary `number`, `select`, and `switch` domains; document the new YAML options.

## v1.8.0

- Refactor the pill, compact, and circular layouts around mobile-first styles and card-local container queries, improving readability and control access in narrow dashboard columns.
- Reflow the pill controls on small cards, keep compact targets readable while controls scroll, and let circular controls wrap when space is limited without changing card behavior or the pill `− / +` appearance.
- Replace the README's outdated screenshots with a renamed gallery covering both pill states, compact and circular layouts, and the schedule editor.

## v1.7.6

- Refine card hierarchy with a clearer setpoint, quieter current-temperature chip, subtle HVAC-state indicator and softer surface styling.
- Add consistent theme-aware hover and press feedback across pill, compact and circular layouts while respecting reduced motion and the animation setting.
- Update GitHub Actions to Node 24-compatible releases and pin Ubuntu 24.04 to avoid runtime and runner migration warnings.

## v1.7.5

- Restore the pill card's original simple `− / +` controls and add subtle theme-aware hover and press feedback to the whole card surface.

## v1.7.4

- Add themed, accessible `− / +` stepper buttons to temperature fields in the schedule editor. They follow the climate entity's step and limits, and preserve the minimum gap between heat_cool bounds.
- Restore the pill card's target value and surrounding control group to their original appearance while retaining the refined step buttons.

## v1.7.3

- Give the schedule editor a more polished, responsive layout with grouped program settings, clearer status, refined slot cards, day selectors and save actions, while retaining Home Assistant theme colors, focus visibility and reduced-motion support.
- Upgrade target and outside-schedule temperature fields with clear units and focus feedback, and refine the `− / +` controls across all card layouts without changing their behavior or accessible labels.

## v1.7.2

- Fix mixed single/range programs: set `hvac_mode` for scalar slots, switch to `heat_cool` for range slots, then restore the configured mode. The editor and backend reject mixed enabled programs without the required mode or entity capability.
- Reject single outside-schedule targets for enabled `heat_cool` programs before applying them; preserve disabled drafts and surface errors for invalid stored schedules without discarding them.
- Keep the relative-time chip current with a timer at the next displayed time boundary, and clean up the timer when the card disconnects.
- Close translation files in the package tests to prevent `ResourceWarning`s.

## v1.7.1

- Avoid rebuilding the card on Home Assistant updates that do not change anything it displays, reducing unnecessary work and preserving focus. Relevant climate/scheduler state, locale, units and aging timestamps still trigger a refresh.
- Fix circular-layout secondary temperature visibility so `show_current_temperature_chip` is respected, and format the schedule's next-change timestamp as a localized date/time instead of exposing its raw ISO value.
- Keep schedule evaluation running for other climate entities when one entity's target validation fails; record the validation error on the affected entity. Clarify the localized `heat_cool` error: single targets are unsupported in that mode, while dual targets are required.
- Add jsdom interaction tests for the circular dial and schedule range editor, end-to-end scheduler evaluation tests, and install the test dependency in CI. Correct the YAML syntax in the `save_program` service description.

## v1.7.0

- Slots accept both target forms: either one `temperature`, or `target_temp_low` + `target_temp_high` for heat_cool. The key set is exact in both shapes, mixed slots are allowed when the program specifies the scalar-slot mode, both bounds are validated on the entity grid (limits, step, low strictly below high), and the overlap rules are unchanged. Stored programs keep working as they are; no migration.
- `heat_cool` joins the schedulable program modes and is offered by the `save_program` service whenever the entity exposes it: a heat_cool program requires both temperatures in every slot, while mixed programs switch to heat_cool for range slots and restore their configured scalar mode for single-target slots. The outside-schedule target, manual override and vacation pause remain single-target features and cannot be applied in heat_cool mode.
- The scheduler sends the right payload at a slot boundary: a dual slot applies `set_temperature` with `target_temp_low`/`target_temp_high` compared against the entity's current bounds (same numeric tolerance as single targets), while single slots and the outside-schedule temperature keep `temperature`. The applied-state cache key covers both bounds.
- The schedule dialog edits both shapes: a per-slot **Range** switch (offered only where heat_cool exists, always kept on slots that already carry a pair) swaps the single temperature field for low/high inputs, seeded from the entity's live range or one step above the current value; switching back reuses the low bound, which is already on the entity grid. Save goes through a single payload builder that emits exactly one target form per slot.
- Client-side validation mirrors the backend before any service call: a pair must be numeric and ordered, heat_cool needs a pair in every slot, mixed programs require a scalar-slot mode, and outside-schedule scalar targets are refused in heat_cool. New localized codes: `heat_cool_dual_required`, `dual_range_invalid`, `dual_slot_unsupported`, `mixed_slots_mode_required` (EN/IT in the integration exceptions and in the card strings), and the `invalid_hvac_mode` message lists the full mode set.
- `services.yaml` documents the two slot shapes and adds `heat_cool` to the program's HVAC mode options.

## v1.6.0

- New `circular` layout: a round SVG dial whose 270° arc, thumb(s) and centre number follow the target. The dial is draggable like the other layouts' heroes (6 px threshold, one step every 12 px, clamped to the entity limits, a single batched `set_temperature` on release, retries before the optimistic rollback, and an aborted gesture restores the real value); arrow keys and the +/- controls are unchanged, and `getCardSize` reports 3.
- `heat_cool` dials carry two thumbs: the pointer grabs the nearer bound and moves it alone, keeping one step between low and high inside the entity limits, and commits an explicit `target_temp_low`/`target_temp_high` payload through the same optimistic path (so a failed call still rolls back).
- The dial reuses the shared rules of the other layouts: `main_temperature` decides which number sits in the centre (with `current` the dial keeps its arc but stops being a slider and opens the entity details), `accent_color`/mode accents colour the arc, `surface`, `animations`/`animation_duration` and `haptics` all apply, and the state chip, humidity, unavailable badge, schedule button, override/pause badges and HVAC selector are all there.

## v1.5.0

- Fix the card editor showing every toggle as switched off (the schedule calendar, HVAC selector, +/- controls, haptics and animations included) while the card rendered them active: the field sync read the stripped config, which only carries non-default values, instead of resolving the effective value.
- Drag the target number to change it: the hero of each layout is now a slider (`role="slider"`, arrow keys included) that follows the pointer, snaps one step every 12 px, clamps to the entity limits, and commits once when the finger is released. A gesture shorter than 6 px is still a tap, a vertical move is left to scrolling, and an aborted gesture restores the real value without sending anything.
- Continuous inputs are batched: the slider, a drag and held arrow keys wait 220 ms for the gesture to settle before calling `set_temperature`, and a failed batch is retried twice before the optimistic value rolls back. A single +/- press keeps its immediate call.
- Haptics: a short vibration per temperature step, arrow key and card action (`haptics` on by default, `haptics_style` light/medium/heavy). Browsers without `navigator.vibrate` stay silent.
- Motion: the value animates only when it changes, buttons press in, and both can be turned off with `animations` (with `animation_duration` in milliseconds for the value animation).

## v1.4.0

- Configurable card background actions: `tap_action`, `hold_action` and `double_tap_action` (`toggle`, `more-info`, `none`). The default keeps the historic tap-to-toggle, a double tap is detected within 300 ms, a long press after 550 ms and a press released early does nothing; the card's accessible label now states what a tap does.
- Per-mode accents: with no explicit `accent_color`, the icon, chips, slider and calendar button take the active mode's colour (heat, cool, dry, auto, fan) and fall back to the theme when the climate is off.
- New `main_temperature` option (`target` by default, `current` to swap) chooses which value takes the prominent slot of each layout; the other value moves to the secondary chip, and an empty hero falls back to the available temperature instead of leaving a blank slot.
- Entity picture support: `show_entity_picture` replaces the circular icon with the entity picture (or the `entity_picture` URL), in both layouts.
- The editor now emits only the values that differ from their defaults, so a saved config stays small and readable, and a config written by an older version is cleaned up on the first edit.
- New `language` option (`auto`, `en`, `it`) fixes the card's own language independently of the Home Assistant interface language; the card editor always follows the interface language.

## v1.3.0

- Redesigned the `compact` layout for a premium look: the setpoint is now a hero number with its own unit, the state chip is tinted with the accent, the icon glows while the entity runs, the slider track is a gradient that follows the value, controls are bordered pills, and a thin accent line runs along the top of the card. Surface, border and shadow are tuned to read well on dark themes.
- New `accent_color` option overrides the accent colour used by the icon, chips, slider and calendar button; the editor gained a colour picker with a button to go back to the theme colour, and an invalid value fails `setConfig` instead of being ignored.
- New `surface` option chooses the card background: `default` follows the theme, `elevated` adds contrast and depth, `blend` drops the background for dark dashboards.
- The card URL now carries the manifest version (`/climate_flow_scheduler/climate-flow-card.js?v=<version>`), so an upgrade changes the URL and the browser downloads the updated card instead of keeping the previous module in cache (the static path is served without cache headers).

## v1.2.0

- New brand icon: the thermometer placeholder is replaced by a thermometer inside a schedule loop on the teal brand gradient, shipped as `brand/icon.png` (256px) plus a new `brand/icon@2x.png` (512px) for high-resolution displays.
- The preset selector (none/hold/program) is removed from both card layouts and from the card editor configuration.
- The "Controls and steps" toggles now work as expected in both layouts: `show_step_controls` gates the +/- buttons (pill included) and `show_mode_buttons` now also shows the HVAC mode selector in the pill layout.
- An empty step value in the editor no longer breaks the card: a cleared step box means "follow the entity's own step" instead of an invalid override that failed `setConfig`.
- The card editor is redesigned like Bubble Card: a wide dialog (the HA edit dialog is opened in its large/full mode while the editor is mounted) with labeled sections (Identity, Chips, Controls), switch rows, segmented choices, help text, and a live inert preview of the card.

## v1.1.0

- Add a vacation pause: the new `set_pause` service holds one validated target for 1, 3, 7, 14, or 30 days and the weekly program resumes automatically when the pause expires. Pauses persist across restarts (storage schema v3, migrated from v2 without touching programs or overrides) and are cleared when a program is replaced, disabled, or deleted.
- Target precedence is now explicit and tested: an unexpired manual override wins over the pause, the pause wins over the program, and an expired pause or override falls through to the weekly schedule.
- The card shows the active pause as a badge with a resume action in both layouts, and its schedule dialog gains a pause section (target, length, start) that replaces the controls with the pause expiry while a pause is active.
- `resume_program` (and the card's resume action) now clears the pause together with the manual override; the diagnostic sensor reports the pause as `pause: {target, until}`.
- New error codes `invalid_pause_duration` and `pause_hvac_off` are translated in English and Italian.

## v1.0.1

- Register the card frontend resource in `async_setup` instead of at the end of `async_setup_entry`: the card is now loaded as soon as the integration is set up and no longer disappears when a config entry is reloaded (a reload does not re-run `async_setup`, so the previous `remove_extra_js_url` on unload hid the card until the next Home Assistant restart).
- `getEntitySuggestion` now returns the documented Home Assistant shape (`{ config }`) instead of a bare card configuration, and the card-picker entry advertises `preview: true` plus its `documentationURL`.
- Card tests no longer depend on the machine locale for the default-locale number formatting check (an Italian-default machine rendered `20,5` and failed the suite).
- README: troubleshooting steps for a card that does not show up in the picker (integration must be added, then reload the browser page so the frontend index includes the newly registered module).

## v1.0.0

- Breaking rebrand: renamed integration domain, directory, services and storage key to `climate_flow_scheduler`; existing config entries, service calls and schedules are not migrated.
- Renamed frontend asset and card tag to `climate-flow-card.js` and `custom:climate-flow-card`; removed legacy card registration and layout aliases. Layouts are `pill` and `compact`.
- Updated HACS, workflows, docs and tests for the breaking rename.

## v0.2.3

- Add persisted, temporary manual target overrides for 30 minutes, 1 hour, 2 hours, or until the next program boundary, with immediate resume and automatic return to schedule.
- Clear overrides when a program is replaced, disabled, or deleted; expose override diagnostics and localized card actions.
- Add native climate preset-mode selection when the entity advertises preset modes, with a card option to hide it.
- Bump storage schema to v2 with a lossless v1 program migration.
- Rebrand as Climate Flow / Climate Flow Card / Climate Flow Scheduler; new cards use `custom:climate-flow-card`, legacy card-tag registration is removed, and existing default integration titles are migrated without overwriting custom titles.

## v0.2.2

- Build `CONFIG_SCHEMA` by calling the canonical factory with the integration domain (`CONFIG_SCHEMA = cv.empty_config_schema(DOMAIN)`) instead of assigning `cv.empty_config_schema` itself. Home Assistant validates the configuration container with `CONFIG_SCHEMA`, so the bare factory handed it a function whose result is another function instead of the configuration mapping; setup then failed with a `TypeError` (function received instead of the configuration dict) and aborted before the static path was registered, which made the frontend card return 404.
- Add regression tests: the packaging suite now parses `__init__.py` and asserts `CONFIG_SCHEMA` is the result of calling exactly one canonical `cv` factory (`empty_config_schema`, `config_entry_only_config_schema`, `platform_only_config_schema`) with `DOMAIN`, and that the resulting validator returns the configuration container unchanged (including for an empty configuration).
- Manifest version bumped to 0.2.2 to match this changelog section.

## v0.2.1

- Ship the card as a single source file (`www/climate-flow-card.js`): JavaScript tests and packaging checks read the shipped asset, and any duplicate copy of the source fails packaging.
- Migrate instead of discarding on version mismatch: storage payloads move through registered schema steps (`migrate_storage_data`) or are dropped with an explicit warning, and a config-entry `async_migrate_entry` rejects entries saved by newer releases.
- Backend errors now carry machine-readable codes (`{code, context, message}`) in `last_error` and the diagnostic sensor; the card translates them in English and Italian with the new `errorLabel` helper.
- Service-call errors are localized through the integration `exceptions` translations (EN/IT) plus translation metadata on `ScheduleValidationError`; the readable English message stays as fallback on releases without exception translation.
- The visual editor groups options into localized sections (identity, visible elements, advanced controls) with per-field help texts and an inert live preview of the edited config.
- CI runs the card and backend test suites alongside hassfest/HACS validation, and a manual release workflow gates on manifest/CHANGELOG consistency; packaging tests keep manifest version and CHANGELOG in sync.

## v0.2.0

- Add an optional HVAC mode to a saved program: the scheduler applies `climate.set_hvac_mode` before the slot target, validates the mode against the entity's exposed `hvac_modes`, and leaves the current mode untouched when none is set. Schedulable program modes are `off`, `heat`, `cool`, `auto`, `dry`, and `fan_only`; `heat_cool` stays unsupported because a program uses a single target, and `off` sets the mode without a target.
- Add an optional outside-schedule temperature (`away_temperature`) applied whenever no slot is active; programs without it keep the previous behavior of no climate call outside slots. The outside target is validated together with the slot targets against the entity's limits and step.
- Track the applied program state by mode plus target kind, so a manual mode or target change still stands until the next slot boundary (including the outside-schedule target); availability handling treats mode-only and outside-target programs as active for pending retries.
- Extend the `save_program` service with the optional `away_temperature` and `hvac_mode` fields and document them in `services.yaml`.
- Extend the weekly schedule editor with an HVAC mode selector (default "Don't change", limited to the modes the entity exposes and the backend accepts) and an "Outside schedule" temperature field; both are validated in the editor and saved with the program.
- Localize the card and its schedule editor in English and Italian, following `hass.locale.language` with an English fallback: control aria labels, editor labels and actions, day names, HVAC mode and status labels, and validation messages.
- Retry mode validation when a climate entity advertises an updated `hvac_modes` list; preserve keyboard focus after optimistic +/- updates and use distinct two-letter weekday pills.
- Honor an explicit card `step` as an override: a `step` set in the card configuration now takes precedence over the entity's `target_temp_step` (previously the entity step always won); new card presets omit `step` so the entity's increment is respected by default, with 0.5 as fallback.
- Tint the schedule calendar button with the accent color while the entity's program is enabled, in both card layouts (`pill` and `compact`); the tint follows the program's enabled state on the card button only and is not applied inside the schedule editor dialog.
- Add backend and frontend tests for the new program fields, the step override, and the localized strings.

## v0.1.9

- Toggle between `heat` and `off` by tapping a non-interactive card area or pressing Enter/Space, only when both modes are supported; child controls do not trigger the toggle.
- Show the requested target optimistically immediately when using +/- controls in `pill` and `compact` layouts, then reconcile with Home Assistant or roll back on error/timeout.
- Send compact slider targets when the change is committed.
- No backend changes.

## v0.1.8

- Rename the default horizontal layout to `pill`; `compact` remains available, and no old layout aliases are accepted.
- Show the calendar button by default as a standalone pill, separate from the temperature control group; set `show_schedule_button: false` to hide it. Existing configurations that explicitly saved `false` continue to hide it and must be changed explicitly to show the button.
- No backend changes.

## v0.1.7

- Refine the `pill` layout to more faithfully match the reference screenshot, with decrease, target setpoint, and increase grouped in one control pill and consistent spacing before temperature units.
- Improve narrow-width navigation and horizontal overflow handling so controls remain reachable without overflowing the card.
- Hide the calendar button by default; it remains available as an opt-in with `show_schedule_button: true`. Preserve the existing `compact` layout.
- No backend changes.

## v0.1.6

- Match the referenced card screenshot: the pill current-temperature chip is tinted with the accent color while the climate entity is active (icon follows the text color), and the target setpoint renders as borderless text between the minus and plus pills.
- Keep minus, plus, and the calendar button as independent rounded pills.
- Redesign the weekly schedule editor dialog with a premium look: sticky header with accent calendar icon, entity subtitle, and close button; a status pill with next change and active slot; a toggle switch for Enabled; rounded slot cards with uppercase titles and a remove action; accent-filled single-letter day pills; bordered time/target fields; and a Save/Delete action bar. The dialog carries its own styles instead of duplicating them in both card layouts.

## v0.1.5

- Restyle the `pill` layout control cluster to match the Pill Card look: decrease, target setpoint, increase, and the schedule calendar button are now independent rounded pills with a gap instead of one fused background bar.
- Emphasize the pill current-temperature chip with a pill background and semibold text; its house icon stays secondary-colored and hidden from assistive technology.
- Controls keep theme-driven colors (`--secondary-background-color`, `--divider-color`) and the existing shrink/scroll behavior on narrow cards; the calendar button remains reachable.
- No backend, manifest behavior, or card option changes.

## v0.1.4

- Make the horizontal entity-pill climate layout the default (`layout: pill`): circular status-aware icon, name plus live `hvac_action`/state status with relative time, current-temperature chip, and a control cluster with decrease, setpoint, increase, and the schedule calendar button.
- Keep `layout: compact` as the previous two-pill card with HVAC mode dropdown and slider; reject unknown layouts. The visual editor exposes `pill`/`compact` in a layout dropdown.
- Show an `mdi:home-thermometer` house icon inside the pill current-temperature chip (text stays in a span with an accessible label); the icon hides together with the chip when disabled or unavailable.
- Localize the pill relative time with `Intl.RelativeTimeFormat(hass.locale.language, { numeric: 'auto' })` and a short-English fallback, and localize pill current/target numbers with `Intl.NumberFormat(hass.locale.language, { maximumFractionDigits: 2 })`; `compact` rendering is unchanged.
- Keep the pill control cluster shrinkable (`flex: 0 1 auto` with `min-width: 0`) so it scrolls within the available width instead of being clipped, keeping the calendar button reachable.
- Show pill humidity whenever `show_humidity_chip` is enabled, even with `show_state_chip: false`; state and relative time remain governed by `show_state_chip`. pill humidity numbers use the same locale formatting as temperatures.
- Mark the pill current-temperature chip with `role="img"` (keeping its accessible label) and hide the decorative climate icon from assistive technology.
- Migration: v0.1.3 editor configs may contain a saved `layout: compact` key; set `layout: pill` or remove the key for the new look, or keep `compact` for the previous layout.
- No backend, manifest, or version changes; the scheduler editor and HA registry re-registration behavior are unchanged.

## v0.1.3

- Re-register the card and editor in the active `customElements` registry once the Home Assistant frontend is ready, verifying both tags in the live registry with bounded retries; keep the `customCards` picker entry independent of element registration. A deterministic `define()` failure during the poll is reported once and stops polling instead of escaping uncaught from the timer.

## v0.1.2

- Introduce a compact, fixed two-pill premium layout.
- Use a 0.5°C temperature step fallback; the climate entity's `target_temp_step` takes precedence when declared.
- Replace potentially overflowing HVAC mode buttons with an HVAC mode dropdown.

## v0.1.1

- Add a visual card editor for choosing a climate entity.
- Load and register the card frontend through the integration, enabling it to appear in the dashboard card picker without a manually configured resource.
- Document the HACS and manual installation flows.
