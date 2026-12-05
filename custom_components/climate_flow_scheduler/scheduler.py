"""Runtime: persisted programs, runtime state, and applying them to the entity.

The pure calendar and validation logic lives in :mod:`.schedule`; this module
owns everything that needs Home Assistant: the evaluation loop, the manual
override and pause precedence, and the rollback of an entity's state when a
persistent write fails.
"""

from __future__ import annotations

import asyncio
import logging
import math
from collections.abc import Callable
from typing import Any

from homeassistant.core import Event, HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.event import async_track_state_change_event, async_track_time_change
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .const import DOMAIN, STORAGE_VERSION
from .schedule import (
    ScheduleError,
    availability_action,
    clear_manual_override,
    dual_needs_update,
    effective_target,
    entity_config_changed,
    error_entry,
    has_mixed_target_shapes,
    manual_override_expiry,
    migrate_storage_data,
    normalize_manual_override,
    normalize_pause,
    override_is_operational,
    pause_expiry,
    pause_is_active,
    program_apply_key,
    program_status,
    programs_equivalent,
    restore_entity_state,
    slot_is_dual,
    snapshot_entity_state,
    structured_error,
    target_needs_update,
    validate_dual_target,
    validate_manual_override_target,
    validate_override_step,
    validate_program,
    validate_single_target_mode,
    validate_target,
)

_LOGGER = logging.getLogger(__name__)


class ScheduleValidationError(HomeAssistantError):
    """Invalid schedule request, distinct from failed persistent writes."""

    def __init__(self, message: str, *args: Any, code: str | None = None, context: dict[str, Any] | None = None) -> None:
        """Keep the readable English message and the machine-readable code.

        The translation metadata lets Home Assistant render the localized
        message where supported; on releases without exception translation
        the English message remains the visible fallback.
        """
        super().__init__(message, *args)
        self.code = code or "invalid_program"
        self.context = dict(context or {})
        self.translation_domain = DOMAIN
        self.translation_key = self.code
        self.translation_placeholders = {key: str(value) for key, value in self.context.items()}


