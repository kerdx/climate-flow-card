"""Calendar evaluation, manual override and pause tests for the pure schedule logic."""

import ast
import unittest
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

from schedule_support import (
    AWAY_TARGET,
    CONFIG_ATTRIBUTES,
    PAUSE_TARGET,
    ROOT,
    ScheduleError,
    active_slot,
    availability_action,
    clear_manual_override,
    dual_slot,
    effective_program_target,
    effective_target,
    entity_config_changed,
    manual_override_expiry,
    next_boundary,
    normalize_manual_override,
    normalize_pause,
    override_is_operational,
    pause_expiry,
    pause_is_active,
    program_apply_key,
    program_status,
    resolve_target,
    slot,
    target_needs_update,
    validate_manual_override_target,
    validate_override_step,
    validate_program,
    validate_target,
)


class ScheduleTests(unittest.TestCase):
    def test_active_half_open(self):
        program = validate_program([slot()])
        self.assertIsNone(active_slot(program["slots"], datetime(2026, 10, 12, 8, 59)))
        self.assertEqual(active_slot(program["slots"], datetime(2026, 10, 12, 9, 0))["id"], "a")
        self.assertIsNone(active_slot(program["slots"], datetime(2026, 10, 12, 10, 0)))

    def test_target_comparison_uses_small_numeric_tolerance(self):
        self.assertFalse(target_needs_update(20.0001, 20, 0.5))
        self.assertTrue(target_needs_update(20.2, 20, 0.5))
        self.assertTrue(target_needs_update(20.5, 20, 0.5))
        self.assertTrue(target_needs_update(None, 20, 0.5))
        # An unreadable/overflowing entity attribute never raises: it simply
        # counts as "needs update".
        self.assertTrue(target_needs_update(10**400, 20, 0.5))

    def test_disabled_program_has_no_actionable_slot_or_boundary(self):
        slots = validate_program([slot()], False)["slots"]
        current, boundary = program_status(slots, False, datetime(2026, 10, 12, 9, 30))
        self.assertIsNone(current)
        self.assertIsNone(boundary)
        current, boundary = program_status(slots, True, datetime(2026, 10, 12, 9, 30))
        self.assertEqual(current["id"], "a")
        self.assertEqual(boundary, datetime(2026, 10, 12, 10, 0))

    def test_resolve_target_prefers_slot_then_away(self):
        slots = validate_program([slot("day", [1], "09:00", "10:00")], True, 17)["slots"]
        self.assertEqual(resolve_target(slots, 17, datetime(2026, 10, 12, 9, 30)), ("day", 21.0))
        self.assertEqual(resolve_target(slots, 17, datetime(2026, 10, 12, 10, 30)), (AWAY_TARGET, 17.0))
        self.assertEqual(resolve_target(slots, None, datetime(2026, 10, 12, 10, 30)), (None, None))
        self.assertEqual(resolve_target([], None, datetime(2026, 10, 12, 10, 30)), (None, None))
        self.assertEqual(resolve_target([], 17, datetime(2026, 10, 12, 10, 30)), (AWAY_TARGET, 17.0))
        # A dual slot resolves to the pair; a single slot and the away target
        # stay floats, so the apply step can tell the two payloads apart.
        dual = validate_program([dual_slot("day", [1], "09:00", "10:00", 17, 21)], True)["slots"]
        self.assertEqual(resolve_target(dual, None, datetime(2026, 10, 12, 9, 30)), ("day", (17.0, 21.0)))

    def test_apply_key_covers_both_bounds_of_a_user_target(self):
        # Override and pause targets are hashed into the cache identity; a
        # pair must distinguish both bounds, not just the first one.
        self.assertNotEqual(
            program_apply_key(None, "__manual_override__", (20.0, 22.0)),
            program_apply_key(None, "__manual_override__", (20.0, 21.0)),
        )
        self.assertNotEqual(
            program_apply_key(None, "__manual_override__", (20.0, 22.0)),
            program_apply_key(None, "__manual_override__", 20.0),
        )

    def test_availability_transitions_require_retry_only_during_active_slot(self):
        self.assertEqual(availability_action(True, True, "heat", "unavailable"), "pending")
        self.assertEqual(availability_action(True, True, "unavailable", "heat"), "retry")
        self.assertIsNone(availability_action(True, False, "unavailable", "heat"))
        self.assertIsNone(availability_action(False, True, "unavailable", "heat"))
        self.assertIsNone(availability_action(True, True, "heat", "heat"))
        # A first state appearance carries no old state at all: HA never sent
        # an unavailable transition, so it counts as another retry attempt,
        # never as a pending event.
        self.assertEqual(availability_action(True, True, None, "heat"), "retry")
        self.assertEqual(availability_action(True, True, None, "unavailable"), "pending")
        self.assertIsNone(availability_action(True, False, None, "heat"))
        self.assertIsNone(availability_action(False, True, None, "heat"))

    def test_entity_config_change_retries_on_hvac_modes_and_key_attributes(self):
        old = {
            "hvac_mode": "cool", "hvac_modes": ["off", "cool"],
            "min_temp": 7, "max_temp": 30, "target_temp_step": 0.5,
        }
        # A program rejected because the configured mode is missing retries as
        # soon as the entity advertises another mode list.
        self.assertIn("hvac_modes", CONFIG_ATTRIBUTES)
        self.assertTrue(entity_config_changed(old, {**old, "hvac_modes": ["off", "cool", "heat"]}, "cool", "cool"))
        self.assertTrue(entity_config_changed(old, {**old, "hvac_modes": None}, "cool", "cool"))
        # The pre-existing retries stay: configured mode, limits, step and the
        # transition into or out of heat_cool.
        for key, value in (("hvac_mode", "heat"), ("min_temp", 5), ("max_temp", 32), ("target_temp_step", 1)):
            with self.subTest(key=key):
                self.assertIn(key, CONFIG_ATTRIBUTES)
                self.assertTrue(entity_config_changed(old, {**old, key: value}, "cool", "cool"))
        self.assertTrue(entity_config_changed(old, dict(old), "heat_cool", "heat"))
        self.assertTrue(entity_config_changed(old, dict(old), "heat", "heat_cool"))
        # An unchanged attribute never causes a retry, and neither does churn
        # on attributes the validation does not read.
        self.assertFalse(entity_config_changed(old, dict(old), "cool", "cool"))
        self.assertFalse(entity_config_changed(old, {**old, "friendly_name": "Kitchen", "icon": "mdi:radiator"}, "cool", "cool"))
        self.assertFalse(entity_config_changed(old, dict(old), "heat", "cool"))
        self.assertFalse(entity_config_changed(old, dict(old), "heat", "idle"))
        # First appearance of the entity has no previous configuration.
        self.assertTrue(entity_config_changed(None, old, None, "cool"))

    def test_state_changed_routes_hvac_modes_retry_through_pure_helper(self):
        """The HA listener must delegate its comparison so hvac_modes counts."""
        runtime_path = ROOT / "custom_components/climate_flow_scheduler/scheduler.py"
        source = runtime_path.read_text(encoding="utf-8")
        module = ast.parse(source)
        handlers = [
            node for node in ast.walk(module)
            if isinstance(node, ast.AsyncFunctionDef) and node.name == "async_state_changed"
        ]
        self.assertEqual(len(handlers), 1)
        calls = [
            node for node in ast.walk(handlers[0])
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == "entity_config_changed"
        ]
        self.assertEqual(len(calls), 1)
        args = [
            arg for arg in ast.walk(calls[0])
            if isinstance(arg, ast.Attribute) and isinstance(arg.value, ast.Name)
        ]
        self.assertIn(("new", "attributes"), [(arg.value.id, arg.attr) for arg in args])
        self.assertIn(("new", "state"), [(arg.value.id, arg.attr) for arg in args])
        self.assertIn(("old", "attributes"), [(arg.value.id, arg.attr) for arg in args])
        self.assertIn(("old", "state"), [(arg.value.id, arg.attr) for arg in args])
        # The retry stays gated: a config change alone re-evaluates only while
        # a validation error blocks the program.
        self.assertIn("if config_changed and validation_blocked:", source)

    def test_explicit_override_step_short_circuits_native_step_for_comparison(self):
        source = (ROOT / "custom_components/climate_flow_scheduler/scheduler.py").read_text(encoding="utf-8")
        module = ast.parse(source)
        evaluator = next(node for node in ast.walk(module) if isinstance(node, ast.AsyncFunctionDef) and node.name == "async_evaluate")
        comparison = next(node for node in ast.walk(evaluator) if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == "target_needs_update")
        self.assertIsInstance(comparison.args[2], ast.Name)
        self.assertEqual(comparison.args[2].id, "comparison_step")
        assignment = next(node for node in ast.walk(evaluator) if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == "comparison_step" for t in node.targets))
        self.assertIsInstance(assignment.value, ast.IfExp)
        self.assertIsInstance(assignment.value.test, ast.Compare)
        self.assertIsInstance(assignment.value.body, ast.Name)
        self.assertEqual(assignment.value.body.id, "step_override")
        self.assertIsInstance(assignment.value.orelse, ast.Call)
        self.assertEqual(assignment.value.orelse.func.id, "_step")

    def test_readme_outside_slot_rule_separates_mode_call_from_target(self):
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        normalized_readme = readme.casefold().replace("**", "")
        self.assertNotRegex(normalized_readme, r"outside slots no call is made")
        self.assertRegex(
            normalized_readme,
            r"no target temperature call is made unless outside schedule"
            r"|outside-schedule temperature.{0,160}(?:if omitted|if it is absent).{0,100}"
            r"no target is sent outside",
        )
        self.assertRegex(
            normalized_readme,
            r"`set_hvac_mode` is still sent outside the slots"
            r"|(?:hvac_mode|hvac mode.{0,40}(?:optional|set)).{0,120}"
            r"(?:applied|set|sent|including).{0,80}outside(?: scheduled)? slots",
        )

    def test_next_boundary_regular_and_overnight_week_wrap(self):
        program = validate_program([slot("morning", [1], "09:00", "10:00")])
        self.assertEqual(next_boundary(program["slots"], datetime(2026, 10, 12, 8, 30)), datetime(2026, 10, 12, 9, 0))
        self.assertEqual(next_boundary(program["slots"], datetime(2026, 10, 12, 9, 30)), datetime(2026, 10, 12, 10, 0))
        overnight = validate_program([slot("sun", [7], "23:00", "02:00")])
        self.assertEqual(next_boundary(overnight["slots"], datetime(2026, 10, 11, 23, 30)), datetime(2026, 10, 12, 2, 0))
        self.assertEqual(next_boundary(overnight["slots"], datetime(2026, 10, 12, 1, 0)), datetime(2026, 10, 12, 2, 0))

    def test_next_boundary_zoneinfo_dst(self):
        tz = ZoneInfo("Europe/Rome")
        slots = validate_program([slot("dst", [7], "02:30", "04:00")])["slots"]
        now = datetime(2026, 3, 29, 1, 30, tzinfo=tz)
        boundary = next_boundary(slots, now)
        self.assertEqual(boundary.hour, 3)
        self.assertEqual(boundary.minute, 0)
        self.assertEqual(boundary.tzinfo, tz)
        # Weekly evaluation follows local wall-clock time on both sides of DST.
        self.assertIsNone(active_slot(slots, datetime(2026, 3, 29, 1, 59, tzinfo=tz)))
        self.assertEqual(active_slot(slots, datetime(2026, 3, 29, 3, 0, tzinfo=tz))["id"], "dst")

    def test_next_boundary_autumn_fold_uses_physical_time(self):
        tz = ZoneInfo("Europe/Rome")
        slots = validate_program([slot("fold", [7], "02:30", "04:00")])["slots"]
        now = datetime(2026, 10, 25, 2, 45, tzinfo=tz, fold=0)
        boundary = next_boundary(slots, now)
        self.assertEqual(boundary.astimezone(ZoneInfo("UTC")), datetime(2026, 10, 25, 1, 0, tzinfo=ZoneInfo("UTC")))
        self.assertEqual(boundary.hour, 2)
        self.assertEqual(boundary.minute, 0)
        self.assertEqual(boundary.fold, 1)

