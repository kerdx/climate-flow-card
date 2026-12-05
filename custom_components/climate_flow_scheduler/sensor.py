"""Diagnostic sensors: the integration's status, and one entity per program.

Home Assistant drops a state whose attributes exceed 16 KB, so publishing every
program from a single "Programs" sensor would lose the schedules of a large
installation without any visible error. Each program gets its own entity here,
and the card finds it through the ``climate_entity`` attribute. The status
sensor stays small: it carries the program count and the marker the card uses
to know the backend is loaded, even before an entity has a program.

Both sensors declare a ``translation_key``: Home Assistant translates the name
from ``entity.sensor.<key>.name``, and the frontend translates the state from
``entity.sensor.<key>.state``. Without it the card's own translations are wasted
and the states read "active", "idle" and "disabled" in every language.
"""

from __future__ import annotations

from typing import Any

from homeassistant.components.sensor import SensorEntity
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity import EntityCategory

from .const import DOMAIN


async def async_setup_entry(hass: HomeAssistant, entry: Any, async_add_entities: Any) -> None:
    scheduler = hass.data[DOMAIN][entry.entry_id]
    entities: dict[str, SchedulerSensor] = {}

    @callback
    def sync_programs() -> None:
        """Add a sensor for every new program and drop the ones that went away."""
        added = [
            SchedulerSensor(scheduler, entity_id)
            for entity_id in scheduler.programs
            if entity_id not in entities
        ]
        for sensor in added:
            entities[sensor.climate_entity] = sensor
        if added:
            async_add_entities(added)
        for entity_id, sensor in list(entities.items()):
            if entity_id in scheduler.programs:
                continue
            entities.pop(entity_id)
            # force_remove also drops the registry entry: without it Home
            # Assistant keeps a registered entity as restored/unavailable, so a
            # deleted program would leave a dead sensor (and a taken unique_id)
            # behind instead of freeing the entity.
            hass.async_create_task(sensor.async_remove(force_remove=True))

    status = SchedulerStatusSensor(scheduler)
    scheduler.status_sensor = status
    async_add_entities([status])
    scheduler.sensors = entities
    scheduler.on_programs_changed = sync_programs
    sync_programs()


class SchedulerStatusSensor(SensorEntity):
    """How many programs are stored, and proof that the integration is loaded."""

    _attr_unique_id = "climate_flow_scheduler_programs"
    _attr_translation_key = "programs"
    _attr_has_entity_name = True
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _attr_icon = "mdi:calendar-clock"
    _attr_should_poll = False

    def __init__(self, scheduler: Any) -> None:
        self.scheduler = scheduler

    @property
    def native_value(self) -> int:
        """The number of saved programs, whatever their entities are doing."""
        return len(self.scheduler.programs)

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        """Only the marker: the programs themselves live in their own states."""
        return {"scheduler_domain": DOMAIN}


class SchedulerSensor(SensorEntity):
    """The weekly program of one climate entity."""

    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _attr_icon = "mdi:calendar-clock"
    _attr_should_poll = False
    # The name stays dynamic (it names the climate entity), the state does not:
    # "active", "idle" and "disabled" are translated through this key.
    _attr_translation_key = "program"

    def __init__(self, scheduler: Any, climate_entity: str) -> None:
        self.scheduler = scheduler
        self.climate_entity = climate_entity
        self._attr_unique_id = f"climate_flow_scheduler_{climate_entity}"

    @property
    def name(self) -> str:
        """Name the sensor after the climate entity it describes."""
        state = self.scheduler.hass.states.get(self.climate_entity)
        label = getattr(state, "name", None) or self.climate_entity
        return f"{label} schedule"

    @property
    def native_value(self) -> str | None:
        """What the program is doing now: active, idle, or disabled."""
        return self.scheduler.program_value(self.climate_entity)

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        """The whole program of this entity, and nothing of the others."""
        return self.scheduler.program_state(self.climate_entity) or {
            "scheduler_domain": DOMAIN,
            "climate_entity": self.climate_entity,
        }
