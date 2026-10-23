"""Numerical helpers shared by reconstruction algorithms."""

import math


def db_to_linear(magnitude_db: float) -> float:
    """Convert a power-ratio dB magnitude to linear gain."""
    return 10.0 ** (magnitude_db / 10.0)


def linear_to_db(gain: float, floor_db: float) -> float:
    """Convert linear gain to finite dB, applying the requested floor."""
    floor_gain = db_to_linear(floor_db)
    return 10.0 * math.log10(max(gain, floor_gain))
