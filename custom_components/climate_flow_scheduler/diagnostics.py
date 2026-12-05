"""Diagnostics support: everything needed to explain a program that did not run."""

from __future__ import annotations

from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant

from .const import DOMAIN, STORAGE_VERSION, VERSION


async def async_get_config_entry_diagnostics(hass: HomeAssistant, entry: ConfigEntry) -> dict[str, Any]:
    """Return the stored programs, the runtime caches, and the live entity state.

    The scheduler keeps most of its decisions in memory (what was applied, what
    is pending, the last error per entity). Without them a report can only say
    "it did not switch", so they are part of the download.
    """
    scheduler = hass.data.get(DOMAIN, {}).get(entry.entry_id)
    if scheduler is None:
        return {"loaded": False, "version": VERSION, "storage_version": STORAGE_VERSION}
    entities: dict[str, Any] = {}
    for entity_id in scheduler.programs:
        state = hass.states.get(entity_id)
        entities[entity_id] = {
            "state": state.state if state is not None else None,
            "attributes": {
                key: state.attributes.get(key)
                for key in ("min_temp", "max_temp", "target_temp_step", "temperature", "target_temp_low", "target_temp_high", "hvac_modes")
            } if state is not None else {},
        }
    return {
        "loaded": True,
        "version": VERSION,
        "storage_version": STORAGE_VERSION,
        "programs": scheduler.programs,
        "overrides": scheduler.overrides,
        "pauses": scheduler.pauses,
        "errors": scheduler.errors,
        "pending": sorted(scheduler.pending),
        "applied_slots": dict(scheduler.applied_slot),
        "entities": entities,
    }