class Scheduler:
    """Own persisted programs and their runtime state."""

    def __init__(self, hass: HomeAssistant, store: Store) -> None:
        self.hass = hass
        self.store = store
        self.programs: dict[str, dict[str, Any]] = {}
        self.overrides: dict[str, dict[str, Any]] = {}
        self.pauses: dict[str, dict[str, Any]] = {}
        self.errors: dict[str, str | None] = {}
        self.pending: set[str] = set()
        self.applied_slot: dict[str, str | None] = {}
        self._evaluation_lock = asyncio.Lock()
        self._last_logged_error: dict[str, str] = {}
        self.refresh: Any = None
        self.unsub_state: Any = None
        self.unsub_registry: Callable[[], None] | None = None
        # The sensor platform keeps one entity per program here. Publishing a
        # single program per entity is what keeps every state attribute far
        # below the Home Assistant size limit, whatever the schedule size.
        self.status_sensor: Any = None
        self.sensors: dict[str, Any] = {}
        # Set by the sensor platform so a new or deleted program adds or
        # removes its entity without a reload.
        self.on_programs_changed: Callable[[], None] | None = None

    async def async_load(self) -> None:
        stored = await self.store.async_load()
        if not isinstance(stored, dict):
            self.programs = {}
            return
        stored_version = stored.get("schema_version")
        if not isinstance(stored_version, int):
            _LOGGER.warning("Ignoring stored schedules written without a schema version")
            self.programs = {}
            return
        if stored_version != STORAGE_VERSION:
            migrated = migrate_storage_data(stored, stored_version, STORAGE_VERSION)
            if migrated is None:
                _LOGGER.warning(
                    "Discarding stored schedules: schema version %s cannot be migrated to %s",
                    stored_version,
                    STORAGE_VERSION,
                )
                self.programs = {}
                return
            stored = migrated
            # The migrated payload stays on disk until the next program write;
            # the loader re-migrates idempotently, so no startup save is needed.
        raw_programs = stored.get("programs", {})
        if not isinstance(raw_programs, dict):
            return
        for entity_id, raw in raw_programs.items():
            try:
                if not isinstance(entity_id, str) or not entity_id.startswith("climate."):
                    continue
                program = validate_program(raw["slots"], raw.get("enabled", False), raw.get("away_temperature"), raw.get("hvac_mode"))
                self.programs[entity_id] = program
                self.errors[entity_id] = raw.get("last_error")
            except (KeyError, ScheduleError, TypeError):
                _LOGGER.warning("Ignoring invalid stored schedule for %s", entity_id)
        raw_overrides = stored.get("overrides", {})
        if isinstance(raw_overrides, dict):
            for entity_id, override in raw_overrides.items():
                normalized = normalize_manual_override(override)
                if normalized and entity_id in self.programs and self.programs[entity_id]["enabled"]:
                    self.overrides[entity_id] = normalized
        raw_pauses = stored.get("pauses", {})
        if isinstance(raw_pauses, dict):
            for entity_id, pause in raw_pauses.items():
                normalized = normalize_pause(pause)
                if normalized and entity_id in self.programs and self.programs[entity_id]["enabled"]:
                    self.pauses[entity_id] = normalized

    async def async_save(self) -> None:
        await self.store.async_save({
            "schema_version": STORAGE_VERSION,
            "programs": {
                entity_id: {**program, "last_error": self.errors.get(entity_id)}
                for entity_id, program in self.programs.items()
            },
            "overrides": self.overrides,
            "pauses": self.pauses,
        })
        self._update_sensor()

    def _update_sensor(self, entity_id: str | None = None) -> None:
        """Repaint one program's sensor, or every sensor when unspecified.

        An evaluation can touch any program, so the end of a pass repaints all
        of them: a missed repaint would leave a stale status on screen.
        """
        if entity_id is None:
            for sensor in [self.status_sensor, *self.sensors.values()]:
                if sensor is not None:
                    sensor.async_write_ha_state()
            return
        sensor = self.sensors.get(entity_id)
        if sensor is not None:
            sensor.async_write_ha_state()

    def _snapshot_entity(self, entity_id: str) -> tuple[Any, ...]:
        return snapshot_entity_state(
            entity_id,
            (self.programs, self.errors, self.applied_slot, self._last_logged_error, self.overrides, self.pauses),
            (self.pending,),
        )

    def _rollback_entity(self, snapshot: tuple[Any, ...]) -> None:
        restore_entity_state(snapshot)
        self._update_sensor()

    def start(self) -> None:
        """Begin the minute tick and the subscriptions the runtime needs."""
        self.refresh = async_track_time_change(self.hass, self._async_tick, second=0)
        self.unsub_registry = self.hass.bus.async_listen(
            er.EVENT_ENTITY_REGISTRY_UPDATED, self._handle_registry_event
        )
        self.refresh_state_tracking()

    @callback
    def _async_tick(self, _now: Any) -> None:
        self.hass.async_create_task(self.async_evaluate())

    @callback
    def _handle_registry_event(self, event: Event) -> None:
        self.hass.async_create_task(self.async_registry_updated(event))

    def _registered(self, entity_id: str) -> bool:
        """Whether the entity still has a registry entry."""
        registry = er.async_get(self.hass)
        return registry is not None and registry.async_get(entity_id) is not None

    async def async_registry_updated(self, event: Event) -> None:
        """Follow a renamed climate entity and drop the programs of removed ones.

        A program is keyed by entity id, so a rename would otherwise leave it on
        an id that no longer exists: it would record ``entity_unavailable`` on
        every tick while its sensor kept the old name. A real removal (an
        entity registry entry that is gone) takes its program with it, instead
        of holding a schedule nobody can run.
        """
        data = event.data
        action = data.get("action")
        entity_id = data.get("entity_id")
        old_entity_id = data.get("old_entity_id")
        if not isinstance(entity_id, str):
            return
        if action == "update" and isinstance(old_entity_id, str):
            if old_entity_id != entity_id and old_entity_id in self.programs:
                await self.async_rename_program(old_entity_id, entity_id)
            return
        if action == "remove" and entity_id in self.programs and not self._registered(entity_id):
            await self.async_delete(entity_id)

    async def async_rename_program(self, old_entity_id: str, entity_id: str) -> None:
        """Move every per-entity mapping from the old id to the new one."""
        async with self._evaluation_lock:
            snapshot = (self._snapshot_entity(old_entity_id), self._snapshot_entity(entity_id))
            try:
                self.programs[entity_id] = self.programs.pop(old_entity_id)
                for mapping in (
                    self.overrides,
                    self.pauses,
                    self.errors,
                    self.applied_slot,
                    self._last_logged_error,
                ):
                    if old_entity_id in mapping:
                        mapping[entity_id] = mapping.pop(old_entity_id)
                if old_entity_id in self.pending:
                    self.pending.discard(old_entity_id)
                    self.pending.add(entity_id)
                await self.async_save()
            except BaseException:
                self._rollback_entity(snapshot[0])
                self._rollback_entity(snapshot[1])
                raise
        self.refresh_state_tracking()
        self._sync_sensors()
        await self.async_evaluate(entity_id)

    def refresh_state_tracking(self) -> None:
        """Listen only for the climate entities that have a program.

        A global ``state_changed`` listener creates a task for every state
        update in the whole Home Assistant instance. ``async_track_state_change_event``
        indexes listeners by entity id instead, so unrelated sensors never
        reach this scheduler. The tracked set changes when a program is added
        or deleted, which is rare.
        """
        if self.unsub_state is not None:
            self.unsub_state()
            self.unsub_state = None
        if self.programs:
            self.unsub_state = async_track_state_change_event(
                self.hass, list(self.programs), self.async_state_changed
            )

    def _sync_sensors(self) -> None:
        """Let the sensor platform add or drop the entity of a saved program."""
        if self.on_programs_changed is not None:
            self.on_programs_changed()

    def program_state(self, entity_id: str) -> dict[str, Any] | None:
        """The attributes published by the sensor of one program."""
        program = self.programs.get(entity_id)
        if program is None:
            return None
        slot, boundary = program_status(program["slots"], program["enabled"], dt_util.now())
        return {
            "scheduler_domain": DOMAIN,
            "climate_entity": entity_id,
            **program,
            "active_slot_id": slot["id"] if slot else None,
            "next_change": boundary.isoformat() if boundary else None,
            "last_error": self.errors.get(entity_id),
            "manual_override": self.overrides.get(entity_id),
            "pause": self.pauses.get(entity_id),
        }

    def program_value(self, entity_id: str) -> str | None:
        """The sensor state: what the program is doing right now."""
        program = self.programs.get(entity_id)
        if program is None:
            return None
        if not program["enabled"]:
            return "disabled"
        slot, _ = program_status(program["slots"], True, dt_util.now())
        return "active" if slot else "idle"

    async def async_set_program(self, entity_id: str, enabled: bool, slots: list[dict[str, Any]], away_temperature: Any = None, hvac_mode: Any = None) -> None:
        try:
            program = validate_program(slots, enabled, away_temperature, hvac_mode)
            if enabled:
                _validate_program_shape(program)
                state = self.hass.states.get(entity_id)
                if state is not None and state.state not in ("unavailable", "unknown"):
                    _validate_program(state, program)
        except (ScheduleError, HomeAssistantError) as err:
            # Pure schedule errors carry a code; entity-state checks do not,
            # and fall back to the entity_validation_failed code that shows
            # the readable message.
            code = getattr(err, "code", None) or "entity_validation_failed"
            raise ScheduleValidationError(str(err), code=code, context=getattr(err, "context", None)) from err
        async with self._evaluation_lock:
            snapshot = self._snapshot_entity(entity_id)
            try:
                previous = self.programs.get(entity_id)
                self.programs[entity_id] = program
                if not enabled or not programs_equivalent(previous, program):
                    # A replaced or disabled program invalidates both the
                    # temporary override and a vacation pause: they were set
                    # against the schedule being replaced. An identical save
                    # with only reordered days or slots is not a replacement.
                    clear_manual_override(self.overrides, entity_id)
                    self.pauses.pop(entity_id, None)
                self.errors[entity_id] = None
                self.applied_slot.pop(entity_id, None)
                self._last_logged_error.pop(entity_id, None)
                if not enabled:
                    self.pending.discard(entity_id)
                await self.async_save()
            except BaseException:
                self._rollback_entity(snapshot)
                raise
        self.refresh_state_tracking()
        self._sync_sensors()
        if enabled:
            await self.async_evaluate(entity_id)

    async def async_enable(self, entity_id: str, enabled: bool) -> None:
        async with self._evaluation_lock:
            if entity_id not in self.programs:
                raise ScheduleValidationError("No schedule exists for this climate entity", code="no_program")
            if enabled and not self.programs[entity_id]["slots"]:
                # Saving an enabled empty program is already rejected; the
                # separate enable toggle must enforce the same rule.
                raise ScheduleValidationError(
                    "An enabled program needs at least one slot",
                    code="empty_enabled_program",
                )
            if enabled:
                state = self.hass.states.get(entity_id)
                try:
                    _validate_program_shape(self.programs[entity_id])
                    if state is not None and state.state not in ("unavailable", "unknown"):
                        _validate_program(state, self.programs[entity_id])
                except (ScheduleError, HomeAssistantError) as err:
                    code = getattr(err, "code", None) or "entity_validation_failed"
                    raise ScheduleValidationError(str(err), code=code, context=getattr(err, "context", None)) from err
            snapshot = self._snapshot_entity(entity_id)
            try:
                self.programs[entity_id]["enabled"] = enabled
                if not enabled:
                    clear_manual_override(self.overrides, entity_id)
                    self.pauses.pop(entity_id, None)
                self.errors[entity_id] = None
                self.applied_slot.pop(entity_id, None)
                self._last_logged_error.pop(entity_id, None)
                if not enabled:
                    self.pending.discard(entity_id)
                await self.async_save()
            except BaseException:
                self._rollback_entity(snapshot)
                raise
        if enabled:
            await self.async_evaluate(entity_id)

    async def async_delete(self, entity_id: str) -> None:
        async with self._evaluation_lock:
            snapshot = self._snapshot_entity(entity_id)
            try:
                self.programs.pop(entity_id, None)
                clear_manual_override(self.overrides, entity_id)
                self.pauses.pop(entity_id, None)
                self.errors.pop(entity_id, None)
                self.pending.discard(entity_id)
                self.applied_slot.pop(entity_id, None)
                self._last_logged_error.pop(entity_id, None)
                await self.async_save()
            except BaseException:
                self._rollback_entity(snapshot)
                raise
        self.refresh_state_tracking()
        self._sync_sensors()

    def stop(self) -> None:
        """Release the minute tick and the state listener.

        The sensor entities are unloaded by their platform; clearing them here
        keeps a late evaluation from writing a state on a detached entity.
        """
        if self.refresh is not None:
            self.refresh()
            self.refresh = None
        if self.unsub_state is not None:
            self.unsub_state()
            self.unsub_state = None
        if self.unsub_registry is not None:
            self.unsub_registry()
            self.unsub_registry = None
        self.status_sensor = None
        self.sensors.clear()
        self.on_programs_changed = None

    def _set_error(self, entity_id: str, code: str, message: str, *, log: bool = False) -> None:
        self.errors[entity_id] = error_entry(code, message)
        if log and self._last_logged_error.get(entity_id) != message:
            _LOGGER.warning("Could not apply schedule to %s: %s", entity_id, message)
            self._last_logged_error[entity_id] = message

    async def async_report_error(self, entity_id: str, error: HomeAssistantError) -> None:
        async with self._evaluation_lock:
            self.errors[entity_id] = structured_error(error)
            self._update_sensor(entity_id)

    async def async_evaluate(self, only: str | None = None) -> None:
        async with self._evaluation_lock:
            now = dt_util.now()
            entities = [only] if only else list(self.programs)
            for entity_id in entities:
                program = self.programs.get(entity_id)
                if not program or not program["enabled"]:
                    continue
                override = self.overrides.get(entity_id)
                pause = self.pauses.get(entity_id)
                # Drop what has expired before resolving, so a stale pause or
                # override never masks the schedule and the stored copy stays
                # truthful for the sensor and the card.
                if override and not override_is_operational(program, override, now):
                    clear_manual_override(self.overrides, entity_id)
                    override = None
                    await self.async_save()
                if pause and not pause_is_active(pause, now):
                    self.pauses.pop(entity_id, None)
                    pause = None
                    await self.async_save()
                # Precedence: explicit manual override, then vacation pause,
                # then the weekly program.
                target_kind, target = effective_target(program, override, pause, now)
                mode = program.get("hvac_mode")
                mixed_targets = has_mixed_target_shapes(program["slots"])
                if mixed_targets and mode is None:
                    self.pending.discard(entity_id)
                    self.applied_slot.pop(entity_id, None)
                    self._set_error(
                        entity_id,
                        "mixed_slots_mode_required",
                        "A program with single and range slots needs hvac_mode for its single-target slots",
                    )
                    continue
                if mode == "heat_cool" and program.get("away_temperature") is not None:
                    self.pending.discard(entity_id)
                    self.applied_slot.pop(entity_id, None)
                    self._set_error(
                        entity_id,
                        "heat_cool_unsupported",
                        "A single target cannot be applied while heat_cool is active; both target temperatures are required",
                    )
                    continue
                if target_kind is None and mode is None:
                    self.applied_slot[entity_id] = None
                    self.pending.discard(entity_id)
                    self.errors[entity_id] = None
                    self._last_logged_error.pop(entity_id, None)
                    continue
                # The applied key covers the mode too: a manual mode or target
                # change still stands until the next slot boundary.
                # Override targets can change without changing their kind;
                # include the exact validated target so each edit is applied.
                target_mode = mode
                if mixed_targets and mode != "off" and isinstance(target, tuple):
                    # A dual slot in a mixed program temporarily runs in
                    # heat_cool; mode is restored for the scalar slots.
                    target_mode = "heat_cool"
                apply_key = program_apply_key(target_mode, target_kind, target)
                if entity_id not in self.pending and self.applied_slot.get(entity_id, object()) == apply_key:
                    continue
                state = self.hass.states.get(entity_id)
                if state is None or state.state in ("unavailable", "unknown"):
                    self.pending.add(entity_id)
                    self._set_error(entity_id, "entity_unavailable", "Climate entity is unavailable; target is pending")
                    continue
                try:
                    step_override = None
                    if (
                        mode is None
                        and program.get("away_temperature") is not None
                        and state.state == "heat_cool"
                    ):
                        raise ScheduleError(
                            "The outside-schedule target is a single temperature and cannot be used with heat_cool",
                            "heat_cool_unsupported",
                        )
                    if target_mode is not None:
                        _validate_hvac_mode(state, target_mode)
                    if target is not None and target_mode != "off":
                        step_override = validate_override_step(override.get("step")) if target_kind == "__manual_override__" and override else None
                        if isinstance(target, tuple):
                            # Overrides and pauses are always single floats, so a
                            # pair can only come from a dual slot; it has no
                            # step override to apply.
                            step_override = None
                            _validate_dual_target(state, target[0], target[1], _effective_mode(state, target_mode))
                        else:
                            _validate_climate_target(state, [target], target_mode, step_override)
                except (ScheduleError, HomeAssistantError) as err:
                    # A permanent validation failure is retried on config/state change,
                    # but not on every minute tick. ScheduleError is raised by the
                    # pure validators (limits, step, mode/slot pairing); catching only
                    # HomeAssistantError here would abort the whole evaluation for
                    # every later entity in the loop.
                    self.pending.discard(entity_id)
                    self.applied_slot[entity_id] = apply_key
                    self._set_error(entity_id, getattr(err, "code", None) or "entity_validation_failed", str(err), log=True)
                    continue
                try:
                    if target_mode is not None and state.state != target_mode:
                        await self.hass.services.async_call("climate", "set_hvac_mode", {
                            "entity_id": entity_id, "hvac_mode": target_mode,
                        }, blocking=True)
                    if target is not None and target_mode != "off":
                        if isinstance(target, tuple):
                            low, high = target
                            # A dual pair never carries a step override: those
                            # belong to single-target overrides only.
                            if dual_needs_update(state.attributes.get("target_temp_low"), state.attributes.get("target_temp_high"), low, high, _step(state)):
                                await self.hass.services.async_call("climate", "set_temperature", {
                                    "entity_id": entity_id, "target_temp_low": low, "target_temp_high": high,
                                }, blocking=True)
                        else:
                            current = state.attributes.get("temperature")
                            comparison_step = step_override if step_override is not None else _step(state)
                            if target_needs_update(current, target, comparison_step):
                                await self.hass.services.async_call("climate", "set_temperature", {
                                    "entity_id": entity_id, "temperature": target,
                                }, blocking=True)
                    self.applied_slot[entity_id] = apply_key
                    self.pending.discard(entity_id)
                    self.errors[entity_id] = None
                    self._last_logged_error.pop(entity_id, None)
                except Exception as err:
                    # A service call may fail transiently. Keep it pending for the
                    # minute tick/availability event; suppress identical log spam.
                    self.pending.add(entity_id)
                    self._set_error(entity_id, "service_call_failed", str(err) or "Climate service call failed; target is pending", log=True)
            self._update_sensor()

    async def async_manual_override(self, entity_id: str, target: Any, duration: Any, step: Any = None) -> None:
        async with self._evaluation_lock:
            program = self.programs.get(entity_id)
            if not program or not program["enabled"]:
                raise ScheduleValidationError("No enabled schedule exists for this climate entity", code="no_program")
            state = self.hass.states.get(entity_id)
            try:
                step_override = validate_override_step(step)
                if state is None or state.state in ("unavailable", "unknown"):
                    raise ScheduleError("Climate entity is unavailable", "entity_unavailable")
                _validate_climate_target(state, [target], program.get("hvac_mode"), step_override)
                now = dt_util.now()
                expiry = manual_override_expiry(program, now, duration)
            except (ScheduleError, HomeAssistantError) as err:
                raise ScheduleValidationError(str(err), code=getattr(err, "code", "entity_validation_failed"), context=getattr(err, "context", {})) from err
            old = self.overrides.get(entity_id)
            self.overrides[entity_id] = {"target": float(target), "expires_at": expiry.isoformat(), **({"step": step_override} if step_override is not None else {})}
            try:
                await self.async_save()
            except BaseException:
                if old is None:
                    self.overrides.pop(entity_id, None)
                else:
                    self.overrides[entity_id] = old
                raise
        await self.async_evaluate(entity_id)

    async def async_set_pause(self, entity_id: str, target: Any, duration: Any) -> None:
        """Hold one target for a fixed number of days, then resume the program."""
        async with self._evaluation_lock:
            program = self.programs.get(entity_id)
            if not program or not program["enabled"]:
                raise ScheduleValidationError("No enabled schedule exists for this climate entity", code="no_program")
            state = self.hass.states.get(entity_id)
            try:
                if program.get("hvac_mode") == "off":
                    raise ScheduleError("A pause is unavailable when the program sets HVAC off", "pause_hvac_off")
                if state is None or state.state in ("unavailable", "unknown"):
                    raise ScheduleError("Climate entity is unavailable", "entity_unavailable")
                _validate_climate_target(state, [target], program.get("hvac_mode"))
                now = dt_util.now()
                until = pause_expiry(now, duration)
            except (ScheduleError, HomeAssistantError) as err:
                raise ScheduleValidationError(str(err), code=getattr(err, "code", "entity_validation_failed"), context=getattr(err, "context", {})) from err
            old_pause, old_override = self.pauses.get(entity_id), self.overrides.get(entity_id)
            self.pauses[entity_id] = {"target": float(target), "until": until.isoformat()}
            # A pause replaces a temporary override: both are user targets, and
            # keeping the override would hide the pause until it expired.
            clear_manual_override(self.overrides, entity_id)
            try:
                await self.async_save()
            except BaseException:
                if old_pause is None:
                    self.pauses.pop(entity_id, None)
                else:
                    self.pauses[entity_id] = old_pause
                if old_override is not None:
                    self.overrides[entity_id] = old_override
                raise
        await self.async_evaluate(entity_id)

    async def async_resume_schedule(self, entity_id: str) -> None:
        """Clear the manual override and the pause, then evaluate immediately."""
        async with self._evaluation_lock:
            old_override = clear_manual_override(self.overrides, entity_id)
            old_pause = self.pauses.pop(entity_id, None)
            if old_override is not None or old_pause is not None:
                try:
                    await self.async_save()
                except BaseException:
                    if old_override is not None:
                        self.overrides[entity_id] = old_override
                    if old_pause is not None:
                        self.pauses[entity_id] = old_pause
                    self._update_sensor()
                    raise
        await self.async_evaluate(entity_id)

    async def async_state_changed(self, event: Any) -> None:
        entity_id = event.data.get("entity_id")
        # The tracker is already scoped to programmed entities, but keep the
        # check before the lock so a stray event never waits behind evaluation.
        if entity_id not in self.programs:
            return
        old, new = event.data.get("old_state"), event.data.get("new_state")
        if not new:
            # An entity removed and re-added at runtime may have lost its
            # target while the applied-slot cache survived. Clearing the cache
            # makes the next tick reapply the program. This runs under the same
            # lock every other mutation takes.
            async with self._evaluation_lock:
                self.applied_slot.pop(entity_id, None)
                self.pending.discard(entity_id)
            return
        retry = False
        config_retry = False
        async with self._evaluation_lock:
            program = self.programs.get(entity_id)
            if not program:
                return
            now = dt_util.now()
            override_active = override_is_operational(program, self.overrides.get(entity_id), now)
            has_target = effective_target(
                program, self.overrides.get(entity_id), self.pauses.get(entity_id), now
            )[0] is not None
            active = program["enabled"] and (has_target or program.get("hvac_mode") is not None or override_active)
            old_state = old.state if old else None
            action = availability_action(program["enabled"], active, old_state, new.state)
            if action == "pending":
                self.pending.add(entity_id)
                self._set_error(entity_id, "entity_unavailable", "Climate entity is unavailable; target is pending")
                self._update_sensor()
            elif action == "retry":
                # A restore during an active slot is actionable even if no prior
                # event/tick managed to mark the entity pending.
                self.pending.add(entity_id)
                retry = True
            config_changed = entity_config_changed(
                old.attributes if old is not None else None,
                new.attributes,
                old.state if old is not None else None,
                new.state,
            )
            validation_blocked = bool(self.errors.get(entity_id)) and entity_id not in self.pending
            if config_changed and validation_blocked:
                self.applied_slot.pop(entity_id, None)
                self._last_logged_error.pop(entity_id, None)
                config_retry = True
        if retry or config_retry:
            await self.async_evaluate(entity_id)