class ManualOverrideRuntimeTests(unittest.TestCase):
    def test_override_precedes_program_then_expiry_restores_target(self):
        now = datetime(2026, 1, 5, 9, 30, tzinfo=ZoneInfo("Europe/Rome"))
        program = {"enabled": True, "slots": [slot("morning", [1], "09:00", "10:00", 21)], "away_temperature": 17}
        override = {"target": 23.5, "expires_at": (now + timedelta(minutes=30)).isoformat()}
        self.assertEqual(effective_program_target(program, override, now), ("__manual_override__", 23.5))
        self.assertNotEqual(program_apply_key(None, "__manual_override__", 23.5), program_apply_key(None, "__manual_override__", 24))
        self.assertEqual(effective_program_target(program, override, now + timedelta(minutes=31)), ("__away__", 17.0))

    def test_clear_override_is_immediate_and_program_changes_remove_override(self):
        overrides = {"climate.test": {"target": 22}}
        self.assertEqual(clear_manual_override(overrides, "climate.test"), {"target": 22})
        self.assertNotIn("climate.test", overrides)
        overrides["climate.test"] = {"target": 22}
        clear_manual_override(overrides, "climate.test")  # shared disabled/deleted/replaced cleanup path
        self.assertEqual(overrides, {})

    def test_duration_validation_next_change_and_off_program(self):
        now = datetime(2026, 1, 5, 9, 30, tzinfo=UTC)
        program = {"slots": [slot("morning", [1], "09:00", "10:00")], "hvac_mode": None}
        self.assertEqual(manual_override_expiry(program, now, "30m"), now + timedelta(minutes=30))
        self.assertEqual(manual_override_expiry(program, now, "next_change"), datetime(2026, 1, 5, 10, tzinfo=UTC))
        with self.assertRaises(ScheduleError) as invalid:
            manual_override_expiry(program, now, "invalid")
        self.assertEqual(invalid.exception.code, "invalid_override_duration")
        with self.assertRaises(ScheduleError) as no_boundary:
            manual_override_expiry({"slots": [], "hvac_mode": None}, now, "next_change")
        self.assertEqual(no_boundary.exception.code, "no_next_change")
        with self.assertRaises(ScheduleError) as off:
            manual_override_expiry({**program, "hvac_mode": "off"}, now, "1h")
        self.assertEqual(off.exception.code, "override_hvac_off")

    def test_override_durations_are_elapsed_time_across_dst_fold(self):
        tz = ZoneInfo("Europe/Rome")
        now = datetime(2026, 10, 25, 2, 30, tzinfo=tz, fold=0)
        expiry = manual_override_expiry({"slots": [], "hvac_mode": None}, now, "1h")
        self.assertEqual((expiry.hour, expiry.minute, expiry.fold), (2, 30, 1))
        self.assertEqual((expiry.astimezone(UTC) - now.astimezone(UTC)), timedelta(hours=1))

    def test_override_is_operational_outside_slots_and_step_override_is_strict(self):
        now = datetime(2026, 1, 5, 12, tzinfo=UTC)
        program = {"enabled": True, "slots": [], "away_temperature": None, "hvac_mode": None}
        override = {"target": 20.5, "expires_at": (now + timedelta(minutes=20)).isoformat()}
        self.assertTrue(override_is_operational(program, override, now))
        self.assertEqual(availability_action(True, override_is_operational(program, override, now), "unavailable", "heat"), "retry")
        self.assertEqual(validate_override_step(0.5), 0.5)
        self.assertEqual(validate_target(20.5, 10, 30, validate_override_step(0.5)), 20.5)
        with self.assertRaises(ScheduleError):
            validate_target(20.5, 10, 30, 1)
        for bad in (True, 0, -0.5, float("nan"), float("inf"), "0.5"):
            with self.assertRaises(ScheduleError):
                validate_override_step(bad)

    def test_explicit_override_step_is_preserved_and_used_for_evaluation_validation(self):
        expiry = datetime(2026, 1, 5, 10, tzinfo=UTC).isoformat()
        persisted = {"target": 20.5, "expires_at": expiry, "step": 0.5}
        normalized = normalize_manual_override(persisted)
        self.assertEqual(normalized, persisted)
        # The evaluation validation path uses the per-override explicit grid;
        # omitted step keeps the entity's native grid.
        self.assertEqual(validate_manual_override_target(20.5, 10, 30, 1, normalized["step"]), 20.5)
        with self.assertRaises(ScheduleError):
            validate_manual_override_target(20.5, 10, 30, 1)
        native_grid = normalize_manual_override({"target": 20, "expires_at": expiry})
        self.assertEqual(native_grid, {"target": 20.0, "expires_at": expiry})
        self.assertIsNone(normalize_manual_override({**persisted, "step": float("nan")}))
        self.assertIsNone(normalize_manual_override({**persisted, "target": True}))

