"""Shared loader for the pure schedule module the backend tests import."""

import importlib.util
from pathlib import Path

_MODULE = Path(__file__).parents[1] / "custom_components/climate_flow_scheduler/schedule.py"
_SPEC = importlib.util.spec_from_file_location("pure_schedule", _MODULE)
schedule = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(schedule)
ScheduleError, active_slot, validate_program, validate_target = (
    schedule.ScheduleError, schedule.active_slot, schedule.validate_program, schedule.validate_target
)
validate_single_target_mode = schedule.validate_single_target_mode
slot_is_dual = schedule.slot_is_dual
slot_target = schedule.slot_target
validate_dual_target = schedule.validate_dual_target
dual_needs_update = schedule.dual_needs_update
next_boundary = schedule.next_boundary
target_needs_update = schedule.target_needs_update
program_status = schedule.program_status
resolve_target = schedule.resolve_target
effective_program_target = schedule.effective_program_target
manual_override_expiry = schedule.manual_override_expiry
program_apply_key = schedule.program_apply_key
clear_manual_override = schedule.clear_manual_override
override_is_operational = schedule.override_is_operational
validate_override_step = schedule.validate_override_step
normalize_manual_override = schedule.normalize_manual_override
validate_manual_override_target = schedule.validate_manual_override_target
AWAY_TARGET = schedule.AWAY_TARGET
availability_action = schedule.availability_action
snapshot_entity_state = schedule.snapshot_entity_state
restore_entity_state = schedule.restore_entity_state
entity_config_changed = schedule.entity_config_changed
CONFIG_ATTRIBUTES = schedule.CONFIG_ATTRIBUTES
migrate_storage_data = schedule.migrate_storage_data
DATA_MIGRATIONS = schedule.DATA_MIGRATIONS
structured_error = schedule.structured_error
error_entry = schedule.error_entry
canonical_program = schedule.canonical_program
programs_equivalent = schedule.programs_equivalent
pause_expiry = schedule.pause_expiry
normalize_pause = schedule.normalize_pause
pause_is_active = schedule.pause_is_active
effective_target = schedule.effective_target
PAUSE_TARGET = schedule.PAUSE_TARGET
PAUSE_DURATIONS = schedule.PAUSE_DURATIONS
ROOT = Path(__file__).parents[1]


def slot(slot_id="a", days=None, start="09:00", end="10:00", temperature=21):
    return {"id": slot_id, "days": days or [1], "start": start, "end": end, "temperature": temperature}


def dual_slot(slot_id="a", days=None, start="09:00", end="10:00", low=18, high=22):
    return {"id": slot_id, "days": days or [1], "start": start, "end": end, "target_temp_low": low, "target_temp_high": high}
