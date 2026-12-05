"""Import support for the runtime tests.

``async_evaluate`` runs inside the integration module, which imports
``homeassistant`` and ``voluptuous`` at module level. Those are absent in a bare
checkout, so this module makes the import work: the real packages are used when
present (a CI image with Home Assistant installed), and minimal stubs fill in
only what is missing.

The fakes below are deliberately duck-typed: the scheduler only ever calls
``hass.states.get``, ``hass.services.async_call`` and the Store load/save pair.
"""

from __future__ import annotations

import importlib.util
import sys
import types
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).parents[1]
INTEGRATION_DIR = ROOT / "custom_components" / "climate_flow_scheduler"
MODULE_NAME = "climate_flow_scheduler_under_test"

# The evaluation loop reads "now" through ``homeassistant.util.dt``. Tests move
# the clock by writing here; the attribute is patched on whatever module the
# integration actually imported, so this works with the stub and with HA.
CLOCK = {"now": datetime(2026, 1, 5, 9, 30, tzinfo=UTC)}  # Monday, 09:30 UTC


def _missing(name: str) -> bool:
    try:
        __import__(name)
    except ImportError:
        return True
    return False


def _permissive(*args: object, **kwargs: object) -> None:
    """Tolerates any attribute the integration touches at import time."""
    return None


def _ensure_module(name: str, **attrs: object) -> types.ModuleType:
    """Register ``name`` (and its parent chain) unless the real one exists.

    A stub module also answers unknown attributes with a permissive no-op, so a
    new module-level use in the integration (a schema helper, a decorator) does
    not turn into an AttributeError here.
    """
    if not _missing(name):
        return sys.modules[name]
    parts = name.split(".")
    for index in range(1, len(parts) + 1):
        dotted = ".".join(parts[:index])
        if dotted in sys.modules:
            continue
        module = types.ModuleType(dotted)
        # A stub answers every import, which is indistinguishable from the real
        # package unless it says so: the real-Home-Assistant suite checks this
        # marker instead of trusting `import homeassistant`.
        module.__climate_flow_stub__ = True  # type: ignore[attr-defined]
        # A package: relative and dotted imports resolve through __path__.
        module.__path__ = []  # type: ignore[attr-defined]
        sys.modules[dotted] = module
        if index > 1:
            setattr(sys.modules[".".join(parts[: index - 1])], parts[index - 1], module)
    module = sys.modules[name]
    for key, value in attrs.items():
        setattr(module, key, value)
    if not hasattr(module, "__getattr__"):
        module.__getattr__ = lambda attribute: _permissive  # type: ignore[attr-defined]
    return module


def _install_stubs() -> None:
    """Fill in every dependency ``__init__.py`` imports, missing parts only."""

    class _HomeAssistantError(Exception):
        """Stands in for homeassistant.exceptions.HomeAssistantError."""

    class _Callback:  # decorator factories used at import time
        def __call__(self, func):
            return func

    def _decorator(func):
        return func

    _ensure_module("homeassistant")
    _ensure_module("homeassistant.components")
    _ensure_module("homeassistant.components.frontend", add_extra_js_url=lambda *a, **k: None)

    class _SensorEntity:
        """Minimal stand-in: mirrors the base-class calls the platform makes.

        The signature of ``async_remove`` is part of the contract the platform
        relies on (``force_remove`` frees the entity instead of leaving it
        restored), so the stub accepts it too.
        """

        async def async_remove(self, *, force_remove: bool = False) -> None:
            return None

        def async_write_ha_state(self) -> None:
            return None

    _ensure_module("homeassistant.components.sensor", SensorEntity=_SensorEntity)
    _ensure_module("homeassistant.helpers.entity", EntityCategory=type("EntityCategory", (), {"DIAGNOSTIC": "diagnostic"}))
    _ensure_module("homeassistant.components.http", StaticPathConfig=type("StaticPathConfig", (), {"__init__": lambda self, *a, **k: None}))
    _ensure_module("homeassistant.config_entries", ConfigEntry=type("ConfigEntry", (), {}))
    _ensure_module(
        "homeassistant.core",
        HomeAssistant=type("HomeAssistant", (), {}),
        ServiceCall=type("ServiceCall", (), {}),
        callback=_decorator,
    )
    _ensure_module("homeassistant.exceptions", HomeAssistantError=_HomeAssistantError)
    _ensure_module("homeassistant.helpers")
    _ensure_module(
        "homeassistant.helpers.config_validation",
        entity_id=str,
        match=lambda *a, **k: str,
        empty_config_schema=lambda *a, **k: _permissive,
    )
    _ensure_module("homeassistant.helpers.event", async_track_time_change=lambda *a, **k: None)
    _ensure_module(
        "homeassistant.helpers.entity_registry",
        EVENT_ENTITY_REGISTRY_UPDATED="entity_registry_updated",
        async_get=lambda hass: getattr(hass, "entity_registry", None),
    )
    _ensure_module("homeassistant.helpers.storage", Store=type("Store", (), {}))
    _ensure_module("homeassistant.util")
    _ensure_module("homeassistant.util.dt", now=lambda: CLOCK["now"], utcnow=lambda: CLOCK["now"])
    if _missing("voluptuous"):
        vol = _ensure_module("voluptuous")
        vol.Invalid = type("Invalid", (Exception,), {})  # type: ignore[attr-defined]
        vol.Schema = lambda *a, **k: (lambda value: value)  # type: ignore[attr-defined]
        for name in ("All", "Any", "In", "Optional", "Required", "Match"):
            setattr(vol, name, lambda *a, **k: None)


