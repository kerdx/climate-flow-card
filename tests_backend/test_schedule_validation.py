"""Validation, persistence and error-code tests for the pure weekly calendar logic."""

import ast
import unittest
from datetime import datetime
from pathlib import Path

from schedule_support import (
    DATA_MIGRATIONS,
    ScheduleError,
    active_slot,
    canonical_program,
    dual_needs_update,
    dual_slot,
    error_entry,
    migrate_storage_data,
    programs_equivalent,
    restore_entity_state,
    schedule,
    slot,
    slot_is_dual,
    slot_target,
    snapshot_entity_state,
    structured_error,
    validate_dual_target,
    validate_program,
    validate_single_target_mode,
    validate_target,
)


class ScheduleTests(unittest.TestCase):
    def test_schema_and_ids_and_target(self):
        valid = validate_program([slot()], True)
        self.assertTrue(valid["enabled"])
        self.assertEqual(valid["slots"][0]["temperature"], 21.0)
        for slots in ([slot(), slot()], [slot(temperature=True)], [slot(temperature=float("nan"))], [slot(temperature="21")]):
            with self.subTest(slots=slots), self.assertRaises(ScheduleError):
                validate_program(slots)
        with self.assertRaises(ScheduleError):
            validate_program([slot(days=[0])])

    def test_away_temperature_validation(self):
        program = validate_program([slot()], True, 17)
        self.assertEqual(program["away_temperature"], 17.0)
        self.assertIsNone(validate_program([slot()])["away_temperature"])
        self.assertEqual(validate_program([], False, 17)["away_temperature"], 17.0)
        # Pure validation preserves a disabled program's draft; the climate-
        # aware enable/save path rejects a scalar outside target in heat_cool.
        heat_cool = validate_program([dual_slot()], False, 17, "heat_cool")
        self.assertEqual(heat_cool["away_temperature"], 17.0)
        for bad in (True, "17", float("nan"), float("inf")):
            with self.subTest(bad=bad), self.assertRaises(ScheduleError):
                validate_program([slot()], False, bad)

    def test_hvac_mode_validation(self):
        program = validate_program([slot()], True, None, "cool")
        self.assertEqual(program["hvac_mode"], "cool")
        self.assertIsNone(validate_program([slot()])["hvac_mode"])
        for mode in ("off", "heat", "auto", "dry", "fan_only"):
            self.assertEqual(validate_program([], False, None, mode)["hvac_mode"], mode)
        # heat_cool is schedulable now that slots can carry both temperatures,
        # but only with dual slots: a single target has nothing to send.
        self.assertEqual(validate_program([], False, None, "heat_cool")["hvac_mode"], "heat_cool")
        self.assertEqual(validate_program([dual_slot()], True, None, "heat_cool")["hvac_mode"], "heat_cool")
        for bad in (True, "", "banana", 3):
            with self.subTest(bad=bad), self.assertRaises(ScheduleError):
                validate_program([slot()], False, None, bad)
        with self.assertRaises(ScheduleError) as single:
            validate_program([slot()], True, None, "heat_cool")
        self.assertEqual(single.exception.code, "heat_cool_dual_required")

    def test_same_day_overlap_and_half_open(self):
        with self.assertRaises(ScheduleError):
            validate_program([slot("a", start="09:00", end="10:01"), slot("b", start="10:00", end="11:00")])
        validate_program([slot("a", end="10:00"), slot("b", start="10:00", end="11:00")])

    def test_overnight_overlap_and_sunday_wrap(self):
        with self.assertRaises(ScheduleError):
            validate_program([slot("night", [7], "23:00", "02:00"), slot("early", [1], "01:00", "03:00")])
        program = validate_program([slot("night", [7], "23:00", "02:00")])
        self.assertEqual(active_slot(program["slots"], datetime(2026, 10, 12, 1, 59))["id"], "night")
        self.assertIsNone(active_slot(program["slots"], datetime(2026, 10, 12, 2, 0)))
        self.assertEqual(active_slot(program["slots"], datetime(2026, 10, 11, 23, 0))["id"], "night")

    def test_bad_time_and_empty(self):
        for bad in ("24:00", "9:00", "10:60", "10:00:00"):
            with self.subTest(bad=bad), self.assertRaises(ScheduleError):
                validate_program([slot(start=bad)])
        with self.assertRaises(ScheduleError):
            validate_program([slot(start="09:00", end="09:00")])

    def test_range_step_and_fail_closed(self):
        self.assertEqual(validate_target(20, 5, 30, 0.5), 20)
        for target, low, high, step in ((4, 5, 30, 0.5), (30.5, 5, 30, 0.5), (20.1, 5, 30, 0.5), (float("inf"), 5, 30, 0.5), (20, 5, 30, 0)):
            with self.subTest(target=target, step=step), self.assertRaises(ScheduleError):
                validate_target(target, low, high, step)

    def test_oversized_numbers_fail_as_normal_schedule_errors(self):
        # A huge int overflows the float conversion; it must surface as a
        # normal ScheduleError (translated by the card), never as OverflowError.
        huge = 10**400
        cases = [
            ([slot(temperature=huge)], None, "invalid_temperature"),
            ([dual_slot(low=huge, high=22)], None, "invalid_temperature"),
            ([], huge, "invalid_away_temperature"),
        ]
        for slots, away, expected in cases:
            with self.subTest(code=expected), self.assertRaises(ScheduleError) as catch:
                validate_program(slots, False, away)
            self.assertEqual(catch.exception.code, expected)
        # Absurd entity limits and steps are rejected, not "unavailable": they
        # were present, just unusable.
        with self.assertRaises(ScheduleError) as limits:
            validate_target(20, 5, huge, 0.5)
        self.assertEqual(limits.exception.code, "climate_range_invalid")
        with self.assertRaises(ScheduleError) as step:
            validate_target(20, 5, 30, huge)
        self.assertEqual(step.exception.code, "climate_range_invalid")

    def test_single_target_mode_fails_closed(self):
        validate_single_target_mode("heat", "heat")
        for state_mode, attribute_mode in (("heat_cool", "heat"), ("heat", "heat_cool")):
            with self.subTest(state_mode=state_mode, attribute_mode=attribute_mode), self.assertRaises(ScheduleError):
                validate_single_target_mode(state_mode, attribute_mode)

    def test_dual_slot_schema_is_exact_and_mixed_programs_are_allowed(self):
        program = validate_program(
            [dual_slot("day", [1], "09:00", "10:00"), slot("night", [1], "21:00", "22:00", 19)],
            True,
            hvac_mode="heat",
        )
        self.assertEqual(program["slots"][0]["target_temp_low"], 18.0)
        self.assertEqual(program["slots"][0]["target_temp_high"], 22.0)
        self.assertEqual(program["slots"][1]["temperature"], 19.0)
        self.assertNotIn("temperature", program["slots"][0])
        self.assertEqual(slot_is_dual(program["slots"][0]), True)
        self.assertEqual(slot_is_dual(program["slots"][1]), False)
        self.assertEqual(slot_target(program["slots"][0]), (18.0, 22.0))
        self.assertEqual(slot_target(program["slots"][1]), 19.0)
        # The key set is exact in both shapes: a partial pair, an extra key or
        # both shapes at once are all schema errors.
        partial = dual_slot()
        partial.pop("target_temp_high")
        both = {**dual_slot(), "temperature": 20}
        extra = {**dual_slot(), "fan_mode": "auto"}
        for bad in (partial, both, extra, {**slot(), "target_temp_low": 18}):
            with self.subTest(bad=bad), self.assertRaises(ScheduleError) as catch:
                validate_program([bad])
            self.assertEqual(catch.exception.code, "invalid_slot_schema")
        # Overnight dual slots keep the same overlap rule as single ones.
        with self.assertRaises(ScheduleError):
            validate_program([dual_slot("night", [7], "23:00", "02:00"), dual_slot("early", [1], "01:00", "03:00")])

    def test_dual_range_validation(self):
        with self.assertRaises(ScheduleError) as equal:
            validate_program([dual_slot(low=20, high=20)])
        self.assertEqual(equal.exception.code, "dual_range_invalid")
        with self.assertRaises(ScheduleError) as inverted:
            validate_program([dual_slot(low=22, high=18)])
        self.assertEqual(inverted.exception.code, "dual_range_invalid")
        for bad in (True, "20", float("nan"), float("inf")):
            with self.subTest(bad=bad), self.assertRaises(ScheduleError) as catch:
                validate_program([dual_slot(low=bad, high=22)])
            self.assertEqual(catch.exception.code, "invalid_temperature")
        # On the entity grid: both bounds must sit on the step, inside limits.
        self.assertEqual(validate_dual_target(17.5, 22, 7, 30, 0.5), (17.5, 22.0))
        with self.assertRaises(ScheduleError) as off_step:
            validate_dual_target(17.3, 22, 7, 30, 0.5)
        self.assertEqual(off_step.exception.code, "target_off_step")
        with self.assertRaises(ScheduleError) as outside:
            validate_dual_target(5, 31, 7, 30, 0.5)
        self.assertEqual(outside.exception.code, "target_outside_limits")
        with self.assertRaises(ScheduleError) as touching:
            validate_dual_target(20, 20, 7, 30, 0.5)
        self.assertEqual(touching.exception.code, "dual_range_invalid")
        # The apply step compares each bound with the native tolerance.
        self.assertFalse(dual_needs_update(18, 22, 18.0, 22.0, 0.5))
        self.assertTrue(dual_needs_update(18, 22, 18.5, 22.0, 0.5))
        self.assertTrue(dual_needs_update(18, 21.5, 18.0, 22.0, 0.5))
        self.assertTrue(dual_needs_update(None, None, 18.0, 22.0, 0.5))

    def test_equivalent_saves_ignore_day_and_slot_order(self):
        program = validate_program(
            [slot("night", [2, 1], "21:00", "22:00", 19), dual_slot("day", [1], "09:00", "10:00")],
            True,
            17,
            "heat",
        )
        reordered = validate_program(
            [dual_slot("day", [1], "09:00", "10:00"), slot("night", [1, 2], "21:00", "22:00", 19)],
            True,
            17,
            "heat",
        )
        self.assertTrue(programs_equivalent(program, reordered))
        self.assertTrue(programs_equivalent(program, program))
        # Every real difference is still a replacement: target values, bounds,
        # the away target, the mode, and the enabled flag.
        self.assertFalse(programs_equivalent(program, validate_program(
            [slot("night", [2], "21:00", "22:00", 20), dual_slot("day", [1], "09:00", "10:00")], True, 17, "heat",
        )))
        self.assertFalse(programs_equivalent(program, validate_program(
            [slot("night", [2, 1], "21:00", "22:00", 19), dual_slot("day", [1], "09:00", "10:00")], True, None, "heat",
        )))
        self.assertFalse(programs_equivalent(program, validate_program(
            [slot("night", [2, 1], "21:00", "22:00", 19), dual_slot("day", [1], "09:00", "10:00")],
            False, 17, "heat",
        )))
        self.assertFalse(programs_equivalent(program, validate_program(
            [slot("night", [2, 1], "21:00", "22:00", 19), dual_slot("day", [1], "09:00", "10:00")],
            True, 17, "cool",
        )))
        self.assertFalse(programs_equivalent(None, program))
        # The canonical form is order free but content exact: a canonical
        # program re-validated and canonicalized again stays stable.
        self.assertEqual(canonical_program(program), canonical_program(reordered))

    def test_entity_snapshot_rolls_back_mapping_and_set_state(self):
        programs = {"climate.room": {"enabled": True, "slots": [{"id": "old"}]}}
        errors = {"climate.room": "old error"}
        applied = {"climate.room": "old"}
        logged = {"climate.room": "old log"}
        pending = {"climate.room"}
        snapshot = snapshot_entity_state(
            "climate.room", (programs, errors, applied, logged), (pending,)
        )
        programs["climate.room"]["slots"].clear()
        errors.pop("climate.room")
        applied["climate.room"] = "new"
        logged.pop("climate.room")
        pending.clear()
        restore_entity_state(snapshot)
        self.assertEqual(programs["climate.room"]["slots"], [{"id": "old"}])
        self.assertEqual(errors["climate.room"], "old error")
        self.assertEqual(applied["climate.room"], "old")
        self.assertEqual(logged["climate.room"], "old log")
        self.assertIn("climate.room", pending)

        missing = snapshot_entity_state("climate.new", (programs, errors), (pending,))
        programs["climate.new"] = {"enabled": True}
        errors["climate.new"] = "failed"
        pending.add("climate.new")
        restore_entity_state(missing)
        self.assertNotIn("climate.new", programs)
        self.assertNotIn("climate.new", errors)
        self.assertNotIn("climate.new", pending)

    def test_config_flow_exports_home_assistant_expected_class(self):
        path = Path(__file__).parents[1] / "custom_components/climate_flow_scheduler/config_flow.py"
        module = ast.parse(path.read_text(encoding="utf-8"))
        flow_classes = [node for node in module.body if isinstance(node, ast.ClassDef) and node.name == "ConfigFlow"]
        self.assertEqual(len(flow_classes), 1)
        self.assertTrue(any(isinstance(base, ast.Attribute) and base.attr == "ConfigFlow" for base in flow_classes[0].bases))
        aborts = [node for node in ast.walk(flow_classes[0]) if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == "async_abort"]
        self.assertTrue(any(any(keyword.arg == "reason" and isinstance(keyword.value, ast.Constant) and keyword.value.value == "single_instance_allowed" for keyword in call.keywords) for call in aborts))

    def test_empty_enabled_and_input_bounds(self):
        self.assertEqual(validate_program([], False)["slots"], [])
        with self.assertRaises(ScheduleError):
            validate_program([], True)
        with self.assertRaises(ScheduleError):
            validate_program([slot("bad id")])
        with self.assertRaises(ScheduleError):
            validate_program([slot("x" * 65)])
        with self.assertRaises(ScheduleError):
            validate_program([slot(str(index)) for index in range(51)])