class PauseTests(unittest.TestCase):
    """Vacation pause: expiry, persisted shape, and target precedence."""
    def now(self):
        # Monday, inside the 11:00-13:00 slot used below.
        return datetime(2026, 1, 5, 12, 0, tzinfo=UTC)

    def test_pause_expiry_durations(self):
        now = self.now()
        for duration, days in (("1d", 1), ("3d", 3), ("7d", 7), ("14d", 14), ("30d", 30)):
            self.assertEqual(pause_expiry(now, duration), now + timedelta(days=days))
        for bad in (None, "", "2d", "1h", 3, ["1d"]):
            with self.subTest(bad=bad), self.assertRaises(ScheduleError) as catch:
                pause_expiry(now, bad)
            self.assertEqual(catch.exception.code, "invalid_pause_duration")
        naive = datetime(2026, 1, 5, 12, 0)
        self.assertEqual(pause_expiry(naive, "1d"), naive + timedelta(days=1))

    def test_normalize_pause_rejects_naive_or_malformed(self):
        self.assertEqual(
            normalize_pause({"target": 16, "until": "2026-01-06T12:00:00+00:00"}),
            {"target": 16.0, "until": "2026-01-06T12:00:00+00:00"},
        )
        self.assertEqual(
            normalize_pause({"target": 16, "until": datetime(2026, 1, 6, 12, tzinfo=UTC)}),
            {"target": 16.0, "until": "2026-01-06T12:00:00+00:00"},
        )
        for bad in (
            None, [], {}, {"target": 16, "until": "2026-01-06T12:00:00"},
            {"target": "16", "until": "2026-01-06T12:00:00+00:00"},
            {"target": 16}, {"target": 16, "until": "2026-01-06T12:00:00+00:00", "extra": 1},
            {"target": float("nan"), "until": "2026-01-06T12:00:00+00:00"},
        ):
            with self.subTest(bad=bad):
                self.assertIsNone(normalize_pause(bad))

    def test_pause_is_active_until_the_expiry(self):
        pause = {"target": 16.0, "until": "2026-01-06T12:00:00+00:00"}
        self.assertTrue(pause_is_active(pause, self.now()))
        self.assertFalse(pause_is_active(pause, datetime(2026, 1, 6, 12, 0, tzinfo=UTC)))
        self.assertFalse(pause_is_active(pause, datetime(2026, 1, 7, 12, 0, tzinfo=UTC)))
        for bad in (None, {}, {"until": "nope"}, {"until": "2026-01-06T12:00:00"}, {"until": 5}):
            self.assertFalse(pause_is_active(bad, self.now()))

    def test_effective_target_prefers_override_then_pause_then_program(self):
        now = self.now()
        program = validate_program([slot("a", days=[1], start="11:00", end="13:00", temperature=21)], True, 17)
        pause = {"target": 16.0, "until": (now + timedelta(days=2)).isoformat()}
        override = {"target": 23.0, "expires_at": (now + timedelta(hours=1)).isoformat()}
        self.assertEqual(effective_target(program, None, None, now), ("a", 21.0))
        self.assertEqual(effective_target(program, None, pause, now), (PAUSE_TARGET, 16.0))
        self.assertEqual(effective_target(program, override, pause, now), ("__manual_override__", 23.0))
        expired_pause = {"target": 16.0, "until": (now - timedelta(minutes=1)).isoformat()}
        self.assertEqual(effective_target(program, None, expired_pause, now), ("a", 21.0))
        expired_override = {"target": 23.0, "expires_at": (now - timedelta(minutes=1)).isoformat()}
        self.assertEqual(effective_target(program, expired_override, pause, now), (PAUSE_TARGET, 16.0))
        self.assertEqual(effective_target(program, None, None, now.replace(hour=20)), (AWAY_TARGET, 17.0))

    def test_apply_key_distinguishes_pause_targets(self):
        self.assertNotEqual(program_apply_key("heat", PAUSE_TARGET, 16.0), program_apply_key("heat", PAUSE_TARGET, 18.0))
        self.assertNotEqual(program_apply_key("heat", PAUSE_TARGET, 16.0), program_apply_key("heat", "a", 16.0))


if __name__ == "__main__":
    unittest.main()
