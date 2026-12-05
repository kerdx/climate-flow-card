"""Sensor platform: one entity per program, and the size ceiling it avoids.

Home Assistant drops a state whose attributes exceed 16 KB, so the payload of a
program must never share a state with the others. These tests pin both halves:
each program gets its own entity, and a maximum-size schedule stays well below
the ceiling that a single "Programs" sensor used to hit.
"""

from __future__ import annotations

import json
import unittest
from datetime import datetime
from types import SimpleNamespace

from ha_test_support import CLOCK, FakeHass, FakeState, FakeStore, integration_submodule

runtime = integration_submodule("scheduler")
sensor_module = integration_submodule("sensor")
const = integration_submodule("const")

CLIMATE = "climate.living_room"
KITCHEN = "climate.kitchen"
ENTRY_ID = "entry"
# homeassistant.const.MAX_STATE_ATTRS_BYTES: a larger state is not published.
CEILING = 16384


def program(slot_count=1, *, enabled=True):
    """A program with ``slot_count`` non-overlapping 20-minute Monday slots."""
    slots = []
    for index in range(slot_count):
        start = index * 20
        slots.append({
            "id": f"slot-{index}",
            "days": [1],
            "start": f"{start // 60:02d}:{start % 60:02d}",
            "end": f"{(start + 20) // 60:02d}:{(start + 20) % 60:02d}",
            "temperature": 20.0,
        })
    return {"enabled": enabled, "slots": slots, "away_temperature": None, "hvac_mode": "heat"}


class _PlatformHass(FakeHass):
    """FakeHass plus the two attributes the sensor platform touches."""

    def __init__(self, states=None):
        super().__init__(states or {})
        self.data = {}
        self.tasks = []

    def async_create_task(self, coro):
        # The fake hass runs no entities: close the coroutine instead of
        # leaving an un-awaited warning behind. The platform still drops the
        # entity from its own mapping, which is what these tests assert.
        coro.close()
        self.tasks.append(coro)


def build_hass(*entities):
    states = {entity_id: FakeState("heat", min_temp=7, max_temp=30, target_temp_step=0.5) for entity_id in entities}
    hass = _PlatformHass(states)
    hass.data[const.DOMAIN] = {}
    return hass


