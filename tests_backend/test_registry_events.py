"""Entity registry events: a rename follows the program, a removal drops it.

Programs are keyed by entity id, so the registry is the only place that knows an
id changed. Without these tests a rename silently orphans the schedule and a
deleted entity leaves a program nobody can run.
"""

from __future__ import annotations

import unittest
from types import SimpleNamespace
from unittest import mock

from ha_test_support import FakeEntityRegistry, FakeHass, FakeState, FakeStore, integration_submodule

runtime = integration_submodule("scheduler")

OLD = "climate.living_room"
NEW = "climate.soggiorno"
KITCHEN = "climate.kitchen"


def program(*, enabled=True, slot_id="morning", start="09:00", end="10:00"):
    return {
        "enabled": enabled,
        "slots": [{"id": slot_id, "days": [1], "start": start, "end": end, "temperature": 21.0}],
        "away_temperature": None,
        "hvac_mode": "heat",
    }


class RegistryEventTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        # A real Home Assistant reads its registry from hass.data; the fake hass
        # carries it on the attribute the stub module exposes, so both
        # environments answer the same lookup.
        self._registry = mock.patch.object(runtime.er, "async_get", lambda hass: hass.entity_registry)
        self._registry.start()
        self.addCleanup(self._registry.stop)

    def build(self, *, programs, states=None, registered=None):
        hass = FakeHass(states or {})
        hass.entity_registry = FakeEntityRegistry(tuple(registered if registered is not None else programs))
        scheduler = runtime.Scheduler(hass, FakeStore())
        scheduler.programs = dict(programs)
        self.synced = 0

        def on_programs_changed():
            self.synced += 1

        scheduler.on_programs_changed = on_programs_changed
        return scheduler, hass

    @staticmethod
    def event(**data):
        return SimpleNamespace(data=data)

    async def test_a_rename_moves_the_program_and_its_user_state(self):
        state = FakeState("heat", temperature=20, min_temp=7, max_temp=30, target_temp_step=0.5)
        scheduler, hass = self.build(
            programs={OLD: program()},
            states={NEW: state, OLD: state},
            registered=(OLD, NEW),
        )
        scheduler.overrides[OLD] = {"target": 22.0, "expires_at": "2026-01-05T10:30:00+00:00"}
        scheduler.pauses[OLD] = {"target": 18.0, "until": "2026-01-06T09:30:00+00:00"}

        await scheduler.async_registry_updated(
            self.event(action="update", entity_id=NEW, old_entity_id=OLD)
        )

        self.assertEqual(set(scheduler.programs), {NEW}, "the program follows the new id")
        self.assertNotIn(OLD, scheduler.overrides)
        self.assertEqual(scheduler.overrides[NEW]["target"], 22.0, "an override is not lost on rename")
        self.assertNotIn(OLD, scheduler.pauses)
        self.assertEqual(scheduler.pauses[NEW]["target"], 18.0, "a pause is not lost on rename")
        self.assertIn(NEW, scheduler.store.data["programs"], "the rename is persisted")
        self.assertEqual(self.synced, 1, "the sensor platform is asked to resync")
        self.assertEqual(
            hass.services.calls,
            [("climate", "set_temperature", {"entity_id": NEW, "temperature": 22.0})],
            "the moved override is applied to the renamed entity right away",
        )

    async def test_a_rename_moves_the_pending_marker_and_the_applied_slot(self):
        # A disabled program is not evaluated, so the moved runtime state is
        # exactly what the handler left behind.
        scheduler, _hass = self.build(programs={OLD: program(enabled=False)}, registered=(NEW,))
        scheduler.pending.add(OLD)
        scheduler.applied_slot[OLD] = "heat|morning"
        scheduler.errors[OLD] = {"code": "entity_unavailable", "context": {}, "message": "pending"}

        await scheduler.async_registry_updated(
            self.event(action="update", entity_id=NEW, old_entity_id=OLD)
        )

        self.assertEqual(scheduler.pending, {NEW})
        self.assertEqual(scheduler.applied_slot, {NEW: "heat|morning"})
        self.assertEqual(scheduler.errors[NEW]["code"], "entity_unavailable")
        self.assertNotIn(OLD, scheduler.errors)

    async def test_a_removed_entity_takes_its_program_with_it(self):
        scheduler, _hass = self.build(programs={OLD: program(), KITCHEN: program()}, registered=(KITCHEN,))

        await scheduler.async_registry_updated(self.event(action="remove", entity_id=OLD))

        self.assertEqual(set(scheduler.programs), {KITCHEN}, "the orphan program is gone")
        self.assertNotIn(OLD, scheduler.store.data["programs"], "the removal is persisted")
        self.assertEqual(self.synced, 1, "the sensor of the removed program is dropped")

    async def test_a_removal_is_ignored_while_the_entity_is_still_registered(self):
        # An integration reload removes and re-creates the same entity ids: the
        # schedule must survive that.
        scheduler, _hass = self.build(programs={OLD: program()}, registered=(OLD,))

        await scheduler.async_registry_updated(self.event(action="remove", entity_id=OLD))

        self.assertEqual(set(scheduler.programs), {OLD})
        self.assertEqual(self.synced, 0)

    async def test_unrelated_registry_events_change_nothing(self):
        scheduler, _hass = self.build(programs={OLD: program()}, registered=(OLD, KITCHEN))

        for data in (
            {"action": "create", "entity_id": KITCHEN},
            {"action": "update", "entity_id": OLD, "old_entity_id": OLD},
            {"action": "update", "entity_id": KITCHEN, "old_entity_id": "climate.hall"},
            {"action": "update", "entity_id": OLD},
            {"action": "remove", "entity_id": KITCHEN},
        ):
            with self.subTest(data=data):
                await scheduler.async_registry_updated(self.event(**data))
                self.assertEqual(set(scheduler.programs), {OLD})
        self.assertEqual(self.synced, 0, "nothing was renamed or dropped")

    async def test_start_listens_for_registry_updates_and_stop_releases_them(self):
        scheduler, hass = self.build(programs={OLD: program()}, registered=(OLD, NEW))

        scheduler.start()
        self.assertEqual(
            [event for event, _ in hass.bus.listeners],
            ["entity_registry_updated"],
            "one registry listener, bound to the scheduler",
        )
        handler = hass.bus.listeners[0][1]
        handler(self.event(action="update", entity_id=NEW, old_entity_id=OLD))
        self.assertEqual(len(hass.tasks), 1, "the event is handled in its own task")

        scheduler.stop()
        self.assertEqual(hass.bus.listeners, [], "no listener survives an unload")


if __name__ == "__main__":
    unittest.main()