class StorageMigrationTests(unittest.TestCase):
    """Migrate-or-discard contract for the scheduler storage payload."""
    def test_current_version_payload_passes_through_without_mutation(self):
        payload = {"schema_version": 2, "programs": {"climate.x": {}, "last": None}}
        migrated = migrate_storage_data(payload, 2, 2)
        self.assertEqual(migrated, payload)
        self.assertIsNot(migrated, payload)
        # The stored payload itself must not be rewritten in place.
        payload["programs"]["climate.y"] = "later"
        self.assertEqual(migrated["programs"], {"climate.x": {}, "last": None})

    def test_newer_payload_cannot_be_downgraded(self):
        self.assertIsNone(migrate_storage_data({"schema_version": 3}, 3, 2))

    def test_registered_v2_to_v3_migration_initializes_pauses(self):
        programs = {"climate.x": {"slots": []}}
        overrides = {"climate.x": {"target": 21.0, "expires_at": "2026-01-06T12:00:00+00:00"}}
        migrated = migrate_storage_data(
            {"schema_version": 2, "programs": programs, "overrides": overrides}, 2, 3
        )
        self.assertEqual(migrated["programs"], programs)
        self.assertEqual(migrated["overrides"], overrides)
        self.assertEqual(migrated["pauses"], {})
        self.assertEqual(migrated["schema_version"], 3)
        # A payload that already carries pauses keeps them untouched.
        pauses = {"climate.x": {"target": 16.0, "until": "2026-01-06T12:00:00+00:00"}}
        kept = migrate_storage_data({"schema_version": 2, "pauses": pauses, "programs": {}}, 2, 3)
        self.assertEqual(kept["pauses"], pauses)

    def test_registered_v1_to_v2_migration_preserves_programs_and_initializes_overrides(self):
        programs = {"climate.x": {"slots": []}}
        migrated = migrate_storage_data({"schema_version": 1, "programs": programs}, 1, 2)
        self.assertEqual(migrated["programs"], programs)
        self.assertEqual(migrated["overrides"], {})
        self.assertEqual(migrated["schema_version"], 2)

    def test_registered_steps_apply_in_order_and_set_the_target_version(self):
        old_one = DATA_MIGRATIONS.get(1)
        old_two = DATA_MIGRATIONS.get(2)
        def step_two(payload):
            return {"renamed": payload["programs"], "extra": True}

        def step_three(payload):
            return {**payload, "extra": payload["extra"] and "kept"}
        DATA_MIGRATIONS.update({1: step_two, 2: step_three})
        def restore(version, old):
            if old is None:
                DATA_MIGRATIONS.pop(version, None)
            else:
                DATA_MIGRATIONS[version] = old
        self.addCleanup(restore, 1, old_one)
        self.addCleanup(restore, 2, old_two)
        migrated = migrate_storage_data({"schema_version": 1, "programs": {"climate.x": {}}}, 1, 3)
        self.assertEqual(migrated["renamed"], {"climate.x": {}})
        self.assertEqual(migrated["extra"], "kept")
        self.assertEqual(migrated["schema_version"], 3)
        self.assertNotIn("programs", migrated)

    def test_invalid_inputs_fail_closed(self):
        self.assertIsNone(migrate_storage_data(None, 1, 1))
        self.assertIsNone(migrate_storage_data([], 1, 1))
        self.assertIsNone(migrate_storage_data({}, 0, 1))
        self.assertIsNone(migrate_storage_data({}, "1", 1))

    def test_step_returning_a_non_dict_rejects_the_payload(self):
        DATA_MIGRATIONS.update({1: lambda payload: [payload]})
        self.addCleanup(DATA_MIGRATIONS.pop, 1)
        self.assertIsNone(migrate_storage_data({"schema_version": 1}, 1, 2))

