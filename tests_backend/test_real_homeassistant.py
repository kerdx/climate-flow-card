"""Compatibility checks that run only with a real Home Assistant install.

The rest of the backend suite stubs Home Assistant so it can run in a bare
checkout. CI also runs this suite with ``homeassistant==2025.1.0`` installed:
then the integration imports the real package and the real keyed state tracker,
which is what catches API drift early.
"""

from __future__ import annotations

import importlib.util
import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

try:
    import homeassistant
except ImportError:  # pragma: no cover - a bare checkout skips this module
    homeassistant = None
else:
    # Another test module may have installed the duck-typed stubs under the
    # real package name, and `import homeassistant` then succeeds: the marker
    # is what distinguishes them, so the test order does not decide whether
    # this suite runs.
    if getattr(homeassistant, "__climate_flow_stub__", False):
        homeassistant = None
    else:
        # Only the absence of Home Assistant skips this module: if it is
        # installed but a module moved, the import error must fail loudly.
        from homeassistant.core import State
        from homeassistant.exceptions import HomeAssistantError


ROOT = Path(__file__).parents[1]
INTEGRATION_DIR = ROOT / "custom_components" / "climate_flow_scheduler"
MODULE_NAME = "climate_flow_scheduler_real_homeassistant"


class _FakeBus:
    """Records the global listener the real tracker registers."""

    def __init__(self) -> None:
        self.listeners: list[tuple[str, object, object]] = []

    def async_listen(self, event_type, action, event_filter=None):
        self.listeners.append((event_type, action, event_filter))
        return lambda: None


class _FakeHass:
    """Only the surface ``async_track_state_change_event`` touches."""

    def __init__(self) -> None:
        self.data: dict[str, object] = {}
        self.bus = _FakeBus()


def _load_integration():
    spec = importlib.util.spec_from_file_location(
        MODULE_NAME,
        INTEGRATION_DIR / "__init__.py",
        submodule_search_locations=[str(INTEGRATION_DIR)],
    )
    assert spec and spec.loader, "integration __init__.py must be loadable"
    module = importlib.util.module_from_spec(spec)
    sys.modules[MODULE_NAME] = module
    spec.loader.exec_module(module)
    return module


@unittest.skipIf(homeassistant is None, "homeassistant is not installed")
class RealHomeAssistantTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.integration = _load_integration()
        cls.runtime = sys.modules[f"{MODULE_NAME}.scheduler"]

    def test_integration_uses_the_real_home_assistant_error(self) -> None:
        self.assertTrue(issubclass(self.integration.ScheduleValidationError, HomeAssistantError))
        error = self.integration.ScheduleValidationError("bad target", code="invalid_target")
        self.assertIsInstance(error, HomeAssistantError)
        self.assertEqual(error.translation_domain, "climate_flow_scheduler")
        self.assertEqual(error.translation_key, "invalid_target")

    def test_target_step_falls_back_to_the_card_grid_with_real_states(self) -> None:
        without_step = State(
            "climate.living_room",
            "heat",
            {"min_temp": 7, "max_temp": 30},
        )
        self.assertEqual(self.runtime._step(without_step), 0.5)
        explicit_step = State(
            "climate.living_room",
            "heat",
            {"min_temp": 7, "max_temp": 30, "target_temp_step": 1},
        )
        self.assertEqual(self.runtime._step(explicit_step), 1.0)

    def test_real_tracker_is_scoped_to_programmed_entities(self) -> None:
        hass = _FakeHass()
        scheduler = self.integration.Scheduler(hass, store=None)
        scheduler.programs = {
            "climate.living_room": {"slots": []},
            "climate.bedroom": {"slots": []},
        }
        scheduler.refresh_state_tracking()

        self.assertEqual(len(hass.bus.listeners), 1, "one global bus listener is shared")
        _, _, event_filter = hass.bus.listeners[0]
        tracker_data = next(iter(hass.data.values()))
        self.assertEqual(
            set(tracker_data.callbacks),
            {"climate.living_room", "climate.bedroom"},
        )
        self.assertTrue(event_filter({"entity_id": "climate.living_room"}))
        self.assertFalse(
            event_filter({"entity_id": "sensor.outdoor_temperature"}),
            "an unrelated entity is filtered out before dispatch",
        )

        # Deleting a program drops its entity from the real tracker.
        scheduler.programs = {"climate.living_room": {"slots": []}}
        scheduler.refresh_state_tracking()
        tracker_data = next(iter(hass.data.values()))
        self.assertEqual(set(tracker_data.callbacks), {"climate.living_room"})

        # With no programs left the tracker removes its bus listener.
        scheduler.programs = {}
        scheduler.refresh_state_tracking()
        self.assertEqual(hass.data, {})


    def test_entity_translations_match_the_keys_home_assistant_builds(self) -> None:
        """The keys in translations/ are the keys the runtime looks up.

        Home Assistant builds the name key as
        `component.<platform>.entity.<domain>.<translation_key>.name` and the
        frontend builds the state key with `.state.<state>` in its place. Both
        are composed here by the real code path, so a typo in the JSON (or a
        renamed translation_key) fails instead of silently showing English.
        """
        from homeassistant.helpers.translation import recursive_flatten

        sensor_module = importlib.import_module(f"{MODULE_NAME}.sensor")
        flattened = {}
        for language in ("en", "it"):
            translations = json.loads(
                (INTEGRATION_DIR / f"translations/{language}.json").read_text(encoding="utf-8")
            )
            flattened[language] = recursive_flatten(
                "component.climate_flow_scheduler.entity.", translations["entity"]
            )
        def platform_for(language):
            # What the entity component hands to every entity it adds: the
            # flattened translations of this platform, in one language.
            return SimpleNamespace(
                platform_name="climate_flow_scheduler",
                domain="sensor",
                platform_translations=flattened[language],
                component_translations={},
                object_id_component_translations={},
            )

        # The real base class resolves the name, so this is the string a user
        # sees in the entity card, not just the key the code composes.
        for language, expected in (("en", "Programs"), ("it", "Programmi")):
            status = sensor_module.SchedulerStatusSensor(SimpleNamespace())
            # Home Assistant 2025.1 composes the key from the entity platform,
            # later releases from the data object the platform hands the entity.
            # Providing both keeps this assertion running on the oldest and the
            # newest supported release.
            status.platform = platform_for(language)
            status.platform_data = status.platform
            self.assertTrue(status.has_entity_name)
            self.assertEqual(status.name, expected)

        program = sensor_module.SchedulerSensor(SimpleNamespace(), "climate.living_room")
        program.platform = platform_for("it")
        program.platform_data = program.platform

        for state in ("active", "idle", "disabled"):
            key = f"component.climate_flow_scheduler.entity.sensor.{program.translation_key}.state.{state}"
            for language in ("en", "it"):
                self.assertIn(key, flattened[language], f"{language}.json misses {key}")
            self.assertNotEqual(
                flattened["en"][key],
                flattened["it"][key],
                f"the {state} state is translated, not copied",
            )
        self.assertEqual(
            flattened["it"][f"component.climate_flow_scheduler.entity.sensor.{program.translation_key}.state.idle"],
            "Inattivo",
        )


if __name__ == "__main__":
    unittest.main()
