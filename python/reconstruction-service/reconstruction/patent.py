"""Two-cut hybrid reconstruction based on patent US7535425B2."""

from dataclasses import dataclass
import math
from typing import Literal

import numpy as np


EPS = 1e-6
FALLBACK_TOL = 1e-6
SUPPORTED_ANGULAR_STEPS = (1.0, 0.5, 0.2)
Direction = Literal["cw", "ccw"]
Weight = Literal["linear", "cubic"]


@dataclass
class AntennaCuts:
    """Periodic horizontal and vertical cuts with explicit front references."""

    horizontal_angles_deg: np.ndarray
    horizontal_gain_db: np.ndarray
    vertical_angles_deg: np.ndarray
    vertical_gain_db: np.ndarray
    horizontal_front_angle_deg: float = 0.0
    vertical_front_angle_deg: float = 0.0
    horizontal_direction: Direction = "cw"
    vertical_direction: Direction = "cw"

    def __post_init__(self) -> None:
        self.horizontal_angles_deg, self.horizontal_gain_db = _validate_cut(
            self.horizontal_angles_deg,
            self.horizontal_gain_db,
            "horizontal",
        )
        self.vertical_angles_deg, self.vertical_gain_db = _validate_cut(
            self.vertical_angles_deg,
            self.vertical_gain_db,
            "vertical",
        )
        _validate_front_angle(self.horizontal_front_angle_deg, "horizontal")
        _validate_front_angle(self.vertical_front_angle_deg, "vertical")
        if self.horizontal_direction not in ("cw", "ccw"):
            raise ValueError("horizontal direction must be 'cw' or 'ccw'")
        if self.vertical_direction not in ("cw", "ccw"):
            raise ValueError("vertical direction must be 'cw' or 'ccw'")


def _validate_front_angle(angle_deg: float, role: str) -> None:
    if (
        isinstance(angle_deg, bool)
        or not isinstance(angle_deg, (int, float))
        or not math.isfinite(angle_deg)
        or angle_deg < 0.0
        or angle_deg >= 360.0
    ):
        raise ValueError(f"{role} front angle must be finite in [0, 360)")


def _validate_cut(
    angles_deg: np.ndarray,
    gain_db: np.ndarray,
    role: str,
) -> tuple[np.ndarray, np.ndarray]:
    angles = np.asarray(angles_deg, dtype=float)
    magnitudes = np.asarray(gain_db, dtype=float)
    if angles.ndim != 1 or magnitudes.ndim != 1 or angles.size != magnitudes.size:
        raise ValueError(f"{role} angles and gains must be matching one-dimensional arrays")
    if angles.size < 2:
        raise ValueError(f"{role} cut requires at least two periodic samples")
    if not np.isfinite(angles).all() or not np.isfinite(magnitudes).all():
        raise ValueError(f"{role} angles and gains must be finite")
    if np.any(angles < 0.0) or np.any(angles >= 360.0):
        raise ValueError(f"{role} angles must be in [0, 360)")

    step_deg = 360.0 / angles.size
    gaps = np.diff(np.concatenate((angles, np.array([angles[0] + 360.0]))))
    if np.any(gaps <= 0.0) or not np.allclose(gaps, step_deg, atol=1e-6, rtol=0.0):
        raise ValueError(f"{role} angles must uniformly cover one revolution")
    return angles, magnitudes


def _linear_cuts(cuts: AntennaCuts) -> tuple[np.ndarray, np.ndarray]:
    """Convert both cuts using a common dB reference without overflow."""
    peak_db = max(
        float(np.max(cuts.horizontal_gain_db)),
        float(np.max(cuts.vertical_gain_db)),
    )
    horizontal_delta = cuts.horizontal_gain_db - peak_db
    vertical_delta = cuts.vertical_gain_db - peak_db
    if not np.isfinite(horizontal_delta).all() or not np.isfinite(vertical_delta).all():
        raise ValueError("cut dynamic range is too large for finite linear conversion")
    with np.errstate(under="ignore"):
        horizontal_linear = np.power(10.0, horizontal_delta / 10.0)
        vertical_linear = np.power(10.0, vertical_delta / 10.0)
    return horizontal_linear, vertical_linear


def _periodic_interpolate(
    angles_deg: np.ndarray,
    gains: np.ndarray,
    query_deg: np.ndarray,
) -> np.ndarray:
    """Vectorized periodic linear interpolation over a uniform cut."""
    step_deg = 360.0 / angles_deg.size
    position = np.mod(query_deg - angles_deg[0], 360.0) / step_deg
    lower = np.floor(position).astype(np.int64)
    fraction = position - lower
    lower_gain = gains[lower % gains.size]
    upper_gain = gains[(lower + 1) % gains.size]
    return lower_gain + (upper_gain - lower_gain) * fraction


