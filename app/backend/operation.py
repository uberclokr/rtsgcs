"""Operation base of operation, established from the first client's geolocation (ADR-0025).

An *operation* is a session anchored to one geographic *base*: the origin that sim spawn (ADR-0016),
terrain seeding (ADR-0015), and infrastructure ingest (ADR-0021) all center on. Previously this was
a fixed configured location; it is now established dynamically.

Policy (pure, no I/O beyond a log line — the WS edge lives in main.py):
  * The first client to connect *when no operation is active* supplies its browser Geolocation; that
    becomes the base, held for the operation's lifetime. Later clients **join** — they never move it.
  * Geolocation needs permission + a secure context, which headless/CI/visual-verify lack. A missing
    or out-of-range fix **falls back to a configured default**, and the source used is **logged**.
  * The base is **explicitly overridable** (config env or an operator action) so dev, tests, and
    visual-verify stay deterministic and never depend on real GPS. A configured override pre-starts
    the operation, so even the first client's geolocation cannot move it.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass

logger = logging.getLogger("rtsgcs.operation")

# The historical fixed base — mock_drone BASE_LAT/LON and the Cesium camera home (Oregon coast).
# Used as the fallback when geolocation is unavailable.
DEFAULT_BASE: tuple[float, float] = (44.6368, -124.0535)

# Source labels for where the active base came from (surfaced to the UI + logged).
Source = str  # "geolocation" | "default" | "override"


@dataclass(frozen=True)
class Operation:
    """An active operation: its base point and how that base was decided."""

    base_lat: float
    base_lon: float
    source: Source


def _valid_fix(geo: tuple[float, float] | None) -> bool:
    if geo is None:
        return False
    lat, lon = geo
    return -90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0


class OperationManager:
    """Owns the single active operation for the server's lifetime.

    Construct with the configured `default_base` (fallback) and an optional `override_base`. An
    override pre-establishes the operation deterministically — the path dev/tests/visual-verify take.
    """

    def __init__(
        self,
        default_base: tuple[float, float] = DEFAULT_BASE,
        override_base: tuple[float, float] | None = None,
    ) -> None:
        self._default = default_base
        self._op: Operation | None = None
        if override_base is not None:
            self._op = Operation(override_base[0], override_base[1], "override")
            logger.info(
                "operation base pre-set from override: %.5f, %.5f", *override_base
            )

    @property
    def active(self) -> bool:
        return self._op is not None

    @property
    def current(self) -> Operation | None:
        return self._op

    def establish(self, geo: tuple[float, float] | None) -> Operation:
        """Establish the base from a connecting client's geolocation, or join the existing operation.

        Returns the active Operation either way. The first valid fix wins; a missing/invalid fix
        falls back to the configured default. Once active, subsequent calls are joins (base held).
        """
        if self._op is not None:
            return self._op  # join: the base is held for the operation's lifetime
        if _valid_fix(geo):
            assert geo is not None
            self._op = Operation(geo[0], geo[1], "geolocation")
            logger.info(
                "operation base from geolocation: %.5f, %.5f", geo[0], geo[1]
            )
        else:
            self._op = Operation(self._default[0], self._default[1], "default")
            logger.info(
                "operation base from default (no/invalid geolocation): %.5f, %.5f",
                *self._default,
            )
        return self._op

    def override(self, lat: float, lon: float) -> Operation:
        """Explicitly set the base (operator action / config). Replaces any current base."""
        self._op = Operation(lat, lon, "override")
        logger.info("operation base overridden: %.5f, %.5f", lat, lon)
        return self._op

    def reset(self) -> None:
        """Forget the active operation (test/lifecycle helper)."""
        self._op = None