class SensorPlatformTests(unittest.IsolatedAsyncioTestCase):
    async def setup_platform(self, hass, scheduler):
        added = []
        self.writes = []

        def async_add_entities(entities):
            for entity in entities:
                # The fake platform attaches no hass, so a write cannot reach a
                # state machine: record which entity was repainted instead.
                entity.async_write_ha_state = lambda entity=entity: self.writes.append(
                    getattr(entity, "climate_entity", "status")
                )
            added.extend(entities)

        hass.data[const.DOMAIN][ENTRY_ID] = scheduler
        await sensor_module.async_setup_entry(hass, SimpleNamespace(entry_id=ENTRY_ID), async_add_entities)
        return added

    @staticmethod
    def program_sensors(added):
        """Only the per-program entities; the status sensor is tested apart."""
        return [entity for entity in added if isinstance(entity, sensor_module.SchedulerSensor)]

    async def test_every_program_gets_its_own_sensor(self):
        hass = build_hass(CLIMATE, KITCHEN)
        scheduler = runtime.Scheduler(hass, FakeStore())
        scheduler.programs = {CLIMATE: program(), KITCHEN: program()}
        added = await self.setup_platform(hass, scheduler)
        sensors = self.program_sensors(added)
        self.assertEqual(
            sorted(sensor.climate_entity for sensor in sensors),
            [KITCHEN, CLIMATE],
            "one entity per program, not one for all of them",
        )
        attributes = sensors[0].extra_state_attributes
        self.assertEqual(attributes["scheduler_domain"], const.DOMAIN)
        self.assertIn(attributes["climate_entity"], (CLIMATE, KITCHEN))
        self.assertIn("slots", attributes)
        self.assertNotIn("programs", attributes, "no state carries every program")

    async def test_saving_a_program_adds_its_sensor_and_deleting_it_drops_it(self):
        """The real service paths must keep the platform in step with the store."""
        hass = build_hass(CLIMATE, KITCHEN)
        scheduler = runtime.Scheduler(hass, FakeStore())
        added = await self.setup_platform(hass, scheduler)
        self.assertEqual(self.program_sensors(added), [], "no program, no entity")

        await scheduler.async_set_program(CLIMATE, True, program()["slots"], None, "heat")
        self.assertEqual([sensor.climate_entity for sensor in self.program_sensors(added)], [CLIMATE])
        self.assertEqual(set(scheduler.sensors), {CLIMATE}, "saving a program publishes it without a reload")

        await scheduler.async_set_program(KITCHEN, True, program()["slots"], None, "heat")
        self.assertEqual(len(self.program_sensors(added)), 2)

        await scheduler.async_delete(CLIMATE)
        self.assertEqual(set(scheduler.sensors), {KITCHEN}, "deleting a program drops its sensor")
        self.assertEqual(len(hass.tasks), 1, "the stale entity is removed, not left restored")

    async def test_the_status_sensor_reports_the_program_count(self):
        hass = build_hass(CLIMATE, KITCHEN)
        scheduler = runtime.Scheduler(hass, FakeStore())
        scheduler.programs = {CLIMATE: program()}
        added = await self.setup_platform(hass, scheduler)
        status = scheduler.status_sensor
        self.assertIsNotNone(status, "the integration publishes its presence")
        self.assertIn(status, added)
        self.assertEqual(status.native_value, 1)
        self.assertEqual(status.extra_state_attributes, {"scheduler_domain": const.DOMAIN})
        scheduler.programs[KITCHEN] = program()
        self.assertEqual(status.native_value, 2, "the count follows the stored programs")

    async def test_an_evaluation_repaints_what_it_observed(self):
        """A pass changes pending/errors and must publish them, not only a save."""
        hass = build_hass(CLIMATE)
        scheduler = runtime.Scheduler(hass, FakeStore())
        scheduler.programs = {CLIMATE: program()}
        await self.setup_platform(hass, scheduler)
        self.writes.clear()

        await scheduler.async_evaluate()

        self.assertIn(CLIMATE, self.writes, "the program sensor is repainted after a pass")
        self.assertIn("status", self.writes, "the status sensor is repainted too")

    async def test_publishing_repaints_only_the_named_program(self):
        hass = build_hass(CLIMATE, KITCHEN)
        scheduler = runtime.Scheduler(hass, FakeStore())
        scheduler.programs = {CLIMATE: program(), KITCHEN: program()}
        await self.setup_platform(hass, scheduler)

        class Recorder:
            def __init__(self):
                self.writes = 0

            def async_write_ha_state(self):
                self.writes += 1

        recorders = {entity_id: Recorder() for entity_id in (CLIMATE, KITCHEN)}
        status = Recorder()
        scheduler.sensors = recorders
        scheduler.status_sensor = status
        scheduler._update_sensor(CLIMATE)
        self.assertEqual([recorders[CLIMATE].writes, recorders[KITCHEN].writes], [1, 0])
        self.assertEqual(status.writes, 0, "one program's error does not repaint the count")
        scheduler._update_sensor()
        self.assertEqual([recorders[CLIMATE].writes, recorders[KITCHEN].writes], [2, 1])
        self.assertEqual(status.writes, 1, "a full pass repaints the status sensor too")

    async def test_a_maximum_schedule_stays_under_the_attribute_ceiling(self):
        """Four full-size programs: the old single sensor overflowed, each one does not."""
        hass = build_hass(*[f"climate.room_{index}" for index in range(4)])
        scheduler = runtime.Scheduler(hass, FakeStore())
        scheduler.programs = {f"climate.room_{index}": program(50) for index in range(4)}
        added = await self.setup_platform(hass, scheduler)

        payloads = {sensor.climate_entity: sensor.extra_state_attributes for sensor in self.program_sensors(added)}
        for entity_id, attributes in payloads.items():
            with self.subTest(entity=entity_id):
                self.assertLess(len(json.dumps(attributes)), CEILING)
        self.assertGreater(
            len(json.dumps(payloads)),
            CEILING,
            "one state for every program is exactly what the per-entity split avoids",
        )


class SensorStateTests(unittest.TestCase):
    def sensor_for(self, *, enabled=True, slots=None):
        hass = build_hass(CLIMATE)
        scheduler = runtime.Scheduler(hass, FakeStore())
        scheduler.programs = {CLIMATE: dict(program(), enabled=enabled, slots=slots or program()["slots"])}
        return scheduler, sensor_module.SchedulerSensor(scheduler, CLIMATE)

    def test_state_reports_what_the_program_is_doing(self):
        # CLOCK is Monday 09:30 UTC.
        active = [{"id": "morning", "days": [1], "start": "09:00", "end": "10:00", "temperature": 21.0}]
        idle = [{"id": "evening", "days": [1], "start": "18:00", "end": "19:00", "temperature": 21.0}]
        self.assertEqual(self.sensor_for(slots=active)[1].native_value, "active")
        self.assertEqual(self.sensor_for(slots=idle)[1].native_value, "idle")
        self.assertEqual(self.sensor_for(enabled=False, slots=active)[1].native_value, "disabled")

    def test_the_sensor_is_named_after_its_climate_entity(self):
        _, sensor = self.sensor_for()
        self.assertEqual(sensor.name, f"{CLIMATE} schedule")
        self.assertEqual(sensor._attr_unique_id, f"climate_flow_scheduler_{CLIMATE}")
        self.assertEqual(sensor._attr_icon, "mdi:calendar-clock")

    def test_attributes_follow_the_stored_program(self):
        scheduler, sensor = self.sensor_for()
        scheduler.errors[CLIMATE] = {"code": "entity_unavailable", "context": {}, "message": "pending"}
        attributes = sensor.extra_state_attributes
        self.assertEqual(attributes["enabled"], True)
        self.assertEqual(attributes["hvac_mode"], "heat")
        self.assertEqual(attributes["last_error"], {"code": "entity_unavailable", "context": {}, "message": "pending"})
        self.assertIsNone(attributes["manual_override"])
        self.assertIsNone(attributes["pause"])
        self.assertGreater(
            datetime.fromisoformat(attributes["next_change"]),
            CLOCK["now"],
            "the next change is a real future boundary",
        )


if __name__ == "__main__":
    unittest.main()