def _physical_to_raw_angle(
    physical_angle_deg: np.ndarray,
    front_angle_deg: float,
    direction: Direction,
) -> np.ndarray:
    """Map right-handed physical angles to the chart's CW/CCW sample axis."""
    direction_sign = -1.0 if direction == "cw" else 1.0
    return np.mod(front_angle_deg + direction_sign * physical_angle_deg, 360.0)


def _transition_weight(phi: np.ndarray, weight: Weight) -> np.ndarray:
    phi_periodic = np.mod(phi, 2.0 * math.pi)
    linear = np.where(
        phi_periodic <= math.pi,
        phi_periodic / math.pi,
        (2.0 * math.pi - phi_periodic) / math.pi,
    )
    if weight == "linear":
        return linear
    if weight == "cubic":
        return 3.0 * linear**2 - 2.0 * linear**3
    raise ValueError("weight must be 'linear' or 'cubic'")


def transition_weight(phi: np.ndarray, weight: Weight = "cubic") -> np.ndarray:
    """Evaluate the patent's periodic linear or cubic transition weight."""
    phi_array = np.asarray(phi, dtype=float)
    if not np.isfinite(phi_array).all():
        raise ValueError("phi must contain only finite values")
    return _transition_weight(phi_array, weight)


def _hybrid_gain_linear(
    cuts: AntennaCuts,
    theta: np.ndarray,
    phi: np.ndarray,
    weight: Weight,
) -> tuple[np.ndarray, bool, np.ndarray]:
    theta_array, phi_array = np.broadcast_arrays(
        np.asarray(theta, dtype=float),
        np.asarray(phi, dtype=float),
    )
    if not np.isfinite(theta_array).all() or not np.isfinite(phi_array).all():
        raise ValueError("theta and phi must contain only finite values")
    if np.any(theta_array < -math.pi / 2.0) or np.any(theta_array > math.pi / 2.0):
        raise ValueError("theta elevation must be in [-pi/2, pi/2]")

    horizontal_linear, vertical_linear = _linear_cuts(cuts)
    theta_deg = np.rad2deg(theta_array)
    phi_periodic = np.mod(phi_array, 2.0 * math.pi)
    phi_deg = np.rad2deg(phi_periodic)

    gh_phi_raw = _physical_to_raw_angle(
        phi_deg,
        cuts.horizontal_front_angle_deg,
        cuts.horizontal_direction,
    )
    gh_phi = _periodic_interpolate(
        cuts.horizontal_angles_deg,
        horizontal_linear,
        gh_phi_raw,
    )
    gh_zero_raw = _physical_to_raw_angle(
        np.asarray(0.0),
        cuts.horizontal_front_angle_deg,
        cuts.horizontal_direction,
    )
    gh_pi_raw = _physical_to_raw_angle(
        np.asarray(180.0),
        cuts.horizontal_front_angle_deg,
        cuts.horizontal_direction,
    )
    gh_zero = float(
        _periodic_interpolate(
            cuts.horizontal_angles_deg,
            horizontal_linear,
            gh_zero_raw,
        )
    )
    gh_pi = float(
        _periodic_interpolate(
            cuts.horizontal_angles_deg,
            horizontal_linear,
            gh_pi_raw,
        )
    )
    gh_max = float(np.max(horizontal_linear))
    fallback_used = gh_zero < FALLBACK_TOL * gh_max
    norm = gh_max if fallback_used else gh_zero
    if norm <= 0.0 or not math.isfinite(norm):
        raise ValueError("horizontal cut has no positive representable linear gain")

    vertical_front_raw = _physical_to_raw_angle(
        theta_deg,
        cuts.vertical_front_angle_deg,
        cuts.vertical_direction,
    )
    vertical_back_raw = _physical_to_raw_angle(
        180.0 - theta_deg,
        cuts.vertical_front_angle_deg,
        cuts.vertical_direction,
    )
    gv_theta = _periodic_interpolate(
        cuts.vertical_angles_deg,
        vertical_linear,
        vertical_front_raw,
    )
    gv_back = _periodic_interpolate(
        cuts.vertical_angles_deg,
        vertical_linear,
        vertical_back_raw,
    )

    transition = _transition_weight(phi_array, weight)
    g_rotation = (gh_phi / norm) * gv_theta
    correction = transition * (gv_back - (gh_pi / norm) * gv_theta)
    g_new = g_rotation + correction
    clamped_mask = g_new < EPS
    return np.maximum(g_new, EPS), fallback_used, clamped_mask