def integration_module() -> types.ModuleType:
    """Import the integration package once, stubbing Home Assistant if needed."""
    cached = sys.modules.get(MODULE_NAME)
    if cached is not None:
        return cached
    spec = importlib.util.spec_from_file_location(
        MODULE_NAME,
        INTEGRATION_DIR / "__init__.py",
        submodule_search_locations=[str(INTEGRATION_DIR)],
    )
    assert spec and spec.loader, "integration __init__.py must be loadable"
    try:
        module = importlib.util.module_from_spec(spec)
        sys.modules[MODULE_NAME] = module
        spec.loader.exec_module(module)
    except ImportError:
        # A bare checkout: install the stubs and retry the same module name.
        sys.modules.pop(MODULE_NAME, None)
        _install_stubs()
        module = importlib.util.module_from_spec(spec)
        sys.modules[MODULE_NAME] = module
        spec.loader.exec_module(module)
    _patch_runtime()
    return module


def _patch_runtime() -> None:
    """Freeze the clock and disable the state tracker for the runtime module.

    ``dt_util`` is patched on the ``homeassistant.util.dt`` module itself, so
    every importer of it reads the clock the tests move in :data:`CLOCK`.
    """
    dt_module().now = lambda: CLOCK["now"]
    # The fake hass has no event bus, so both HA helpers are replaced by a
    # subscription that records nothing. Real tracker coverage lives in
    # test_real_homeassistant.py, which loads the package itself.
    runtime = integration_submodule("scheduler")
    runtime.async_track_state_change_event = lambda *args, **kwargs: (lambda: None)
    runtime.async_track_time_change = lambda *args, **kwargs: (lambda: None)


def integration_submodule(name: str) -> types.ModuleType:
    """Import one module of the integration package (schedule, scheduler, ...)."""
    integration_module()
    return importlib.import_module(f"{MODULE_NAME}.{name}")


def dt_module() -> types.ModuleType:
    """The ``homeassistant.util.dt`` module the runtime reads "now" from."""
    integration_module()
    return importlib.import_module("homeassistant.util.dt")


class FakeState:
    def __init__(self, state: str, **attributes: object) -> None:
        self.state = state
        self.attributes = dict(attributes)


class FakeEntityRegistry:
    """Only what the runtime reads: whether an entity id is registered."""

    def __init__(self, entity_ids: tuple[str, ...] = ()) -> None:
        self.entities = set(entity_ids)

    def async_get(self, entity_id: str) -> types.SimpleNamespace | None:
        return types.SimpleNamespace(entity_id=entity_id) if entity_id in self.entities else None


class _Bus:
    """Records the listeners the runtime registers, with a working unsubscribe."""

    def __init__(self) -> None:
        self.listeners: list[tuple[str, object]] = []

    def async_listen(self, event_type: str, action: object, event_filter: object = None):
        self.listeners.append((event_type, action))

        def unsub() -> None:
            self.listeners = [item for item in self.listeners if item != (event_type, action)]

        return unsub


class FakeHass:
    """Everything the scheduler touches, and nothing more."""

    def __init__(self, states: dict[str, FakeState]) -> None:
        self.states = _States(states)
        self.services = _Services()
        self.data: dict = {}
        self.bus = _Bus()
        self.entity_registry = FakeEntityRegistry()
        self.tasks: list[object] = []

    def async_create_task(self, coro):
        # The fake runs no tasks: close the coroutine instead of leaving an
        # un-awaited warning behind, and let the test assert it was scheduled.
        coro.close()
        self.tasks.append(coro)


class _States:
    def __init__(self, states: dict[str, FakeState]) -> None:
        self._states = states

    def get(self, entity_id: str) -> FakeState | None:
        return self._states.get(entity_id)

    def set(self, entity_id: str, state: FakeState) -> None:
        self._states[entity_id] = state


class _Services:
    def __init__(self) -> None:
        self.calls: list[tuple[str, str, dict]] = []

    async def async_call(self, domain: str, service: str, data: dict | None = None, blocking: bool = False) -> None:
        self.calls.append((domain, service, dict(data or {})))


class FakeStore:
    """Programs are written by the tests directly; loading returns what is set."""

    def __init__(self, data: dict | None = None) -> None:
        self.data = data
        self.saves = 0

    async def async_load(self) -> dict | None:
        return self.data

    async def async_save(self, data: dict) -> None:
        self.saves += 1
        self.data = data
