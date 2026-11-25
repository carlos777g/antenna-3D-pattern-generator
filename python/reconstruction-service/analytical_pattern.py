"""Request validation and spherical-grid sampling for analytic patterns."""

from __future__ import annotations

from dataclasses import dataclass
import math

import numpy as np

from analytic_expression import AnalyticalExpressionError, evaluate_expression


DEFAULT_DYNAMIC_RANGE_DB = 40.0
MIN_DYNAMIC_RANGE_DB = 10.0
MAX_DYNAMIC_RANGE_DB = 120.0
DEFAULT_THETA_STEPS = 90
MIN_THETA_STEPS = 8
MAX_THETA_STEPS = 360
DEFAULT_PHI_STEPS = 180
MIN_PHI_STEPS = 8
MAX_PHI_STEPS = 720
ALLOWED_QUANTITIES = {"field", "power", "dB"}
ALLOWED_REQUEST_FIELDS = {
    "expression",
    "quantity",
    "dynamic_range_db",
    "theta_steps",
    "phi_steps",
    "linear_scale",
}


@dataclass
class AnalyticalRequestError(ValueError):
    code: str
    message: str
    position: int | None = None

    def __str__(self) -> str:
        return self.message


def _invalid_request(message: str) -> AnalyticalRequestError:
    return AnalyticalRequestError("INVALID_REQUEST", message)


def _finite_number(value: object, name: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise _invalid_request(f"{name} must be a finite number")
    try:
        parsed = float(value)
    except (OverflowError, ValueError):
        raise _invalid_request(f"{name} must be a finite number") from None
    if not math.isfinite(parsed):
        raise _invalid_request(f"{name} must be a finite number")
    return parsed


def _step_count(value: object, name: str, minimum: int, maximum: int) -> int:
    if type(value) is not int or value < minimum or value > maximum:
        raise _invalid_request(f"{name} must be an integer in [{minimum}, {maximum}]")
    return value


def _validate_request(request: object) -> tuple[str, str, float, int, int, bool]:
    if not isinstance(request, dict):
        raise _invalid_request("request must be an object")
    unknown_fields = set(request) - ALLOWED_REQUEST_FIELDS
    if unknown_fields:
        field = sorted(str(name) for name in unknown_fields)[0]
        raise _invalid_request(f"unknown request field: {field}")

    expression = request.get("expression")
    if not isinstance(expression, str):
        raise _invalid_request("expression must be a string")
    if not expression.strip():
        raise AnalyticalRequestError("EMPTY", "expression must not be empty")
    if len(expression) > 500:
        raise AnalyticalRequestError("TOO_LONG", "expression exceeds 500 characters")

    quantity = request.get("quantity")
    if not isinstance(quantity, str) or quantity not in ALLOWED_QUANTITIES:
        raise _invalid_request("quantity must be field, power, or dB")

    dynamic_range_db = _finite_number(
        request.get("dynamic_range_db", DEFAULT_DYNAMIC_RANGE_DB),
        "dynamic_range_db",
    )
    if not MIN_DYNAMIC_RANGE_DB <= dynamic_range_db <= MAX_DYNAMIC_RANGE_DB:
        raise _invalid_request(
            f"dynamic_range_db must be in [{MIN_DYNAMIC_RANGE_DB:g}, {MAX_DYNAMIC_RANGE_DB:g}]"
        )

    theta_steps = _step_count(
        request.get("theta_steps", DEFAULT_THETA_STEPS),
        "theta_steps",
        MIN_THETA_STEPS,
        MAX_THETA_STEPS,
    )
    phi_steps = _step_count(
        request.get("phi_steps", DEFAULT_PHI_STEPS),
        "phi_steps",
        MIN_PHI_STEPS,
        MAX_PHI_STEPS,
    )
    linear_scale = request.get("linear_scale", False)
    if not isinstance(linear_scale, bool):
        raise _invalid_request("linear_scale must be a boolean")

    return expression, quantity, dynamic_range_db, theta_steps, phi_steps, linear_scale


def build_analytical_pattern(request: object) -> dict[str, object]:
    """Validate a request, sample it, and return the documented renderer data."""
    expression, quantity, dynamic_range_db, theta_steps, phi_steps, linear_scale = (
        _validate_request(request)
    )

    theta_axis = np.arange(theta_steps + 1, dtype=np.float64) * (np.pi / theta_steps)
    phi_axis = np.arange(phi_steps, dtype=np.float64) * (2.0 * np.pi / phi_steps)
    theta_grid, phi_grid = np.meshgrid(theta_axis, phi_axis, indexing="ij")

    try:
        samples = evaluate_expression(expression, theta_grid, phi_grid)
    except AnalyticalExpressionError as error:
        raise AnalyticalRequestError(error.code, error.message, error.position) from error

    with np.errstate(all="ignore"):
        if quantity == "field":
            power = np.square(np.abs(samples))
            valid = np.isfinite(samples) & np.isfinite(power)
        elif quantity == "power":
            valid = np.isfinite(samples) & (samples >= 0)
            power = np.where(valid, samples, 0.0)
        else:
            power = np.power(10.0, samples / 10.0)
            valid = np.isfinite(samples) & np.isfinite(power)

        invalid_sample_count = int(np.count_nonzero(~valid))
        power = np.where(valid, power, 0.0)
        max_value = float(np.max(power))
        if not math.isfinite(max_value) or max_value <= 0.0:
            raise AnalyticalRequestError(
                "NO_VALID_SAMPLES",
                "expression produced no positive finite power samples",
            )

        normalized_power = power / max_value
        level_db = 10.0 * np.log10(np.maximum(normalized_power, 1e-12))
        if linear_scale:
            radii = np.sqrt(normalized_power)
        else:
            radii = np.clip(
                (level_db + dynamic_range_db) / dynamic_range_db,
                0.0,
                1.0,
            )

    interior_radii = radii[1:-1, :]
    interior_level_db = level_db[1:-1, :]
    return {
        "theta_steps": theta_steps,
        "phi_steps": phi_steps,
        "radii": np.asarray(interior_radii, dtype=np.float32).astype(float).ravel().tolist(),
        "level_db": interior_level_db.astype(float).ravel().tolist(),
        "pole_north_radius": float(np.mean(radii[0, :])),
        "pole_south_radius": float(np.mean(radii[-1, :])),
        "invalid_sample_count": invalid_sample_count,
        "max_value": max_value,
    }