# Home Assistant treats ``target_temperature_step`` as optional: entities
# without one omit the attribute. The card falls back to 0.5 in that case, so
# validation uses the same grid instead of rejecting every target.
DEFAULT_TARGET_TEMPERATURE_STEP = 0.5


def _step(state: Any) -> float:
    try:
        minimum, maximum = float(state.attributes["min_temp"]), float(state.attributes["max_temp"])
        raw_step = state.attributes.get("target_temp_step")
        if raw_step in (None, "", "unknown", "unavailable"):
            step = DEFAULT_TARGET_TEMPERATURE_STEP
        else:
            step = float(raw_step)
    except OverflowError as err:
        raise HomeAssistantError("Climate temperature range or step is invalid") from err
    except (KeyError, TypeError, ValueError) as err:
        raise HomeAssistantError("Climate temperature range or step is unavailable") from err
    if not all(math.isfinite(v) for v in (step, minimum, maximum)) or step <= 0 or minimum >= maximum:
        raise HomeAssistantError("Climate temperature range or step is invalid")
    return step


def _validate_hvac_mode(state: Any, mode: str) -> None:
    """Reject a program mode the entity does not expose, with a machine code."""
    modes = state.attributes.get("hvac_modes")
    if isinstance(modes, list) and modes and mode not in modes:
        raise ScheduleError(
            f"HVAC mode {mode} is not available for this climate entity",
            "unsupported_hvac_mode", mode=mode,
        )