class BackendErrorCodeTests(unittest.TestCase):
    """Schedule errors carry machine-readable codes the card can translate."""
    def test_validation_errors_carry_codes_and_context(self):
        with self.assertRaises(ScheduleError) as catch:
            validate_program([slot("morning"), slot("night")], True)
        self.assertEqual(catch.exception.code, "slots_overlap")
        self.assertEqual(catch.exception.context, {"a": "morning", "b": "night"})
        with self.assertRaises(ScheduleError) as catch:
            schedule._minute("24:00")
        self.assertEqual(catch.exception.code, "invalid_time")
        self.assertEqual(catch.exception.context, {})
        with self.assertRaises(ScheduleError) as catch:
            validate_target(30, 7, 28, 0.5)
        self.assertEqual(catch.exception.code, "target_outside_limits")
        self.assertEqual(catch.exception.context, {"value": 30.0})
        with self.assertRaises(ScheduleError) as catch:
            validate_target(28.3, 7, 30, 0.5)
        self.assertEqual(catch.exception.code, "target_off_step")
        self.assertEqual(catch.exception.context, {"value": 28.3})
        # The English message stays the human-readable fallback.
        self.assertIn("not aligned to climate temperature step", str(catch.exception))

    def test_structured_error_normalizes_for_storage_and_card(self):
        known = ScheduleError("bad times", "invalid_time")
        self.assertEqual(
            structured_error(known),
            {"code": "invalid_time", "context": {}, "message": "bad times"},
        )
        plain = ValueError("boom")
        self.assertEqual(
            structured_error(plain),
            {"code": "unexpected_failure", "context": {}, "message": "boom"},
        )
        self.assertEqual(
            error_entry("service_call_failed", "unreachable", entity="climate.x"),
            {"code": "service_call_failed", "context": {"entity": "climate.x"}, "message": "unreachable"},
        )


if __name__ == "__main__":
    unittest.main()


if __name__ == "__main__":
    unittest.main()
