"""Independent weekly scheduler for Home Assistant climate entities.

This module owns the integration lifecycle only: the static card asset, the
config entry, the stored data and the minute tick. The runtime lives in
:mod:`.scheduler`, the calibration-free validation in :mod:`.schedule`, and the
service schemas in :mod:`.services`.
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

from homeassistant.components.frontend import add_extra_js_url
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.event import async_track_time_change
from homeassistant.helpers.storage import Store

from .const import CONFIG_ENTRY_VERSION, DOMAIN, FRONTEND_URL, PLATFORMS, STORAGE_KEY, STORE_VERSION
from .scheduler import Scheduler, ScheduleValidationError
from .services import async_register_services, async_unregister_services

__all__ = ["CONFIG_SCHEMA", "ScheduleValidationError", "Scheduler", "async_migrate_entry"]

_LOGGER = logging.getLogger(__name__)

# The integration is configured only through its config entry and services:
# hassfest expects one of the canonical empty schemas here. Home Assistant
# calls CONFIG_SCHEMA with the full configuration container, so the
# cv.empty_config_schema factory must be invoked with the domain; assigning
# the factory itself would make setup receive a function instead of the
# configuration mapping and abort before the static path is registered.
CONFIG_SCHEMA = cv.empty_config_schema(DOMAIN)


async def async_migrate_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Migrate a saved config entry version without changing its title or data."""
    if entry.version > CONFIG_ENTRY_VERSION:
        _LOGGER.error(
            "Config entry for Climate Flow Scheduler was saved by a newer version; update the integration"
        )
        return False
    if entry.version != CONFIG_ENTRY_VERSION:
        hass.config_entries.async_update_entry(
            entry,
            version=CONFIG_ENTRY_VERSION,
        )
    return True


async def async_setup(hass: HomeAssistant, config: dict[str, Any]) -> bool:
    hass.data.setdefault(DOMAIN, {})
    www_path = Path(__file__).parent / "www"
    await hass.http.async_register_static_paths([
        StaticPathConfig("/climate_flow_scheduler", str(www_path), cache_headers=False)
    ])
    # Load the card as soon as the integration is loaded, not at the end of the
    # config entry setup: the dashboard resource must not depend on the
    # scheduler, sensor and services wiring, and it must survive an entry
    # reload (a reload does not re-run async_setup, so removing the URL on
    # unload would hide the card until the next Home Assistant restart).
    add_extra_js_url(hass, FRONTEND_URL)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: Any) -> bool:
    store = Store(hass, STORE_VERSION, STORAGE_KEY)
    scheduler = Scheduler(hass, store)
    await scheduler.async_load()
    hass.data[DOMAIN][entry.entry_id] = scheduler
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    await async_register_services(hass, scheduler)
    scheduler.refresh = async_track_time_change(
        hass,
        lambda _: hass.async_create_task(scheduler.async_evaluate()),
        second=0,
    )
    scheduler.refresh_state_tracking()
    await scheduler.async_evaluate()
    return True


async def async_unload_entry(hass: HomeAssistant, entry: Any) -> bool:
    scheduler: Scheduler = hass.data[DOMAIN][entry.entry_id]
    if not await hass.config_entries.async_unload_platforms(entry, PLATFORMS):
        return False
    scheduler.stop()
    await async_unregister_services(hass)
    hass.data[DOMAIN].pop(entry.entry_id, None)
    return True


async def async_remove_entry(hass: HomeAssistant, entry: Any) -> None:
    """Drop the persisted schedules when the integration is removed for good.

    Deleting the entry left the programs and the pauses in ``.storage`` behind:
    reinstalling the integration would silently resurrect a schedule the user
    thought they had removed.
    """
    await Store(hass, STORE_VERSION, STORAGE_KEY).async_remove()
