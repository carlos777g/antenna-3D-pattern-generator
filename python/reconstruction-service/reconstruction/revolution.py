"""Axial solid-of-revolution reconstruction from one vertical view."""

import math

from .common import db_to_linear, linear_to_db


THETA_COUNT = 181
PHI_COUNT = 360
VERTICAL_PLANES = frozenset({"XZ", "YZ"})
SUPPORTED_ANGULAR_STEPS = (1.0, 0.5, 0.2)


def _samples_by_angle(view: dict) -> tuple[dict[float, float], float]:
    samples = view.get("pattern", [])
    if len(samples) < 2:
        raise ValueError("revolution requires samples covering one revolution")

    step_deg = 360.0 / len(samples)
    values: dict[float, float] = {}
    for index, sample in enumerate(samples):
        angle = sample.get("angleDeg")
        magnitude = sample.get("magnitudeDb")
        if (
            isinstance(angle, bool)
            or not isinstance(angle, (int, float))
            or not math.isfinite(angle)
            or angle < 0
            or angle >= 360
            or abs(float(angle) - index * step_deg) > 1e-6
        ):
            raise ValueError("revolution angles must uniformly cover 0..360 degrees")
        if not isinstance(magnitude, (int, float)) or not math.isfinite(magnitude):
            raise ValueError("revolution magnitudes must be finite numbers")
        values[index * step_deg] = db_to_linear(float(magnitude))

    return values, step_deg


def _gain_at_angle(values: dict[float, float], step_deg: float, angle: float) -> float:
    """Linearly interpolate gain on a periodic, uniformly sampled input cut."""
    sample_position = (angle % 360.0) / step_deg
    lower_index = int(math.floor(sample_position))
    fraction = sample_position - lower_index
    count = len(values)
    lower_angle = lower_index * step_deg
    upper_angle = ((lower_index + 1) % count) * step_deg
    lower_gain = values[lower_angle]
    upper_gain = values[upper_angle]
    return lower_gain + (upper_gain - lower_gain) * fraction


def reconstruct_revolution(
    session: dict,
    floor_db: float = -60.0,
    angular_step_deg: float = 1.0,
) -> dict:
    """Build an axial pattern by sweeping a vertical cut around the Z axis.

    The first 180-degree half of the vertical cut is swept around the axis.
    The other half is retained only as a disagreement diagnostic. The returned
    keys are the service's internal snake_case representation; result_writer
    owns the camelCase contract conversion.
    """
    if (
        isinstance(angular_step_deg, bool)
        or not isinstance(angular_step_deg, (int, float))
        or not math.isfinite(angular_step_deg)
        or float(angular_step_deg) not in SUPPORTED_ANGULAR_STEPS
    ):
        raise ValueError(
            f"angular_step_deg must be one of {SUPPORTED_ANGULAR_STEPS}"
        )
    angular_step_deg = float(angular_step_deg)

    views = session.get("views", [])
    if len(views) != 1:
        raise ValueError("revolution requires exactly one vertical view")

    view = views[0]
    plane = view.get("plane")
    if plane not in VERTICAL_PLANES:
        raise ValueError("revolution requires one vertical XZ or YZ view")

    samples, sample_step_deg = _samples_by_angle(view)
    magnitude_grid: list[float] = []
    profile_gains: list[float] = []
    front_back_difference_db = 0.0

    theta_count = int(round(180.0 / angular_step_deg)) + 1
    phi_count = int(round(360.0 / angular_step_deg))
    for theta_index in range(theta_count):
        theta = theta_index * angular_step_deg
        # The extractor's angle convention is clockwise from North: 0° is the
        # +Z boresight, 90° is the equator, and 180° is the -Z direction.
        # Use only the first half of the cut for the revolved profile. The
        # opposite half is diagnostic only; averaging it would deform an
        # asymmetric input instead of applying the axial-symmetry assumption.
        front_gain = _gain_at_angle(samples, sample_step_deg, theta)
        back_gain = _gain_at_angle(samples, sample_step_deg, -theta)
        front_db = linear_to_db(front_gain, floor_db)
        back_db = linear_to_db(back_gain, floor_db)
        front_back_difference_db = max(
            front_back_difference_db,
            abs(front_db - back_db),
        )
        profile_gains.append(front_gain)

    maximum_gain = max(profile_gains)
    normalized_profile = [gain / maximum_gain for gain in profile_gains]
    for gain in normalized_profile:
        magnitude_db = linear_to_db(gain, floor_db)
        magnitude_grid.extend([magnitude_db] * phi_count)

    return {
        "magnitude_db": magnitude_grid,
        "range_db": {
            "min": min(magnitude_grid),
            "max": max(magnitude_grid),
        },
        "symmetry_assumption": "axial",
        "front_back_difference_db": front_back_difference_db,
        "angular_step_deg": angular_step_deg,
    }