def _effective_mode(state: Any, mode: Any) -> Any:
    """The mode the program will actually run: its own, or the entity's current one."""
    return mode if mode is not None else state.state


def _validate_program_shape(program: dict[str, Any]) -> None:
    """Check target-shape rules that do not depend on a live climate state."""
    mode = program.get("hvac_mode")
    if has_mixed_target_shapes(program["slots"]) and mode is None:
        raise ScheduleError(
            "A program with single and range slots needs hvac_mode for its single-target slots",
            "mixed_slots_mode_required",
        )
    if mode == "heat_cool" and program.get("away_temperature") is not None:
        raise ScheduleError(
            "The outside-schedule target is a single temperature and cannot be used with heat_cool",
            "heat_cool_unsupported",
        )


def _validate_program(state: Any, program: dict[str, Any]) -> None:
    """Validate the program's mode and targets against the entity.

    In a mixed program, hvac_mode controls scalar slots while range slots
    temporarily use heat_cool; otherwise the configured/current mode applies
    uniformly. Mode/shape mismatches are rejected on save, not at a boundary.
    """
    _validate_program_shape(program)
    mode = program.get("hvac_mode")
    mixed_targets = has_mixed_target_shapes(program["slots"])
    if mode is not None:
        _validate_hvac_mode(state, mode)
    if mode == "off":
        return
    if mixed_targets:
        # In mixed programs hvac_mode is the scalar-slot mode; range slots
        # temporarily switch to heat_cool and return to that mode afterward.
        _validate_hvac_mode(state, "heat_cool")
    for slot in program["slots"]:
        if slot_is_dual(slot):
            effective_mode = "heat_cool" if mixed_targets else _effective_mode(state, mode)
            _validate_dual_target(state, slot["target_temp_low"], slot["target_temp_high"], effective_mode)
        else:
            _validate_climate_target(state, [slot["temperature"]], mode)
    away = program.get("away_temperature")
    if away is not None:
        _validate_climate_target(state, [away], mode)


def _validate_dual_target(state: Any, low: Any, high: Any, effective_mode: Any) -> None:
    """Grid-check a heat_cool pair; any single-temperature mode is rejected."""
    if effective_mode != "heat_cool":
        raise ScheduleError(
            "A slot with two target temperatures needs heat_cool: set the program mode to heat_cool or use one temperature",
            "dual_slot_unsupported", mode=effective_mode,
        )
    native_step = _step(state)
    validate_dual_target(low, high, state.attributes["min_temp"], state.attributes["max_temp"], native_step)


def _validate_climate_target(state: Any, temperatures: list[Any], mode: Any = None, step_override: float | None = None) -> None:
    """Validate the target grid against the entity; pure errors keep their code."""
    validate_single_target_mode(mode if mode is not None else state.state, None if mode is not None else state.attributes.get("hvac_mode"))
    native_step = _step(state) if step_override is None else None
    for target in temperatures:
        if step_override is None:
            validate_target(target, state.attributes["min_temp"], state.attributes["max_temp"], native_step)
        else:
            validate_manual_override_target(target, state.attributes["min_temp"], state.attributes["max_temp"], native_step, step_override)
