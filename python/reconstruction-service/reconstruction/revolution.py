"""Axial solid-of-revolution reconstruction from one vertical view."""

import math

from .common import db_to_linear, linear_to_db


THETA_COUNT = 181
PHI_COUNT = 360
VERTICAL_PLANES = frozenset({"XZ", "YZ"})


def _samples_by_angle(view: dict) -> dict[int, float]:
    samples = view.get("pattern", [])
    if len(samples) != PHI_COUNT:
        raise ValueError(f"revolution requires {PHI_COUNT} samples")

    values: dict[int, float] = {}
    for sample in samples:
        angle = sample.get("angleDeg")
        magnitude = sample.get("magnitudeDb")
        if (
            isinstance(angle, bool)
            or not isinstance(angle, (int, float))
            or not math.isfinite(angle)
            or not float(angle).is_integer()
            or int(angle) not in range(PHI_COUNT)
        ):
            raise ValueError("revolution angles must cover integer degrees 0..359")
        if not isinstance(magnitude, (int, float)) or not math.isfinite(magnitude):
            raise ValueError("revolution magnitudes must be finite numbers")
        angle_int = int(angle)
        if angle_int in values:
            raise ValueError(f"revolution angle {angle_int} is duplicated")
        values[angle_int] = float(magnitude)

    if len(values) != PHI_COUNT:
        raise ValueError("revolution angles must cover every degree 0..359")
    return values


def reconstruct_revolution(session: dict, floor_db: float = -60.0) -> dict:
    """Build an axial pattern by sweeping a vertical cut around the Z axis.

    The two sides of the vertical cut are averaged in linear power gain before
    the profile is replicated over every azimuth. The returned keys are the
    service's internal snake_case representation; result_writer owns the
    camelCase contract conversion.
    """
    views = session.get("views", [])
    if len(views) != 1:
        raise ValueError("revolution requires exactly one vertical view")

    view = views[0]
    plane = view.get("plane")
    if plane not in VERTICAL_PLANES:
        raise ValueError("revolution requires one vertical XZ or YZ view")

    samples = _samples_by_angle(view)
    magnitude_grid: list[float] = []
    profile_gains: list[float] = []
    front_back_difference_db = 0.0

    for theta in range(THETA_COUNT):
        # The extractor's angle convention is clockwise from North: 0° is the
        # +Z boresight, 90° is the equator, and 180° is the -Z direction.
        # For a polar theta row, average the two sides of that vertical cut:
        # theta and 360-theta. Using 90 +/- theta would put a North peak on the
        # equator and create a torus when the profile is revolved.
        front_angle = theta % PHI_COUNT
        back_angle = (-theta) % PHI_COUNT
        front_db = samples[front_angle]
        back_db = samples[back_angle]
        front_back_difference_db = max(
            front_back_difference_db,
            abs(front_db - back_db),
        )
        profile_gains.append(
            (db_to_linear(front_db) + db_to_linear(back_db)) / 2.0
        )

    maximum_gain = max(profile_gains)
    normalized_profile = [gain / maximum_gain for gain in profile_gains]
    for gain in normalized_profile:
        magnitude_db = linear_to_db(gain, floor_db)
        magnitude_grid.extend([magnitude_db] * PHI_COUNT)

    return {
        "magnitude_db": magnitude_grid,
        "range_db": {
            "min": min(magnitude_grid),
            "max": max(magnitude_grid),
        },
        "symmetry_assumption": "axial",
        "front_back_difference_db": front_back_difference_db,
    }
