"""Diagnostics: the payload a bug report is built from.

A schedule that "does not switch" is explained by what the scheduler kept in
memory, not by what it stored, so both halves are part of the download.
"""

from __future__ import annotations

import json
import unittest
from types import SimpleNamespace

from ha_test_support import FakeHass, FakeState, FakeStore, integration_submodule

runtime = integration_submodule("scheduler")
diagnostics = integration_submodule("diagnostics")
const = integration_submodule("const")

CLIMATE = "climate.living_room"
ENTRY_ID = "entry"


def program():
    return {
        "enabled": True,
        "slots": [{"id": "morning", "days": [1], "start": "09:00", "end": "10:00", "temperature": 21.0}],
        "away_temperature": None,
        "hvac_mode": "heat",
    }


class DiagnosticsTests(unittest.IsolatedAsyncioTestCase):
    async def test_a_missing_scheduler_is_reported_not_raised(self):
        hass = FakeHass({})
        hass.data = {const.DOMAIN: {}}
        payload = await diagnostics.async_get_config_entry_diagnostics(hass, SimpleNamespace(entry_id=ENTRY_ID))
        self.assertFalse(payload["loaded"])
        self.assertEqual(payload["version"], const.VERSION)
        json.dumps(payload)

    async def test_the_download_carries_programs_and_runtime_state(self):
        hass = FakeHass({
            CLIMATE: FakeState("heat", temperature=20, min_temp=7, max_temp=30, target_temp_step=0.5),
        })
        scheduler = runtime.Scheduler(hass, FakeStore())
        scheduler.programs = {CLIMATE: program()}
        scheduler.errors[CLIMATE] = {"code": "entity_unavailable", "context": {}, "message": "pending"}
        scheduler.pending.add(CLIMATE)
        scheduler.applied_slot[CLIMATE] = "heat|morning"
        hass.data = {const.DOMAIN: {ENTRY_ID: scheduler}}

        payload = await diagnostics.async_get_config_entry_diagnostics(hass, SimpleNamespace(entry_id=ENTRY_ID))

        self.assertTrue(payload["loaded"])
        self.assertEqual(payload["programs"], scheduler.programs)
        self.assertEqual(payload["errors"], scheduler.errors)
        self.assertEqual(payload["pending"], [CLIMATE])
        self.assertEqual(payload["applied_slots"], {CLIMATE: "heat|morning"})
        self.assertEqual(payload["entities"][CLIMATE]["state"], "heat")
        self.assertEqual(payload["entities"][CLIMATE]["attributes"]["temperature"], 20)
        self.assertEqual(payload["entities"][CLIMATE]["attributes"]["target_temp_step"], 0.5)
        # The download is JSON: a value that cannot be dumped would fail in HA.
        json.dumps(payload)


if __name__ == "__main__":
    unittest.main()
