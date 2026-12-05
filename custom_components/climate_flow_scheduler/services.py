"""The integration services: schemas, handlers, registration.

Services are registered by the config entry, not by ``async_setup``: their
handlers close over the :class:`.scheduler.Scheduler` instance that owns the
programs, and a reload must bind them to the new instance.
"""

from __future__ import annotations

from typing import Any

import voluptuous as vol
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.helpers import config_validation as cv

from .const import DOMAIN
from .scheduler import Scheduler, ScheduleValidationError

# Registered by the config entry and removed again on unload, so a reload
# never leaves a handler bound to the previous scheduler instance.
SERVICE_NAMES = (
    "save_program",
    "set_enabled",
    "delete_program",
    "set_manual_override",
    "set_pause",
    "resume_program",
)


def _strict_bool(value: Any) -> bool:
    if not isinstance(value, bool):
        raise vol.Invalid("enabled must be boolean")
    return value


async def async_register_services(hass: HomeAssistant, scheduler: Scheduler) -> None:
    """Register every service against this scheduler instance."""
    schema_entity = vol.All(cv.entity_id, vol.Match(r"^climate\."))
    set_program_schema = vol.Schema({
        vol.Required("climate_entity"): schema_entity,
        vol.Required("enabled"): _strict_bool,
        vol.Required("slots"): list,
        vol.Optional("away_temperature"): vol.Any(None, int, float),
        vol.Optional("hvac_mode"): vol.Any(None, str),
    })
    enabled_schema = vol.Schema({vol.Required("climate_entity"): schema_entity, vol.Required("enabled"): _strict_bool})
    delete_schema = vol.Schema({vol.Required("climate_entity"): schema_entity})
    override_schema = vol.Schema({vol.Required("climate_entity"): schema_entity,
        vol.Required("temperature"): vol.Any(int, float),
        vol.Optional("step"): vol.Any(None, int, float),
        vol.Required("duration"): vol.In(["30m", "1h", "2h", "next_change"])})
    pause_schema = vol.Schema({vol.Required("climate_entity"): schema_entity,
        vol.Required("temperature"): vol.Any(int, float),
        vol.Required("duration"): vol.In(["1d", "3d", "7d", "14d", "30d"])})

    async def manual_override(call: ServiceCall) -> None:
        try:
            await scheduler.async_manual_override(call.data["climate_entity"], call.data["temperature"], call.data["duration"], call.data.get("step"))
        except ScheduleValidationError as err:
            await scheduler.async_report_error(call.data["climate_entity"], err)
            raise

    async def pause_program(call: ServiceCall) -> None:
        try:
            await scheduler.async_set_pause(call.data["climate_entity"], call.data["temperature"], call.data["duration"])
        except ScheduleValidationError as err:
            await scheduler.async_report_error(call.data["climate_entity"], err)
            raise

    async def resume(call: ServiceCall) -> None:
        await scheduler.async_resume_schedule(call.data["climate_entity"])

    async def save(call: ServiceCall) -> None:
        try:
            await scheduler.async_set_program(call.data["climate_entity"], call.data["enabled"], call.data["slots"], call.data.get("away_temperature"), call.data.get("hvac_mode"))
        except ScheduleValidationError as err:
            entity = call.data.get("climate_entity")
            if entity:
                await scheduler.async_report_error(entity, err)
            # Keep the original exception: its translation metadata is what
            # lets Home Assistant localize the service error.
            raise

    async def enable(call: ServiceCall) -> None:
        try:
            await scheduler.async_enable(call.data["climate_entity"], call.data["enabled"])
        except ScheduleValidationError as err:
            await scheduler.async_report_error(call.data["climate_entity"], err)
            raise

    async def delete(call: ServiceCall) -> None:
        await scheduler.async_delete(call.data["climate_entity"])

    for name, handler, schema in (("save_program", save, set_program_schema), ("set_enabled", enable, enabled_schema), ("delete_program", delete, delete_schema), ("set_manual_override", manual_override, override_schema), ("set_pause", pause_program, pause_schema), ("resume_program", resume, delete_schema)):
        if not hass.services.has_service(DOMAIN, name):
            hass.services.async_register(DOMAIN, name, handler, schema=schema)


async def async_unregister_services(hass: HomeAssistant) -> None:
    """Remove every service this integration registered."""
    for name in SERVICE_NAMES:
        if hass.services.has_service(DOMAIN, name):
            hass.services.async_remove(DOMAIN, name)