def hybrid_gain(
    cuts: AntennaCuts,
    theta: np.ndarray,
    phi: np.ndarray,
    *,
    weight: Weight = "cubic",
) -> np.ndarray:
    """Evaluate Eq. 9 in linear power and return dB without global normalization.

    ``theta`` is elevation from the X-Y plane in radians; ``phi`` is physical
    azimuth from +X toward +Y. Both arguments may be scalars or broadcastable
    arrays. The output has the broadcast shape.
    """
    gain_linear, _, _ = _hybrid_gain_linear(cuts, theta, phi, weight)
    return 10.0 * np.log10(gain_linear)


def _validate_grid_step(step_deg: float, axis_max_deg: float, name: str) -> int:
    if (
        isinstance(step_deg, bool)
        or not isinstance(step_deg, (int, float))
        or not math.isfinite(step_deg)
        or step_deg <= 0.0
    ):
        raise ValueError(f"{name} must be a finite positive angular step")
    count = axis_max_deg / float(step_deg)
    rounded_count = int(round(count))
    if rounded_count < 1 or not math.isclose(count, rounded_count, abs_tol=1e-9):
        raise ValueError(f"{name} must divide {axis_max_deg} degrees evenly")
    return rounded_count


def build_grid(
    d_theta_deg: float,
    d_phi_deg: float,
) -> tuple[np.ndarray, np.ndarray]:
    """Build radian meshgrids ordered to match output polar rows and phi columns."""
    theta_intervals = _validate_grid_step(d_theta_deg, 180.0, "d_theta_deg")
    phi_count = _validate_grid_step(d_phi_deg, 360.0, "d_phi_deg")
    theta_elevation_deg = np.linspace(90.0, -90.0, theta_intervals + 1)
    phi_azimuth_deg = np.arange(phi_count, dtype=float) * float(d_phi_deg)
    theta_grid, phi_grid = np.meshgrid(
        np.deg2rad(theta_elevation_deg),
        np.deg2rad(phi_azimuth_deg),
        indexing="ij",
    )
    return theta_grid, phi_grid


def reconstruct_patent(cuts: AntennaCuts, angular_step_deg: float = 1.0) -> dict:
    """Build a normalized pattern3d grid and method-specific diagnostics."""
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
    theta_grid, phi_grid = build_grid(angular_step_deg, angular_step_deg)
    clamped_grid, fallback_used, clamped_mask = _hybrid_gain_linear(
        cuts,
        theta_grid,
        phi_grid,
        "cubic",
    )

    north_pole_variance = float(np.var(clamped_grid[0]))
    south_pole_variance = float(np.var(clamped_grid[-1]))
    clamped_grid[0, :] = np.mean(clamped_grid[0])
    clamped_grid[-1, :] = np.mean(clamped_grid[-1])

    normalized_grid = clamped_grid / float(np.max(clamped_grid))
    magnitude_db_grid = 10.0 * np.log10(normalized_grid)
    magnitude_db = magnitude_db_grid.ravel().tolist()
    return {
        "magnitude_db": magnitude_db,
        "range_db": {
            "min": float(np.min(magnitude_db_grid)),
            "max": float(np.max(magnitude_db_grid)),
        },
        "symmetry_assumption": "none",
        "angular_step_deg": angular_step_deg,
        "normalization_fallback_used": fallback_used,
        "clamped_sample_count": int(np.count_nonzero(clamped_mask)),
        "equator_max_deviation_db": _equator_max_deviation_db(
            cuts,
            clamped_grid,
            phi_grid,
        ),
        "north_pole_phi_variance": north_pole_variance,
        "south_pole_phi_variance": south_pole_variance,
    }


def _equator_max_deviation_db(
    cuts: AntennaCuts,
    clamped_grid: np.ndarray,
    phi_grid: np.ndarray,
) -> float:
    equator_index = clamped_grid.shape[0] // 2
    horizontal_linear, _ = _linear_cuts(cuts)
    phi_deg = np.rad2deg(phi_grid[equator_index])
    raw_angles = _physical_to_raw_angle(
        phi_deg,
        cuts.horizontal_front_angle_deg,
        cuts.horizontal_direction,
    )
    horizontal_gain = _periodic_interpolate(
        cuts.horizontal_angles_deg,
        horizontal_linear,
        raw_angles,
    )
    hybrid_db = 10.0 * np.log10(clamped_grid[equator_index])
    horizontal_db = 10.0 * np.log10(np.maximum(horizontal_gain, EPS))
    return float(np.max(np.abs(hybrid_db - horizontal_db)))
